/**
 * Office rules — the office source of truth and its review flow.
 *
 * Mirrors ``src/octop/api/routers/office_rules.py`` (contract §5):
 *   draft → submit → pending → approve → approved → project → projected
 *   pending → reject → rejected → edit → draft
 */

/** Scope of a rule. ``office`` / ``workspace`` are projected; the rest is read in place. */
export type OfficeRuleScope = "office" | "workspace" | "project" | "agent";

/** Review state of a rule. */
export type OfficeRuleStatus =
  | "draft"
  | "pending"
  | "approved"
  | "rejected"
  | "projected";

/** State of one projection ledger row. */
export type OfficeProjectionState = "applied" | "conflict" | "failed" | "stale";

/** Kind of the place a rule is projected into. */
export type OfficeProjectionTargetKind =
  | "runner_global"
  | "agent_workspace"
  | "project_agents_md";

export interface OfficeRuleSpec {
  rule_id: string;
  scope: OfficeRuleScope;
  scope_key: string;
  title: string;
  content: string;
  content_sha: string;
  status: OfficeRuleStatus;
  version: number;
  author_id: string | null;
  reviewer_id: string | null;
  review_note: string | null;
  created_at: number;
  updated_at: number;
  reviewed_at: number | null;
}

export interface OfficeRuleProjection {
  rule_id: string;
  target_kind: OfficeProjectionTargetKind;
  target_id: string;
  target_path: string;
  content_sha: string;
  state: OfficeProjectionState;
  detail: string | null;
  updated_at: number;
}

export interface OfficeRuleDetail extends OfficeRuleSpec {
  projections: OfficeRuleProjection[];
}

/** What the projection did on one target (approve / reconcile answer). */
export interface OfficeProjectionOutcome {
  target_kind: OfficeProjectionTargetKind;
  target_id: string;
  target_path: string;
  state: OfficeProjectionState;
  detail: string | null;
  content_sha: string;
}

export interface OfficeApproveResult {
  rule: OfficeRuleSpec;
  projections: OfficeProjectionOutcome[];
}

export interface OfficeRuleListQuery {
  scope?: OfficeRuleScope;
  status?: OfficeRuleStatus;
}

export interface OfficeProjectionQuery {
  rule_id?: string;
  state?: OfficeProjectionState;
}

export interface CreateOfficeRuleBody {
  scope: OfficeRuleScope;
  scope_key: string;
  title: string;
  content: string;
}

export interface UpdateOfficeRuleBody {
  title: string;
  content: string;
}
