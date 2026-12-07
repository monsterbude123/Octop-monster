"""tests/unit/db/test_repo_rule_specs.py — the rule spec and projection ledger."""

from __future__ import annotations

from pathlib import Path

import pytest

from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.rule_specs import (
    PROJECTION_APPLIED,
    PROJECTION_CONFLICT,
    PROJECTION_STALE,
    STATUS_APPROVED,
    STATUS_DRAFT,
    STATUS_PENDING,
    STATUS_PROJECTED,
    STATUS_REJECTED,
    RuleSpecRepo,
)


@pytest.fixture
def repo(tmp_path: Path) -> RuleSpecRepo:
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    return RuleSpecRepo(pool)


def _create(repo: RuleSpecRepo, rule_id: str = "R1", **kwargs: object) -> object:
    payload: dict[str, object] = {
        "rule_id": rule_id,
        "scope": "office",
        "scope_key": "",
        "title": "Speak Chinese",
        "content": "Always answer in Chinese.",
        "content_sha": "a" * 64,
        "author_id": "alice",
    }
    payload.update(kwargs)
    return repo.create(**payload)  # type: ignore[arg-type]


def test_create_and_get_keeps_every_field(repo: RuleSpecRepo) -> None:
    created = _create(repo)
    assert created.status == STATUS_DRAFT
    assert created.version == 1
    assert created.scope == "office"
    assert created.scope_key == ""
    assert created.title == "Speak Chinese"
    assert created.content == "Always answer in Chinese."
    assert created.content_sha == "a" * 64
    assert created.author_id == "alice"
    assert created.reviewer_id is None
    assert created.review_note is None
    assert created.reviewed_at is None

    loaded = repo.get("R1")
    assert loaded is not None
    assert loaded.rule_id == "R1"
    assert loaded.content_sha == "a" * 64
    assert loaded.pk == created.pk


def test_get_missing_rule_returns_none(repo: RuleSpecRepo) -> None:
    assert repo.get("nope") is None


def test_update_content_bumps_version_and_returns_to_draft(repo: RuleSpecRepo) -> None:
    _create(repo)
    repo.set_status("R1", STATUS_PENDING)
    repo.set_status("R1", STATUS_APPROVED, reviewer_id="bob", review_note="fine")

    updated = repo.update_content(
        "R1",
        title="Speak Chinese (v2)",
        content="Answer in Chinese.",
        content_sha="b" * 64,
        author_id="alice",
    )
    assert updated is not None
    assert updated.version == 2
    assert updated.status == STATUS_DRAFT
    assert updated.content == "Answer in Chinese."
    assert updated.content_sha == "b" * 64
    assert updated.reviewer_id is None
    assert updated.review_note is None
    assert updated.reviewed_at is None


def test_set_status_records_the_reviewer(repo: RuleSpecRepo) -> None:
    _create(repo)
    approved = repo.set_status("R1", STATUS_APPROVED, reviewer_id="bob", review_note="ok")
    assert approved is not None
    assert approved.status == STATUS_APPROVED
    assert approved.reviewer_id == "bob"
    assert approved.review_note == "ok"
    assert approved.reviewed_at is not None

    rejected = repo.set_status("R1", STATUS_REJECTED, reviewer_id="bob", review_note="no")
    assert rejected is not None
    assert rejected.status == STATUS_REJECTED
    assert rejected.review_note == "no"


def test_list_filters_by_scope_and_status(repo: RuleSpecRepo) -> None:
    _create(repo, rule_id="R1")
    _create(repo, rule_id="R2", scope="workspace", scope_key="ws-1")
    _create(repo, rule_id="R3")
    repo.set_status("R3", STATUS_PENDING)

    office = repo.list_specs(scope="office")
    assert {row.rule_id for row in office} == {"R1", "R3"}

    workspace = repo.list_specs(scope="workspace", scope_key="ws-1")
    assert [row.rule_id for row in workspace] == ["R2"]

    pending = repo.list_specs(status=STATUS_PENDING)
    assert [row.rule_id for row in pending] == ["R3"]

    everything = repo.list_specs()
    assert {row.rule_id for row in everything} == {"R1", "R2", "R3"}


def test_pending_returns_only_the_review_queue(repo: RuleSpecRepo) -> None:
    _create(repo, rule_id="R1")
    _create(repo, rule_id="R2")
    _create(repo, rule_id="R3")
    repo.set_status("R2", STATUS_PENDING)
    repo.set_status("R3", STATUS_PENDING)
    repo.set_status("R3", STATUS_PROJECTED)

    pending = repo.pending()
    assert [row.rule_id for row in pending] == ["R2"]


def test_projection_ledger_upserts_one_row_per_target(repo: RuleSpecRepo) -> None:
    _create(repo)

    first = repo.upsert_projection(
        rule_id="R1",
        target_kind="project_agents_md",
        target_id="/workspace/demo",
        target_path="/workspace/demo/AGENTS.md",
        content_sha="a" * 64,
        state=PROJECTION_APPLIED,
    )
    assert first.state == PROJECTION_APPLIED
    assert first.content_sha == "a" * 64

    second = repo.upsert_projection(
        rule_id="R1",
        target_kind="project_agents_md",
        target_id="/workspace/demo",
        target_path="/workspace/demo/AGENTS.md",
        content_sha="b" * 64,
        state=PROJECTION_CONFLICT,
        detail="hand edited",
    )
    assert second.pk == first.pk
    assert second.content_sha == "b" * 64
    assert second.state == PROJECTION_CONFLICT
    assert second.detail == "hand edited"
    assert len(repo.projections_for_rule("R1")) == 1


def test_projection_ledger_filters(repo: RuleSpecRepo) -> None:
    _create(repo, rule_id="R1")
    _create(repo, rule_id="R2")
    repo.upsert_projection(
        rule_id="R1",
        target_kind="runner_global",
        target_id="codex",
        target_path="/data/.codex/AGENTS.md",
        content_sha="a" * 64,
        state=PROJECTION_APPLIED,
    )
    repo.upsert_projection(
        rule_id="R2",
        target_kind="runner_global",
        target_id="mcode",
        target_path="~/.minimax/AGENTS.md",
        content_sha="b" * 64,
        state=PROJECTION_STALE,
    )

    assert len(repo.list_projections()) == 2
    assert [row.rule_id for row in repo.list_projections(rule_id="R1")] == ["R1"]
    conflicts = repo.list_projections(state=PROJECTION_STALE)
    assert [row.target_id for row in conflicts] == ["mcode"]
    assert repo.get_projection("R1", "runner_global", "codex") is not None
    assert repo.get_projection("R1", "runner_global", "unknown") is None
