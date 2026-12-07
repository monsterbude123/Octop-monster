/**
 * Labels of the office rules — the four layers of the office hierarchy and
 * the review / projection states. Every label goes through ``t(key, 中文默认)``
 * so the pages stay readable without the locale files.
 */
import type {
  OfficeProjectionState,
  OfficeRuleScope,
  OfficeRuleStatus,
} from "../../../api/types/officeRules";

type Translate = (key: string, fallback: string) => string;

/** 来源层：哪一层产生的这条规则。 */
export function scopeLabel(
  scope: OfficeRuleScope,
  t: Translate,
): string {
  switch (scope) {
    case "office":
      return t("office.rule.scope.office", "办公区级");
    case "workspace":
      return t("office.rule.scope.workspace", "工作区级");
    case "project":
      return t("office.rule.scope.project", "项目级");
    case "agent":
      return t("office.rule.scope.agent", "bot 级");
    default:
      return scope;
  }
}

/** 审核状态机上的位置。 */
export function statusLabel(status: OfficeRuleStatus, t: Translate): string {
  switch (status) {
    case "draft":
      return t("office.rule.status.draft", "草稿");
    case "pending":
      return t("office.rule.status.pending", "待审");
    case "approved":
      return t("office.rule.status.approved", "已批准");
    case "rejected":
      return t("office.rule.status.rejected", "已驳回");
    case "projected":
      return t("office.rule.status.projected", "已投影生效");
    default:
      return status;
  }
}

/** 投影台账状态 — 「是否已投影生效」的口径。 */
export function projectionStateLabel(
  state: OfficeProjectionState,
  t: Translate,
): string {
  switch (state) {
    case "applied":
      return t("office.projection.applied", "已投影生效");
    case "failed":
      return t("office.projection.failed", "已批准但投影失败");
    case "conflict":
      return t("office.projection.conflict", "落点被改过，需人工处理");
    case "stale":
      return t("office.projection.stale", "落点内容已漂移");
    default:
      return state;
  }
}

/** antd tag colour of a projection state. */
export function projectionStateColor(
  state: OfficeProjectionState | "none",
): string {
  switch (state) {
    case "applied":
      return "green";
    case "failed":
      return "red";
    case "conflict":
      return "orange";
    case "stale":
      return "gold";
    default:
      return "default";
  }
}

/** antd tag colour of a review status. */
export function statusColor(status: OfficeRuleStatus): string {
  switch (status) {
    case "draft":
      return "default";
    case "pending":
      return "blue";
    case "approved":
      return "cyan";
    case "rejected":
      return "red";
    case "projected":
      return "green";
    default:
      return "default";
  }
}

/**
 * Summarise the projection ledger of one rule.
 *
 * The worst state wins — a rule with one failed target is **not** effective
 * everywhere, and the panel has to say so.
 */
export function summarizeProjection(
  states: OfficeProjectionState[],
  t: Translate,
): { text: string; state: OfficeProjectionState | "none" } {
  if (states.length === 0) {
    return { text: t("office.projection.none", "未投影"), state: "none" };
  }
  const order: OfficeProjectionState[] = ["conflict", "failed", "stale", "applied"];
  for (const candidate of order) {
    if (states.includes(candidate)) {
      return { text: projectionStateLabel(candidate, t), state: candidate };
    }
  }
  return { text: projectionStateLabel("applied", t), state: "applied" };
}
