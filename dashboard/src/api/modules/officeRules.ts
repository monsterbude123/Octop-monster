import { request } from "../request";
import type {
  OfficeApproveResult,
  OfficeProjectionOutcome,
  OfficeProjectionQuery,
  OfficeRuleDetail,
  OfficeRuleListQuery,
  OfficeRuleProjection,
  OfficeRuleSpec,
  CreateOfficeRuleBody,
  UpdateOfficeRuleBody,
} from "../types/officeRules";

/**
 * Office rules API (contract §5).
 *
 * All paths are relative — ``request()`` already prefixes ``/api``, and the
 * backend mounts this router under ``/api/office``.
 */
export const officeRulesApi = {
  /** List the rules of this office, optionally filtered by scope / state. */
  list: (query?: OfficeRuleListQuery) => {
    const search = new URLSearchParams();
    if (query?.scope) search.set("scope", query.scope);
    if (query?.status) search.set("status", query.status);
    const qs = search.toString();
    return request<OfficeRuleSpec[]>(`/office/rules${qs ? `?${qs}` : ""}`);
  },

  /** Create a draft — it has no effect until it went through the review flow. */
  create: (body: CreateOfficeRuleBody) =>
    request<OfficeRuleSpec>("/office/rules", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  /** One rule including the state of its projections. */
  get: (ruleId: string) =>
    request<OfficeRuleDetail>(`/office/rules/${encodeURIComponent(ruleId)}`),

  /** Replace the rule text: the version grows by one and the rule returns to draft. */
  update: (ruleId: string, body: UpdateOfficeRuleBody) =>
    request<OfficeRuleSpec>(`/office/rules/${encodeURIComponent(ruleId)}`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),

  /** Send a draft to the review queue. */
  submit: (ruleId: string) =>
    request<OfficeRuleSpec>(
      `/office/rules/${encodeURIComponent(ruleId)}/submit`,
      { method: "POST" },
    ),

  /** Approve a pending rule and project it into its targets. */
  approve: (ruleId: string, reviewNote?: string) =>
    request<OfficeApproveResult>(
      `/office/rules/${encodeURIComponent(ruleId)}/approve`,
      {
        method: "POST",
        body: JSON.stringify({ review_note: reviewNote ?? "" }),
      },
    ),

  /** Reject a pending rule; the reason is kept on the rule. */
  reject: (ruleId: string, reviewNote: string) =>
    request<OfficeRuleSpec>(`/office/rules/${encodeURIComponent(ruleId)}/reject`, {
      method: "POST",
      body: JSON.stringify({ review_note: reviewNote }),
    }),

  /** The review queue of the pending panel. */
  pending: () => request<OfficeRuleSpec[]>("/office/rules/pending"),

  /** The projection ledger — including conflicts and drift. */
  projections: (query?: OfficeProjectionQuery) => {
    const search = new URLSearchParams();
    if (query?.rule_id) search.set("rule_id", query.rule_id);
    if (query?.state) search.set("state", query.state);
    const qs = search.toString();
    return request<OfficeRuleProjection[]>(
      `/office/rules/projections${qs ? `?${qs}` : ""}`,
    );
  },

  /** Compare the targets with the ledger and refresh the ledger rows. */
  reconcile: (ruleId?: string) =>
    request<OfficeProjectionOutcome[]>("/office/rules/reconcile", {
      method: "POST",
      body: JSON.stringify({ rule_id: ruleId ?? "" }),
    }),
};
