/**
 * Labels of the office rules — the four layers of the office hierarchy and
 * the review / projection states. Every label goes through `t(key, 中文默认)`
 * so the pages stay readable without the locale files.
 *
 * Colour is **not** decided here any more: the office pages use the
 * token-based `StatusChip` / `ScopeChip` owners, so this module only owns
 * the words.
 */
import type {
  OfficeProjectionState,
  OfficeRuleProjection,
  OfficeRuleScope,
  OfficeRuleStatus,
  OfficeRuleSpec,
} from "../../../api/types/officeRules";

type Translate = (key: string, fallback: string) => string;

/** 来源层：哪一层产生的这条规则。 */
export function scopeLabel(scope: OfficeRuleScope, t: Translate): string {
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

/**
 * 后端的时间戳是秒级 Unix 时间戳（字符串或数字），显示成人读的日期。
 *
 * 界面上出现裸时间戳（1796657315）不是「简洁」，是没人能读。
 */
export function formatDate(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "-";
  const raw = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(raw)) return String(value);
  // 秒级乘 1000；已经是毫秒的就不动
  const ms = raw > 1e12 ? raw : raw * 1000;
  const date = new Date(ms);
  return Number.isNaN(date.getTime())
    ? String(value)
    : date.toISOString().slice(0, 10);
}

/** 可见性：谁能看到这个 skill 包。 */
export function visibilityLabel(
  visibility: "all" | "groups" | "owner" | undefined,
  t: Translate,
): string {
  switch (visibility) {
    case "all":
      return t("office.pkg.visibilityAll", "全员");
    case "groups":
      return t("office.pkg.visibilityGroups", "指定分组");
    case "owner":
      return t("office.pkg.visibilityOwner", "仅自己");
    default:
      return t("office.pkg.visibilityUnknown", "未声明");
  }
}

/** 复制策略：别人能不能把这个包复制走。 */
export function copyPolicyLabel(
  policy: "snapshot" | "lock" | "deny" | undefined,
  t: Translate,
): string {
  switch (policy) {
    case "snapshot":
      return t("office.pkg.policySnapshot", "快照");
    case "lock":
      return t("office.pkg.policyLock", "锁定");
    case "deny":
      return t("office.pkg.policyDeny", "禁止");
    default:
      return t("office.pkg.policyUnknown", "未声明");
  }
}

/**
 * The worst state of a projection ledger — a rule with one failed target is
 * **not** effective everywhere, and the panel has to say so.
 */
export function worstProjectionState(
  states: OfficeProjectionState[],
): OfficeProjectionState | "none" {
  if (states.length === 0) return "none";
  const order: OfficeProjectionState[] = [
    "conflict",
    "failed",
    "stale",
    "applied",
  ];
  for (const candidate of order) {
    if (states.includes(candidate)) return candidate;
  }
  return "applied";
}

/**
 * The single state a card shows.
 *
 * A rule carries two state machines (contract §3): the review status and the
 * projection ledger. Showing both is how the same state ended up expressed
 * twice, so the card shows **one** marker — the one that needs a human:
 *
 *   - a rule waiting for a human (草稿 / 待审 / 已驳回) shows its review state;
 *   - a rule that passed the review shows the projection state.
 */
export function effectiveStatus(
  rule: OfficeRuleSpec,
  projections: OfficeRuleProjection[],
): { kind: "rule" | "projection"; state: string } {
  if (
    rule.status === "draft" ||
    rule.status === "pending" ||
    rule.status === "rejected"
  ) {
    return { kind: "rule", state: rule.status };
  }
  const worst = worstProjectionState(projections.map((p) => p.state));
  if (worst === "none") return { kind: "rule", state: rule.status };
  return { kind: "projection", state: worst };
}

/**
 * Summarise the projection ledger of one rule (worst state wins).
 */
export function summarizeProjection(
  states: OfficeProjectionState[],
  t: Translate,
): { text: string; state: OfficeProjectionState | "none" } {
  const worst = worstProjectionState(states);
  if (worst === "none") {
    return { text: t("office.projection.none", "未投影"), state: "none" };
  }
  return { text: projectionStateLabel(worst, t), state: worst };
}
