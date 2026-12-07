"""Data-access layer for the ``rule_specs`` and ``rule_projections`` tables.

``rule_specs`` is the source of truth for the office rules of one Octop
instance. Every row carries its review state (``draft`` / ``pending`` /
``approved`` / ``rejected`` / ``projected``) so "the rule changed but nobody
reviewed it" is a row state instead of an implicit convention.

``rule_projections`` is the ledger of the places a rule was written to. One
row per (rule, target) pair; ``content_sha`` is the sha of the rule text at
write time, which is what makes the projection idempotent and what makes a
human edit of a target detectable as a conflict.
"""

from __future__ import annotations

import time
from dataclasses import dataclass

from octop.infra.db.pool import DatabasePool
from octop.infra.db.repos._base import DbRow

#: Scope of a rule. ``office`` rules apply to the whole instance, ``workspace``
#: rules apply to one workspace directory, ``project`` and ``agent`` rules are
#: read in place and are never projected.
SCOPE_OFFICE = "office"
SCOPE_WORKSPACE = "workspace"
SCOPE_PROJECT = "project"
SCOPE_AGENT = "agent"

SCOPES = (SCOPE_OFFICE, SCOPE_WORKSPACE, SCOPE_PROJECT, SCOPE_AGENT)

#: Review states of a rule spec.
STATUS_DRAFT = "draft"
STATUS_PENDING = "pending"
STATUS_APPROVED = "approved"
STATUS_REJECTED = "rejected"
STATUS_PROJECTED = "projected"

STATUSES = (
    STATUS_DRAFT,
    STATUS_PENDING,
    STATUS_APPROVED,
    STATUS_REJECTED,
    STATUS_PROJECTED,
)

#: Kinds of projection targets.
TARGET_RUNNER_GLOBAL = "runner_global"
TARGET_AGENT_WORKSPACE = "agent_workspace"
TARGET_PROJECT_AGENTS_MD = "project_agents_md"

#: States of one projection ledger row.
PROJECTION_APPLIED = "applied"
PROJECTION_CONFLICT = "conflict"
PROJECTION_FAILED = "failed"
PROJECTION_STALE = "stale"


@dataclass(frozen=True)
class RuleSpec:
    """One row from ``rule_specs``."""

    pk: int
    rule_id: str
    scope: str
    scope_key: str
    title: str
    content: str
    content_sha: str
    status: str
    version: int
    author_id: str | None
    reviewer_id: str | None
    review_note: str | None
    created_at: int
    updated_at: int
    reviewed_at: int | None

    @classmethod
    def from_row(cls, row: DbRow) -> RuleSpec:
        return cls(
            pk=int(row["id"]),
            rule_id=str(row["rule_id"]),
            scope=str(row["scope"]),
            scope_key=str(row["scope_key"] or ""),
            title=str(row["title"] or ""),
            content=str(row["content"] or ""),
            content_sha=str(row["content_sha"] or ""),
            status=str(row["status"] or STATUS_DRAFT),
            version=int(row["version"] or 1),
            author_id=str(row["author_id"]) if row["author_id"] else None,
            reviewer_id=str(row["reviewer_id"]) if row["reviewer_id"] else None,
            review_note=str(row["review_note"]) if row["review_note"] else None,
            created_at=int(row["created_at"]),
            updated_at=int(row["updated_at"]),
            reviewed_at=int(row["reviewed_at"]) if row["reviewed_at"] else None,
        )


@dataclass(frozen=True)
class RuleProjection:
    """One row from ``rule_projections``."""

    pk: int
    rule_id: str
    target_kind: str
    target_id: str
    target_path: str
    content_sha: str
    state: str
    detail: str | None
    updated_at: int

    @classmethod
    def from_row(cls, row: DbRow) -> RuleProjection:
        return cls(
            pk=int(row["id"]),
            rule_id=str(row["rule_id"]),
            target_kind=str(row["target_kind"]),
            target_id=str(row["target_id"] or ""),
            target_path=str(row["target_path"] or ""),
            content_sha=str(row["content_sha"] or ""),
            state=str(row["state"] or PROJECTION_APPLIED),
            detail=str(row["detail"]) if row["detail"] else None,
            updated_at=int(row["updated_at"]),
        )


