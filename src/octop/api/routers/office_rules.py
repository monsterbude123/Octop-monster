"""Office rules router — the office rule source of truth and its review flow.

The rules live in Octop's own database; this router is the HTTP surface of
the review flow (draft → pending → approved → projected) and of the
projection ledger.
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Body, Depends, Query
from pydantic import BaseModel, Field

from octop.api.deps import get_server, require_permission
from octop.infra.agents.office.rules import OfficeRuleService
from octop.infra.agents.office.targets import build_office_rule_service
from octop.infra.db.repos.rule_specs import RuleProjection, RuleSpec
from octop.infra.errors import ErrorCode, OctopError

router = APIRouter()


class CreateRuleBody(BaseModel):
    """Body of ``POST /api/office/rules``."""

    scope: str = Field(
        description=(
            "Scope of the rule: 'office' (whole instance), 'workspace' (one "
            "workspace directory), 'project' or 'agent' (read in place, never "
            "projected)."
        ),
    )
    scope_key: str = Field(
        default="",
        description=(
            "Locator inside the scope. Office rules use the empty string; "
            "workspace rules use the workspace directory; project rules the "
            "project path; agent rules the agent id."
        ),
    )
    title: str = Field(default="", description="Title shown in the list and the review panel.")
    content: str = Field(default="", description="Rule text (Markdown).")


class UpdateRuleBody(BaseModel):
    """Body of ``PUT /api/office/rules/{rule_id}``."""

    title: str = Field(default="", description="New title of the rule; empty keeps the old one.")
    content: str = Field(description="New rule text (Markdown).")


class ApproveBody(BaseModel):
    """Body of ``POST /api/office/rules/{rule_id}/approve``."""

    review_note: str = Field(default="", description="Optional note kept on the rule.")


class RejectBody(BaseModel):
    """Body of ``POST /api/office/rules/{rule_id}/reject``."""

    review_note: str = Field(default="", description="Reason of the rejection.")


class ReconcileBody(BaseModel):
    """Body of ``POST /api/office/rules/reconcile``."""

    rule_id: str = Field(default="", description="Reconcile one rule; empty means all rules.")


class RuleSpecOut(BaseModel):
    """One rule of the office."""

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


class ProjectionOut(BaseModel):
    """One row of the projection ledger."""

    rule_id: str
    target_kind: str
    target_id: str
    target_path: str
    content_sha: str
    state: str
    detail: str | None
    updated_at: int


class RuleDetailOut(RuleSpecOut):
    """One rule including the state of its projections."""

    projections: list[ProjectionOut] = Field(default_factory=list)


class ProjectionOutcomeOut(BaseModel):
    """What the last projection did on one target."""

    target_kind: str
    target_id: str
    target_path: str
    state: str
    detail: str | None
    content_sha: str


class ApproveResultOut(BaseModel):
    """Result of an approval: the rule plus what the projection did."""

    rule: RuleSpecOut
    projections: list[ProjectionOutcomeOut] = Field(default_factory=list)


def _rule_out(rule: RuleSpec) -> RuleSpecOut:
    return RuleSpecOut(
        rule_id=rule.rule_id,
        scope=rule.scope,
        scope_key=rule.scope_key,
        title=rule.title,
        content=rule.content,
        content_sha=rule.content_sha,
        status=rule.status,
        version=rule.version,
        author_id=rule.author_id,
        reviewer_id=rule.reviewer_id,
        review_note=rule.review_note,
        created_at=rule.created_at,
        updated_at=rule.updated_at,
        reviewed_at=rule.reviewed_at,
    )


def _projection_out(row: RuleProjection) -> ProjectionOut:
    return ProjectionOut(
        rule_id=row.rule_id,
        target_kind=row.target_kind,
        target_id=row.target_id,
        target_path=row.target_path,
        content_sha=row.content_sha,
        state=row.state,
        detail=row.detail,
        updated_at=row.updated_at,
    )


def _service(server: Any) -> OfficeRuleService:
    return build_office_rule_service(server)


@router.get(
    "/rules",
    summary="List office rules",
    response_model=list[RuleSpecOut],
)
async def list_rules(
    scope: str | None = Query(default=None, description="Filter by scope."),
    status: str | None = Query(default=None, description="Filter by review state."),
    _: Any = Depends(require_permission("office_rules")),
    server: Any = Depends(get_server),
) -> list[RuleSpecOut]:
    """List the rules of this office, optionally filtered by scope or state."""
    service = _service(server)
    rules = await service.list_specs(scope=scope, status=status)
    return [_rule_out(rule) for rule in rules]


@router.post(
    "/rules",
    status_code=201,
    summary="Create an office rule draft",
    response_model=RuleSpecOut,
)
async def create_rule(
    body: CreateRuleBody,
    user: Any = Depends(require_permission("office_rules")),
    server: Any = Depends(get_server),
) -> RuleSpecOut:
    """Create a rule in ``draft`` state — it has no effect until it is approved."""
    service = _service(server)
    rule = await service.create_draft(
        scope=body.scope,
        scope_key=body.scope_key,
        title=body.title,
        content=body.content,
        author_id=user.username,
    )
    return _rule_out(rule)


@router.get(
    "/rules/pending",
    summary="List the rules waiting for review",
    response_model=list[RuleSpecOut],
)
async def list_pending(
    _: Any = Depends(require_permission("office_rules")),
    server: Any = Depends(get_server),
) -> list[RuleSpecOut]:
    """The review queue of the pending panel."""
    service = _service(server)
    rules = await service.pending()
    return [_rule_out(rule) for rule in rules]


@router.get(
    "/rules/projections",
    summary="List the projection ledger",
    response_model=list[ProjectionOut],
)
async def list_projections(
    rule_id: str | None = Query(default=None, description="Only this rule."),
    state: str | None = Query(default=None, description="Only this ledger state."),
    _: Any = Depends(require_permission("office_rules")),
    server: Any = Depends(get_server),
) -> list[ProjectionOut]:
    """Every projection row — including conflicts and drift."""
    service = _service(server)
    rows = await service.list_projections(rule_id=rule_id, state=state)
    return [_projection_out(row) for row in rows]


@router.post(
    "/rules/reconcile",
    summary="Reconcile the projections with the targets",
    response_model=list[ProjectionOutcomeOut],
)
async def reconcile_rules(
    body: ReconcileBody = Body(default_factory=ReconcileBody),
    _: Any = Depends(require_permission("office_rules")),
    server: Any = Depends(get_server),
) -> list[ProjectionOutcomeOut]:
    """Compare the targets with the ledger and refresh the ledger rows."""
    service = _service(server)
    outcomes = await service.reconcile(body.rule_id or None)
    return [
        ProjectionOutcomeOut(
            target_kind=outcome.target_kind,
            target_id=outcome.target_id,
            target_path=outcome.target_path,
            state=outcome.state,
            detail=outcome.detail,
            content_sha=outcome.content_sha,
        )
        for outcome in outcomes
    ]


@router.get(
    "/rules/{rule_id}",
    summary="Get one office rule",
    response_model=RuleDetailOut,
)
async def get_rule(
    rule_id: str,
    _: Any = Depends(require_permission("office_rules")),
    server: Any = Depends(get_server),
) -> RuleDetailOut:
    """One rule including the state of its projections."""
    service = _service(server)
    rule = await service.get(rule_id)
    if rule is None:
        raise OctopError(ErrorCode.NOT_FOUND, f"rule {rule_id!r} not found")
    rows = await service.list_projections(rule_id=rule_id)
    detail = _rule_out(rule).model_dump()
    return RuleDetailOut(**detail, projections=[_projection_out(row) for row in rows])


@router.put(
    "/rules/{rule_id}",
    summary="Edit an office rule",
    response_model=RuleSpecOut,
)
async def update_rule(
    rule_id: str,
    body: UpdateRuleBody,
    user: Any = Depends(require_permission("office_rules")),
    server: Any = Depends(get_server),
) -> RuleSpecOut:
    """Replace the rule text: the version grows by one and the rule returns to ``draft``."""
    service = _service(server)
    rule = await service.update_content(
        rule_id,
        title=body.title,
        content=body.content,
        author_id=user.username,
    )
    return _rule_out(rule)


@router.post(
    "/rules/{rule_id}/submit",
    summary="Submit an office rule for review",
    response_model=RuleSpecOut,
)
async def submit_rule(
    rule_id: str,
    user: Any = Depends(require_permission("office_rules")),
    server: Any = Depends(get_server),
) -> RuleSpecOut:
    """Send a draft to the review queue."""
    service = _service(server)
    rule = await service.submit(rule_id, actor=user.username)
    return _rule_out(rule)


@router.post(
    "/rules/{rule_id}/approve",
    summary="Approve an office rule and project it",
    response_model=ApproveResultOut,
)
async def approve_rule(
    rule_id: str,
    body: ApproveBody = Body(default_factory=ApproveBody),
    user: Any = Depends(require_permission("office_rules")),
    server: Any = Depends(get_server),
) -> ApproveResultOut:
    """Approve a pending rule and project it into its targets."""
    service = _service(server)
    rule, outcomes = await service.approve(
        rule_id,
        reviewer_id=user.username,
        review_note=body.review_note,
    )
    return ApproveResultOut(
        rule=_rule_out(rule),
        projections=[
            ProjectionOutcomeOut(
                target_kind=outcome.target_kind,
                target_id=outcome.target_id,
                target_path=outcome.target_path,
                state=outcome.state,
                detail=outcome.detail,
                content_sha=outcome.content_sha,
            )
            for outcome in outcomes
        ],
    )


@router.post(
    "/rules/{rule_id}/reject",
    summary="Reject an office rule",
    response_model=RuleSpecOut,
)
async def reject_rule(
    rule_id: str,
    body: RejectBody = Body(default_factory=RejectBody),
    user: Any = Depends(require_permission("office_rules")),
    server: Any = Depends(get_server),
) -> RuleSpecOut:
    """Reject a pending rule; the reason is kept on the rule."""
    service = _service(server)
    rule = await service.reject(
        rule_id,
        reviewer_id=user.username,
        review_note=body.review_note,
    )
    return _rule_out(rule)


__all__ = ["router"]
