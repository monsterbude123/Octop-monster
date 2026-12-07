"""tests/integration/test_office_rules_api.py — the office rule review flow."""

from __future__ import annotations

import hashlib
from pathlib import Path
from typing import Any

import pytest

from octop.infra.agents.office import targets as targets_module
from octop.infra.agents.office.rules import ProjectionTarget, render_block
from octop.infra.agents.office.targets import LocalFileTarget
from octop.infra.db.repos.rule_specs import (
    PROJECTION_APPLIED,
    PROJECTION_CONFLICT,
    TARGET_PROJECT_AGENTS_MD,
)
from tests.support.auth import create_user


def _sha(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


@pytest.fixture
def office_target(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> Path:
    """Project the rules into one local ``AGENTS.md`` instead of the real targets."""
    target_file = tmp_path / "project" / "AGENTS.md"
    target_file.parent.mkdir(parents=True, exist_ok=True)
    target_file.write_text("# project rules\n", encoding="utf-8")

    def _targets(_server: Any, _rule: Any) -> list[ProjectionTarget]:
        local = LocalFileTarget(target_file)
        return [
            ProjectionTarget(
                target_kind=TARGET_PROJECT_AGENTS_MD,
                target_id=str(target_file.parent),
                target_path=str(target_file),
                reader=local.read,
                writer=local.write,
            )
        ]

    monkeypatch.setattr(targets_module, "build_targets", _targets)
    return target_file


async def _create_rule(
    client: Any,
    auth: dict[str, str],
    *,
    title: str = "Speak Chinese",
    content: str = "Always answer in Chinese.",
    scope: str = "office",
    scope_key: str = "",
) -> dict[str, Any]:
    r = await client.post(
        "/api/office/rules",
        headers=auth,
        json={
            "scope": scope,
            "scope_key": scope_key,
            "title": title,
            "content": content,
        },
    )
    assert r.status_code == 201, r.text
    return dict(r.json())


async def test_office_rule_lifecycle(env, office_target: Path) -> None:
    client, srv, auth = env

    created = await _create_rule(client, auth)
    rule_id = created["rule_id"]
    assert created["status"] == "draft"
    assert created["version"] == 1
    assert created["content_sha"] == _sha("Always answer in Chinese.")

    pending = (await client.get("/api/office/rules/pending", headers=auth)).json()
    assert pending == []

    submitted = await client.post(f"/api/office/rules/{rule_id}/submit", headers=auth)
    assert submitted.status_code == 200, submitted.text
    assert submitted.json()["status"] == "pending"

    pending = (await client.get("/api/office/rules/pending", headers=auth)).json()
    assert [row["rule_id"] for row in pending] == [rule_id]

    approved = await client.post(
        f"/api/office/rules/{rule_id}/approve",
        headers=auth,
        json={"review_note": "looks good"},
    )
    assert approved.status_code == 200, approved.text
    body = approved.json()
    assert body["rule"]["status"] == "projected"
    assert body["rule"]["review_note"] == "looks good"
    assert [row["state"] for row in body["projections"]] == [PROJECTION_APPLIED]

    text = office_target.read_text(encoding="utf-8")
    assert "# project rules" in text, "the original content of the file must survive"
    assert "Always answer in Chinese." in text
    assert "octop:office-rules:office" in text
    assert f"sha={_sha('Always answer in Chinese.')}" in text

    detail = (await client.get(f"/api/office/rules/{rule_id}", headers=auth)).json()
    assert detail["rule_id"] == rule_id
    assert [row["state"] for row in detail["projections"]] == [PROJECTION_APPLIED]
    assert detail["projections"][0]["content_sha"] == created["content_sha"]

    ledger = (await client.get("/api/office/rules/projections", headers=auth)).json()
    assert len(ledger) == 1
    assert ledger[0]["rule_id"] == rule_id
    assert ledger[0]["state"] == PROJECTION_APPLIED

    reconciled = await client.post(
        "/api/office/rules/reconcile",
        headers=auth,
        json={"rule_id": rule_id},
    )
    assert reconciled.status_code == 200, reconciled.text
    assert [row["state"] for row in reconciled.json()] == [PROJECTION_APPLIED]
    assert office_target.read_text(encoding="utf-8") == text, "reconcile must not rewrite"

    actions = {row.action for row in srv.services.audit_repo.query(limit=100)}
    assert "office.rule.create" in actions
    assert "office.rule.submit" in actions
    assert "office.rule.approve" in actions
    assert "office.rule.project.ok" in actions


async def test_editing_a_rule_bumps_the_version_and_reprojects(env, office_target: Path) -> None:
    client, _srv, auth = env
    created = await _create_rule(client, auth)
    rule_id = created["rule_id"]
    await client.post(f"/api/office/rules/{rule_id}/submit", headers=auth)
    await client.post(f"/api/office/rules/{rule_id}/approve", headers=auth)
    first_text = office_target.read_text(encoding="utf-8")

    updated = await client.put(
        f"/api/office/rules/{rule_id}",
        headers=auth,
        json={"title": "Speak Chinese v2", "content": "Answer in Chinese, please."},
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["version"] == 2
    assert updated.json()["status"] == "draft"
    assert updated.json()["content_sha"] == _sha("Answer in Chinese, please.")

    # The old version stays in force until the new one is approved.
    assert office_target.read_text(encoding="utf-8") == first_text

    await client.post(f"/api/office/rules/{rule_id}/submit", headers=auth)
    approved = await client.post(f"/api/office/rules/{rule_id}/approve", headers=auth)
    assert approved.json()["rule"]["status"] == "projected"

    text = office_target.read_text(encoding="utf-8")
    assert "Answer in Chinese, please." in text
    assert "Always answer in Chinese." not in text
    assert "# project rules" in text
    assert text.count("octop:office-rules:office") == 2, "one open and one close marker"


async def test_conflicting_target_is_not_overwritten(env, office_target: Path) -> None:
    client, _srv, auth = env
    created = await _create_rule(client, auth)
    rule_id = created["rule_id"]

    # A human wrote their own block into the target before the approval.
    doctored = (
        "# project rules\n\n"
        + render_block("office", "", rule_id, "written by a human", "0" * 64)
        + "\n"
    )
    office_target.write_text(doctored, encoding="utf-8")

    await client.post(f"/api/office/rules/{rule_id}/submit", headers=auth)
    approved = await client.post(f"/api/office/rules/{rule_id}/approve", headers=auth)
    assert approved.status_code == 200, approved.text
    body = approved.json()
    assert [row["state"] for row in body["projections"]] == [PROJECTION_CONFLICT]
    assert "not overwritten" in (body["projections"][0]["detail"] or "")
    assert body["rule"]["status"] == "approved", "a conflict must not block the approval"

    assert office_target.read_text(encoding="utf-8") == doctored, "the target must not change"

    ledger = (await client.get("/api/office/rules/projections", headers=auth)).json()
    assert [row["state"] for row in ledger] == [PROJECTION_CONFLICT]


async def test_rejected_rule_keeps_the_reason(env, office_target: Path) -> None:
    client, _srv, auth = env
    created = await _create_rule(client, auth)
    rule_id = created["rule_id"]
    await client.post(f"/api/office/rules/{rule_id}/submit", headers=auth)

    rejected = await client.post(
        f"/api/office/rules/{rule_id}/reject",
        headers=auth,
        json={"review_note": "too vague"},
    )
    assert rejected.status_code == 200, rejected.text
    assert rejected.json()["status"] == "rejected"
    assert rejected.json()["review_note"] == "too vague"

    pending = (await client.get("/api/office/rules/pending", headers=auth)).json()
    assert pending == []

    # A rejected rule cannot be approved any more.
    again = await client.post(f"/api/office/rules/{rule_id}/approve", headers=auth)
    assert again.status_code == 400


async def test_every_contract_endpoint_exists(env, office_target: Path) -> None:
    """Every path of contract §5 answers — none of them is a 404 or a 405."""
    client, _srv, auth = env
    created = await _create_rule(client, auth)
    rule_id = created["rule_id"]
    checks = [
        ("GET", "/api/office/rules"),
        ("POST", "/api/office/rules"),
        ("GET", "/api/office/rules/pending"),
        ("GET", "/api/office/rules/projections"),
        ("POST", "/api/office/rules/reconcile"),
        ("GET", f"/api/office/rules/{rule_id}"),
        ("PUT", f"/api/office/rules/{rule_id}"),
        ("POST", f"/api/office/rules/{rule_id}/submit"),
        ("POST", f"/api/office/rules/{rule_id}/approve"),
        ("POST", f"/api/office/rules/{rule_id}/reject"),
    ]
    for method, path in checks:
        r = await client.request(method, path, headers=auth, json={})
        assert r.status_code != 404, f"{method} {path} is not routed"
        assert r.status_code != 405, f"{method} {path} has no handler"


async def test_office_rules_require_the_permission(env, office_target: Path) -> None:
    client, _srv, admin_auth = env
    alice_auth = await create_user(client, admin_auth, username="alice", permissions=[])

    r = await client.get("/api/office/rules", headers=alice_auth)
    assert r.status_code == 403

    r = await client.post(
        "/api/office/rules",
        headers=alice_auth,
        json={"scope": "office", "title": "x", "content": "y"},
    )
    assert r.status_code == 403

    r = await client.get("/api/office/rules/pending", headers=alice_auth)
    assert r.status_code == 403
