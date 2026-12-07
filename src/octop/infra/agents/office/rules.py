"""Office rules — review flow and projection engine.

The office rules of one Octop instance live in Octop's own database
(``rule_specs``). A rule only takes effect after it went through the review
flow (``draft`` → ``pending`` → ``approved`` → ``projected``), and every place
the rule was written to is tracked in ``rule_projections``.

That ledger is what makes the projection safe to repeat:

* **idempotent** — the target already carries the current sha ⇒ no write.
* **conflict-safe** — the target carries neither the old ledger sha nor the
  new source sha ⇒ a human edited it ⇒ the file is *not* overwritten.
* **reconcilable** — the target no longer matches the ledger ⇒ ``stale``.

Every target file keeps the rule inside a marked block, so the rest of the
file (the project's own instructions) is preserved on re-projection.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import re
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

from octop.infra.db.repos.audit import ACTOR_SYSTEM, AuditRepo
from octop.infra.db.repos.rule_specs import (
    PROJECTION_APPLIED,
    PROJECTION_CONFLICT,
    PROJECTION_FAILED,
    PROJECTION_STALE,
    SCOPE_OFFICE,
    SCOPE_WORKSPACE,
    SCOPES,
    STATUS_APPROVED,
    STATUS_DRAFT,
    STATUS_PENDING,
    STATUS_REJECTED,
    RuleProjection,
    RuleSpec,
    RuleSpecRepo,
)
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.utils.ulid import new_ulid

AUDIT_CREATE = "office.rule.create"
AUDIT_UPDATE = "office.rule.update"
AUDIT_SUBMIT = "office.rule.submit"
AUDIT_APPROVE = "office.rule.approve"
AUDIT_REJECT = "office.rule.reject"
AUDIT_PROJECT_OK = "office.rule.project.ok"
AUDIT_PROJECT_CONFLICT = "office.rule.project.conflict"
AUDIT_PROJECT_FAILED = "office.rule.project.failed"

_TARGET_READER = Callable[[], Awaitable[str | None]]
_TARGET_WRITER = Callable[[str], Awaitable[None]]


def content_sha(text: str) -> str:
    """sha256 of the rule text — the identity used for idempotency."""
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


@dataclass(frozen=True)
class ProjectionTarget:
    """One place a rule can be written to."""

    target_kind: str
    target_id: str
    target_path: str
    reader: _TARGET_READER
    writer: _TARGET_WRITER


@dataclass(frozen=True)
class ProjectionOutcome:
    """What happened on one target."""

    target_kind: str
    target_id: str
    target_path: str
    state: str
    detail: str | None
    content_sha: str


@dataclass(frozen=True)
class BlockMatch:
    """A marked rule block found inside a target file."""

    start: int
    end: int
    sha: str
    body: str


def marker_family(scope: str) -> str:
    """Marker family of a scope — ``office-rules`` / ``workspace-rules``."""
    if scope == SCOPE_OFFICE:
        return "office-rules"
    if scope == SCOPE_WORKSPACE:
        return "workspace-rules"
    return "rules"


def marker_key(scope: str, scope_key: str) -> str:
    """Marker key of a scope: office rules share one key, others use the scope key."""
    if scope == SCOPE_OFFICE:
        return "office"
    return scope_key or "default"


def marker_id(scope: str, scope_key: str) -> str:
    """Full marker id, e.g. ``workspace-rules:ws-1``."""
    return f"{marker_family(scope)}:{marker_key(scope, scope_key)}"


def render_block(
    scope: str,
    scope_key: str,
    rule_id: str,
    content: str,
    sha: str,
) -> str:
    """Render the marked block that carries the rule text.

    The contract fixes the shape ``<!-- octop:<family>:<scope_key> sha=<sha> -->``
    for the workspace scope. The rule id is appended as ``rule=<rule_id>``
    because one scope may carry several rules — without it two rules of the
    same scope would overwrite each other. The contract shape stays the
    prefix of the emitted marker.
    """
    mid = marker_id(scope, scope_key)
    body = content.rstrip("\n")
    return (
        f"<!-- octop:{mid} sha={sha} rule={rule_id} -->\n"
        f"{body}\n"
        f"<!-- /octop:{mid} rule={rule_id} -->"
    )


_BLOCK_PATTERNS: dict[str, re.Pattern[str]] = {}


def _block_pattern(scope: str, scope_key: str, rule_id: str) -> re.Pattern[str]:
    mid = re.escape(marker_id(scope, scope_key))
    rid = re.escape(rule_id)
    key = f"{mid}|{rid}"
    pattern = _BLOCK_PATTERNS.get(key)
    if pattern is None:
        pattern = re.compile(
            r"<!--\s*octop:"
            + mid
            + r"\s+sha=(?P<sha>[0-9a-fA-F]{64})\s+rule="
            + rid
            + r"\s*-->\r?\n?(?P<body>.*?)\r?\n?<!--\s*/octop:"
            + mid
            + r"\s+rule="
            + rid
            + r"\s*-->",
            re.DOTALL,
        )
        _BLOCK_PATTERNS[key] = pattern
    return pattern


def find_block(text: str, scope: str, scope_key: str, rule_id: str) -> BlockMatch | None:
    """Locate the marked block of one rule inside *text*."""
    match = _block_pattern(scope, scope_key, rule_id).search(text)
    if match is None:
        return None
    return BlockMatch(
        start=match.start(),
        end=match.end(),
        sha=match.group("sha").lower(),
        body=match.group("body"),
    )


def apply_block(
    text: str,
    scope: str,
    scope_key: str,
    rule_id: str,
    content: str,
    sha: str,
) -> str:
    """Return *text* with the rule block replaced (or appended at the end).

    The original content of the file is preserved in both cases: an existing
    block is swapped in place, a missing block is appended after the current
    end of the file.
    """
    block = render_block(scope, scope_key, rule_id, content, sha)
    match = find_block(text, scope, scope_key, rule_id)
    if match is not None:
        return text[: match.start] + block + text[match.end :]
    prefix = text
    if prefix and not prefix.endswith("\n"):
        prefix += "\n"
    if prefix:
        prefix += "\n"
    return prefix + block + "\n"


class RuleProjector:
    """Writes one rule into its targets and keeps the ledger in sync."""

    def __init__(self, *, repo: RuleSpecRepo, audit: AuditRepo | None = None) -> None:
        self._repo = repo
        self._audit = audit

    async def apply(
        self,
        rule: RuleSpec,
        targets: list[ProjectionTarget],
        *,
        actor: str | None = None,
    ) -> list[ProjectionOutcome]:
        """Project *rule* into every target and record the ledger rows."""
        outcomes: list[ProjectionOutcome] = []
        for target in targets:
            outcomes.append(await self._apply_one(rule, target))
        for outcome in outcomes:
            await self._record(rule, outcome, actor)
        return outcomes

    async def reconcile(
        self,
        rule: RuleSpec,
        targets: list[ProjectionTarget],
        *,
        actor: str | None = None,
    ) -> list[ProjectionOutcome]:
        """Compare the targets with the ledger and refresh the ledger rows."""
        outcomes: list[ProjectionOutcome] = []
        for target in targets:
            outcome = await self._reconcile_one(rule, target)
            if outcome is not None:
                outcomes.append(outcome)
                await self._record(rule, outcome, actor)
        return outcomes

    async def _apply_one(self, rule: RuleSpec, target: ProjectionTarget) -> ProjectionOutcome:
        source_sha = rule.content_sha or content_sha(rule.content)
        ledger = await asyncio.to_thread(
            self._repo.get_projection, rule.rule_id, target.target_kind, target.target_id
        )
        old_sha = ledger.content_sha if ledger is not None else None
        try:
            current = await target.reader()
        except Exception as exc:  # noqa: BLE001 — the reason is recorded, not raised
            return self._outcome(
                target,
                PROJECTION_FAILED,
                f"cannot read target: {exc}",
                old_sha or "",
            )
        text = current or ""
        match = find_block(text, rule.scope, rule.scope_key, rule.rule_id)
        actual_sha = match.sha if match is not None else None

        if actual_sha == source_sha:
            # The target already carries this exact text — skip the write.
            return self._outcome(
                target,
                PROJECTION_APPLIED,
                "target already carries the current content",
                source_sha,
            )

        if match is not None and actual_sha != source_sha and actual_sha != old_sha:
            # A human changed the block: neither the old projection nor the
            # new source matches. Do not overwrite — report the conflict.
            return self._outcome(
                target,
                PROJECTION_CONFLICT,
                (
                    f"target content sha {actual_sha} matches neither the projected "
                    f"sha {old_sha} nor the rule sha {source_sha}; not overwritten"
                ),
                old_sha or "",
            )

        new_text = apply_block(
            text, rule.scope, rule.scope_key, rule.rule_id, rule.content, source_sha
        )
        try:
            await target.writer(new_text)
        except Exception as exc:  # noqa: BLE001 — the reason is recorded, not raised
            return self._outcome(
                target,
                PROJECTION_FAILED,
                f"cannot write target: {exc}",
                old_sha or "",
            )
        return self._outcome(target, PROJECTION_APPLIED, None, source_sha)

    async def _reconcile_one(
        self, rule: RuleSpec, target: ProjectionTarget
    ) -> ProjectionOutcome | None:
        source_sha = rule.content_sha or content_sha(rule.content)
        try:
            current = await target.reader()
        except Exception as exc:  # noqa: BLE001 — the reason is recorded, not raised
            ledger = await asyncio.to_thread(
                self._repo.get_projection,
                rule.rule_id,
                target.target_kind,
                target.target_id,
            )
            if ledger is None:
                return None
            return self._outcome(
                target,
                PROJECTION_FAILED,
                f"cannot read target: {exc}",
                ledger.content_sha,
            )
        text = current or ""
        match = find_block(text, rule.scope, rule.scope_key, rule.rule_id)
        actual_sha = match.sha if match is not None else None
        ledger = await asyncio.to_thread(
            self._repo.get_projection, rule.rule_id, target.target_kind, target.target_id
        )
        if ledger is None:
            if match is None:
                return None
            return self._outcome(
                target,
                PROJECTION_STALE,
                f"target carries sha {actual_sha} but has no ledger row",
                actual_sha or "",
            )
        if actual_sha == ledger.content_sha:
            return self._outcome(
                target,
                PROJECTION_APPLIED,
                None,
                ledger.content_sha,
            )
        if actual_sha == source_sha:
            # The file is already correct, the ledger was behind.
            return self._outcome(
                target,
                PROJECTION_APPLIED,
                "ledger refreshed from the target content",
                source_sha,
            )
        if ledger.state == PROJECTION_CONFLICT:
            return self._outcome(
                target,
                PROJECTION_CONFLICT,
                ledger.detail,
                ledger.content_sha,
            )
        return self._outcome(
            target,
            PROJECTION_STALE,
            (
                f"target content sha {actual_sha} drifted from the projected sha "
                f"{ledger.content_sha}"
            ),
            ledger.content_sha,
        )

    def _outcome(
        self,
        target: ProjectionTarget,
        state: str,
        detail: str | None,
        sha: str,
    ) -> ProjectionOutcome:
        return ProjectionOutcome(
            target_kind=target.target_kind,
            target_id=target.target_id,
            target_path=target.target_path,
            state=state,
            detail=detail,
            content_sha=sha,
        )

    async def _record(self, rule: RuleSpec, outcome: ProjectionOutcome, actor: str | None) -> None:
        await asyncio.to_thread(
            self._repo.upsert_projection,
            rule_id=rule.rule_id,
            target_kind=outcome.target_kind,
            target_id=outcome.target_id,
            target_path=outcome.target_path,
            content_sha=outcome.content_sha,
            state=outcome.state,
            detail=outcome.detail,
        )
        if self._audit is None:
            return
        action = {
            PROJECTION_APPLIED: AUDIT_PROJECT_OK,
            PROJECTION_CONFLICT: AUDIT_PROJECT_CONFLICT,
            PROJECTION_FAILED: AUDIT_PROJECT_FAILED,
            PROJECTION_STALE: AUDIT_PROJECT_FAILED,
        }.get(outcome.state, AUDIT_PROJECT_FAILED)
        payload = json.dumps(
            {
                "target_kind": outcome.target_kind,
                "target_id": outcome.target_id,
                "target_path": outcome.target_path,
                "state": outcome.state,
                "content_sha": outcome.content_sha,
                "detail": outcome.detail or "",
            },
            ensure_ascii=False,
        )
        await asyncio.to_thread(
            self._audit.write,
            actor=actor or rule.author_id,
            action=action,
            target=rule.rule_id,
            payload=payload,
        )


class OfficeRuleService:
    """Review flow of the office rules plus their projection."""

    def __init__(
        self,
        *,
        repo: RuleSpecRepo,
        audit: AuditRepo,
        targets_provider: Callable[[RuleSpec], list[ProjectionTarget]],
    ) -> None:
        self._repo = repo
        self._audit = audit
        self._targets_provider = targets_provider
        self._projector = RuleProjector(repo=repo, audit=audit)

    # ------------------------------------------------------------------
    # reads
    # ------------------------------------------------------------------

    async def get(self, rule_id: str) -> RuleSpec | None:
        return await asyncio.to_thread(self._repo.get, rule_id)

    async def list_specs(
        self,
        *,
        scope: str | None = None,
        status: str | None = None,
    ) -> list[RuleSpec]:
        return await asyncio.to_thread(self._repo.list_specs, scope=scope, status=status)

    async def pending(self) -> list[RuleSpec]:
        return await asyncio.to_thread(self._repo.pending)

    async def list_projections(
        self,
        *,
        rule_id: str | None = None,
        state: str | None = None,
    ) -> list[RuleProjection]:
        return await asyncio.to_thread(self._repo.list_projections, rule_id=rule_id, state=state)

    # ------------------------------------------------------------------
    # writes
    # ------------------------------------------------------------------

    async def create_draft(
        self,
        *,
        scope: str,
        scope_key: str,
        title: str,
        content: str,
        author_id: str,
    ) -> RuleSpec:
        """Create a new rule in ``draft`` state."""
        if scope not in SCOPES:
            raise OctopError(
                ErrorCode.SLASH_BAD_ARGS,
                f"unknown scope {scope!r}",
                details={"scope": scope},
            )
        rule = await asyncio.to_thread(
            self._repo.create,
            rule_id=new_ulid(),
            scope=scope,
            scope_key=scope_key,
            title=title,
            content=content,
            content_sha=content_sha(content),
            author_id=author_id,
        )
        await self._write_audit(
            rule, AUDIT_CREATE, {"title": title, "scope": scope}, actor=author_id
        )
        return rule

    async def update_content(
        self,
        rule_id: str,
        *,
        title: str,
        content: str,
        author_id: str,
    ) -> RuleSpec:
        """Replace the rule text: version +1 and back to ``draft``."""
        current = await self._require(rule_id)
        updated = await asyncio.to_thread(
            self._repo.update_content,
            rule_id,
            title=title or current.title,
            content=content,
            content_sha=content_sha(content),
            author_id=author_id,
        )
        if updated is None:
            raise OctopError(ErrorCode.NOT_FOUND, f"rule {rule_id!r} not found")
        await self._write_audit(
            updated,
            AUDIT_UPDATE,
            {"version": updated.version, "title": title},
            actor=author_id,
        )
        return updated

    async def submit(self, rule_id: str, *, actor: str) -> RuleSpec:
        """Send a draft to the review queue."""
        rule = await self._require(rule_id)
        if rule.status != STATUS_DRAFT:
            raise OctopError(
                ErrorCode.SLASH_BAD_ARGS,
                f"only a draft can be submitted (rule {rule_id!r} is {rule.status!r})",
                details={"status": rule.status},
            )
        updated = await asyncio.to_thread(self._repo.set_status, rule_id, STATUS_PENDING)
        if updated is None:
            raise OctopError(ErrorCode.NOT_FOUND, f"rule {rule_id!r} not found")
        await self._write_audit(updated, AUDIT_SUBMIT, {"actor": actor}, actor=actor)
        return updated

    async def approve(
        self,
        rule_id: str,
        *,
        reviewer_id: str,
        review_note: str | None = None,
    ) -> tuple[RuleSpec, list[ProjectionOutcome]]:
        """Approve a pending rule and project it into its targets.

        Approving an already approved rule re-runs the projection — that is
        the retry path for a rule whose projection failed or conflicted.
        """
        rule = await self._require(rule_id)
        if rule.status not in (STATUS_PENDING, STATUS_APPROVED):
            raise OctopError(
                ErrorCode.SLASH_BAD_ARGS,
                (f"only a pending rule can be approved (rule {rule_id!r} is {rule.status!r})"),
                details={"status": rule.status},
            )
        if rule.status == STATUS_PENDING:
            updated = await asyncio.to_thread(
                self._repo.set_status,
                rule_id,
                STATUS_APPROVED,
                reviewer_id=reviewer_id,
                review_note=review_note,
            )
            if updated is None:
                raise OctopError(ErrorCode.NOT_FOUND, f"rule {rule_id!r} not found")
            await self._write_audit(
                updated,
                AUDIT_APPROVE,
                {"reviewer_id": reviewer_id, "review_note": review_note or ""},
                actor=reviewer_id,
            )
        else:
            updated = rule
        outcomes = await self._projector.apply(
            updated, self._targets_provider(updated), actor=reviewer_id
        )
        if outcomes and all(o.state == PROJECTION_APPLIED for o in outcomes):
            projected = await asyncio.to_thread(self._repo.set_projected, rule_id)
            if projected is not None:
                updated = projected
        return updated, outcomes

    async def reject(
        self,
        rule_id: str,
        *,
        reviewer_id: str,
        review_note: str,
    ) -> RuleSpec:
        """Reject a pending rule; the reason is kept on the row."""
        rule = await self._require(rule_id)
        if rule.status != STATUS_PENDING:
            raise OctopError(
                ErrorCode.SLASH_BAD_ARGS,
                f"only a pending rule can be rejected (rule {rule_id!r} is {rule.status!r})",
                details={"status": rule.status},
            )
        updated = await asyncio.to_thread(
            self._repo.set_status,
            rule_id,
            STATUS_REJECTED,
            reviewer_id=reviewer_id,
            review_note=review_note,
        )
        if updated is None:
            raise OctopError(ErrorCode.NOT_FOUND, f"rule {rule_id!r} not found")
        await self._write_audit(
            updated,
            AUDIT_REJECT,
            {"reviewer_id": reviewer_id, "review_note": review_note},
            actor=reviewer_id,
        )
        return updated

    async def reconcile(self, rule_id: str | None = None) -> list[ProjectionOutcome]:
        """Re-compare the targets of one rule (or of every rule) with the ledger."""
        if rule_id is not None:
            rules = [await self._require(rule_id)]
        else:
            rules = await asyncio.to_thread(self._repo.list_specs, limit=500)
        outcomes: list[ProjectionOutcome] = []
        for rule in rules:
            outcomes.extend(
                await self._projector.reconcile(
                    rule, self._targets_provider(rule), actor=ACTOR_SYSTEM
                )
            )
        return outcomes

    # ------------------------------------------------------------------
    # helpers
    # ------------------------------------------------------------------

    async def _require(self, rule_id: str) -> RuleSpec:
        rule = await asyncio.to_thread(self._repo.get, rule_id)
        if rule is None:
            raise OctopError(ErrorCode.NOT_FOUND, f"rule {rule_id!r} not found")
        return rule

    async def _write_audit(
        self,
        rule: RuleSpec,
        action: str,
        extra: dict[str, Any],
        *,
        actor: str | None = None,
    ) -> None:
        payload = json.dumps(
            {
                "rule_id": rule.rule_id,
                "scope": rule.scope,
                "scope_key": rule.scope_key,
                "version": rule.version,
                **extra,
            },
            ensure_ascii=False,
        )
        await asyncio.to_thread(
            self._audit.write,
            actor=actor or rule.author_id,
            action=action,
            target=rule.rule_id,
            payload=payload,
        )


__all__ = [
    "AUDIT_APPROVE",
    "AUDIT_CREATE",
    "AUDIT_PROJECT_CONFLICT",
    "AUDIT_PROJECT_FAILED",
    "AUDIT_PROJECT_OK",
    "AUDIT_REJECT",
    "AUDIT_SUBMIT",
    "AUDIT_UPDATE",
    "BlockMatch",
    "OfficeRuleService",
    "ProjectionOutcome",
    "ProjectionTarget",
    "RuleProjector",
    "apply_block",
    "content_sha",
    "find_block",
    "marker_family",
    "marker_id",
    "marker_key",
    "render_block",
]