class RuleSpecRepo:
    """Data-access object for ``rule_specs`` and ``rule_projections``."""

    def __init__(self, db: DatabasePool) -> None:
        self._db = db

    # ------------------------------------------------------------------
    # rule_specs
    # ------------------------------------------------------------------

    def create(
        self,
        *,
        rule_id: str,
        scope: str,
        scope_key: str = "",
        title: str = "",
        content: str = "",
        content_sha: str = "",
        status: str = STATUS_DRAFT,
        version: int = 1,
        author_id: str | None = None,
    ) -> RuleSpec:
        """Insert a new rule spec and return the stored row."""
        now = int(time.time())
        with self._db.transaction() as conn:
            conn.execute(
                """
                INSERT INTO rule_specs(
                    rule_id, scope, scope_key, title, content, content_sha,
                    status, version, author_id, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    rule_id,
                    scope,
                    scope_key,
                    title,
                    content,
                    content_sha,
                    status,
                    int(version),
                    str(author_id) if author_id else None,
                    now,
                    now,
                ),
            )
        row = self.get(rule_id)
        if row is None:
            raise RuntimeError(f"rule {rule_id!r} vanished right after insert")
        return row

    def get(self, rule_id: str) -> RuleSpec | None:
        with self._db.connect() as conn:
            row = conn.execute(
                "SELECT * FROM rule_specs WHERE rule_id = ?",
                (rule_id,),
            ).fetchone()
        return RuleSpec.from_row(row) if row is not None else None

    def list_specs(
        self,
        *,
        scope: str | None = None,
        scope_key: str | None = None,
        status: str | None = None,
        limit: int = 200,
    ) -> list[RuleSpec]:
        """List rule specs, newest first, optionally filtered by scope/status."""
        conditions: list[str] = []
        params: list[object] = []
        if scope is not None:
            conditions.append("scope = ?")
            params.append(scope)
        if scope_key is not None:
            conditions.append("scope_key = ?")
            params.append(scope_key)
        if status is not None:
            conditions.append("status = ?")
            params.append(status)
        sql = "SELECT * FROM rule_specs"
        if conditions:
            sql += " WHERE " + " AND ".join(conditions)
        sql += " ORDER BY updated_at DESC, id DESC LIMIT ?"
        params.append(int(limit))
        with self._db.connect() as conn:
            rows = conn.execute(sql, params).fetchall()
        return [RuleSpec.from_row(row) for row in rows]

    def pending(self, limit: int = 200) -> list[RuleSpec]:
        """Rules waiting for review — the pending panel's data source."""
        with self._db.connect() as conn:
            rows = conn.execute(
                """
                SELECT * FROM rule_specs
                WHERE status = ?
                ORDER BY updated_at ASC, id ASC
                LIMIT ?
                """,
                (STATUS_PENDING, int(limit)),
            ).fetchall()
        return [RuleSpec.from_row(row) for row in rows]

    def update_content(
        self,
        rule_id: str,
        *,
        title: str,
        content: str,
        content_sha: str,
        author_id: str | None = None,
    ) -> RuleSpec | None:
        """Replace the rule text: version +1 and back to ``draft``."""
        now = int(time.time())
        with self._db.transaction() as conn:
            conn.execute(
                """
                UPDATE rule_specs
                SET title = ?,
                    content = ?,
                    content_sha = ?,
                    status = ?,
                    version = version + 1,
                    author_id = COALESCE(?, author_id),
                    reviewer_id = NULL,
                    review_note = NULL,
                    reviewed_at = NULL,
                    updated_at = ?
                WHERE rule_id = ?
                """,
                (
                    title,
                    content,
                    content_sha,
                    STATUS_DRAFT,
                    str(author_id) if author_id else None,
                    now,
                    rule_id,
                ),
            )
        return self.get(rule_id)

    def set_status(
        self,
        rule_id: str,
        status: str,
        *,
        reviewer_id: str | None = None,
        review_note: str | None = None,
    ) -> RuleSpec | None:
        """Move a rule to another review state and stamp the review.

        ``review_note`` keeps its old value when none is given, so the note of
        the approval survives the later transition to ``projected``.
        """
        now = int(time.time())
        with self._db.transaction() as conn:
            conn.execute(
                """
                UPDATE rule_specs
                SET status = ?,
                    reviewer_id = COALESCE(?, reviewer_id),
                    review_note = COALESCE(?, review_note),
                    reviewed_at = ?,
                    updated_at = ?
                WHERE rule_id = ?
                """,
                (
                    status,
                    str(reviewer_id) if reviewer_id else None,
                    review_note,
                    now,
                    now,
                    rule_id,
                ),
            )
        return self.get(rule_id)

    def set_projected(self, rule_id: str) -> RuleSpec | None:
        """Mark a rule as projected — the review note of the approval stays."""
        now = int(time.time())
        with self._db.transaction() as conn:
            conn.execute(
                "UPDATE rule_specs SET status = ?, updated_at = ? WHERE rule_id = ?",
                (STATUS_PROJECTED, now, rule_id),
            )
        return self.get(rule_id)

    # ------------------------------------------------------------------
    # rule_projections
    # ------------------------------------------------------------------

    def upsert_projection(
        self,
        *,
        rule_id: str,
        target_kind: str,
        target_id: str,
        target_path: str,
        content_sha: str,
        state: str,
        detail: str | None = None,
    ) -> RuleProjection:
        """Record (or refresh) the ledger row of one projection target.

        The ledger has no unique constraint on (rule, target) — the contract
        only asks for the rule and state indexes — so the refresh is an
        explicit select-then-write instead of an ``ON CONFLICT`` upsert.
        """
        now = int(time.time())
        with self._db.transaction() as conn:
            existing = conn.execute(
                """
                SELECT id FROM rule_projections
                WHERE rule_id = ? AND target_kind = ? AND target_id = ?
                """,
                (rule_id, target_kind, target_id),
            ).fetchone()
            if existing is None:
                conn.execute(
                    """
                    INSERT INTO rule_projections(
                        rule_id, target_kind, target_id, target_path,
                        content_sha, state, detail, updated_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        rule_id,
                        target_kind,
                        target_id,
                        target_path,
                        content_sha,
                        state,
                        detail,
                        now,
                    ),
                )
            else:
                conn.execute(
                    """
                    UPDATE rule_projections
                    SET target_path = ?,
                        content_sha = ?,
                        state = ?,
                        detail = ?,
                        updated_at = ?
                    WHERE id = ?
                    """,
                    (target_path, content_sha, state, detail, now, int(existing["id"])),
                )
        row = self.get_projection(rule_id, target_kind, target_id)
        if row is None:
            raise RuntimeError(f"projection {rule_id!r}/{target_kind!r} vanished after upsert")
        return row

    def get_projection(
        self, rule_id: str, target_kind: str, target_id: str
    ) -> RuleProjection | None:
        with self._db.connect() as conn:
            row = conn.execute(
                """
                SELECT * FROM rule_projections
                WHERE rule_id = ? AND target_kind = ? AND target_id = ?
                """,
                (rule_id, target_kind, target_id),
            ).fetchone()
        return RuleProjection.from_row(row) if row is not None else None

    def list_projections(
        self,
        *,
        rule_id: str | None = None,
        state: str | None = None,
        limit: int = 500,
    ) -> list[RuleProjection]:
        """Projection ledger rows, newest first."""
        conditions: list[str] = []
        params: list[object] = []
        if rule_id is not None:
            conditions.append("rule_id = ?")
            params.append(rule_id)
        if state is not None:
            conditions.append("state = ?")
            params.append(state)
        sql = "SELECT * FROM rule_projections"
        if conditions:
            sql += " WHERE " + " AND ".join(conditions)
        sql += " ORDER BY updated_at DESC, id DESC LIMIT ?"
        params.append(int(limit))
        with self._db.connect() as conn:
            rows = conn.execute(sql, params).fetchall()
        return [RuleProjection.from_row(row) for row in rows]

    def projections_for_rule(self, rule_id: str) -> list[RuleProjection]:
        """Every ledger row of one rule."""
        with self._db.connect() as conn:
            rows = conn.execute(
                """
                SELECT * FROM rule_projections
                WHERE rule_id = ?
                ORDER BY id ASC
                """,
                (rule_id,),
            ).fetchall()
        return [RuleProjection.from_row(row) for row in rows]
