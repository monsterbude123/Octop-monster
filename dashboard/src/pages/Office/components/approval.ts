/**
 * approval — the one owner of the review actions of a rule.
 *
 * The review flow had two implementations: the queue of the office page and
 * the panel of a selected node. Two owners meant two places where the
 * message after an approval could drift apart, and the reader could not tell
 * which one was the truth.
 *
 * The functions here do the call **and** the reporting: an approval that
 * projected badly is not a green tick, and the words after it are the same
 * everywhere.
 */
import { message } from "@/utils/antdMessage";
import { officeRulesApi } from "../../../api/modules/officeRules";
import type {
  OfficeApproveResult,
  OfficeRuleScope,
  OfficeRuleSpec,
  OfficeRuleStatus,
} from "../../../api/types/officeRules";

/**
 * The words of the office pages.
 *
 * The third argument is the interpolation data of a counted message
 * ("同步到 {{n}} 个 bot") — the count is part of the sentence, not a
 * number glued onto it.
 */
type Translate = (
  key: string,
  fallback: string,
  options?: Record<string, unknown>,
) => string;

/**
 * Report what the approval did — the projection may have failed or hit a
 * conflict even though the rule itself was approved.
 */
export function reportApproval(
  result: OfficeApproveResult,
  t: Translate,
): void {
  const failed = result.projections.filter((p) => p.state === "failed");
  const conflict = result.projections.filter((p) => p.state === "conflict");
  const stale = result.projections.filter((p) => p.state === "stale");

  if (conflict.length > 0) {
    message.warning(
      t("office.pending.approveConflict", "已批准，但落点被改过，需人工处理"),
    );
    return;
  }
  if (failed.length > 0) {
    message.warning(
      t("office.pending.approveFailedProjection", "已批准，但投影失败"),
    );
    return;
  }
  if (stale.length > 0) {
    message.warning(
      t("office.pending.approveStale", "已批准，但落点内容已漂移"),
    );
    return;
  }
  message.success(t("office.pending.approveOk", "已批准并投影"));
}

/**
 * What the review flow allows, in one place.
 *
 * The backend has the state machine (src/octop/infra/agents/office/rules.py):
 * only a **draft** can be submitted, only a **pending** rule can be approved
 * or rejected. The office page used to show "提交待审" on a rejected rule —
 * the button was there and the call always failed with a 400. The buttons
 * are now derived from the same contract, so a button that is visible can
 * actually work.
 */
export function canSubmit(status: OfficeRuleStatus): boolean {
  return status === "draft";
}

export function canApprove(status: OfficeRuleStatus): boolean {
  return status === "pending" || status === "approved";
}

export function canReject(status: OfficeRuleStatus): boolean {
  return status === "pending";
}

/**
 * The wording of the approve button follows the state.
 *
 * A rule that is already approved can be projected again — the backend
 * accepts it. But calling that "批准" a second time is a lie: nobody
 * approves an approved rule, they push it to the files again. The button
 * says what it really does.
 */
export function approveLabel(status: OfficeRuleStatus, t: Translate): string {
  return status === "approved"
    ? t("office.pending.reapprove", "重新投影")
    : t("office.pending.approve", "批准");
}

/** Approve a rule and say what the projection did. */
export async function approveRule(
  rule: OfficeRuleSpec,
  t: Translate,
): Promise<void> {
  const result = await officeRulesApi.approve(rule.rule_id);
  reportApproval(result, t);
}

/** Reject a rule and keep the reason on it. */
export async function rejectRule(
  rule: OfficeRuleSpec,
  reason: string,
  t: Translate,
): Promise<void> {
  await officeRulesApi.reject(rule.rule_id, reason);
  message.success(t("office.pending.rejectOk", "已驳回"));
}

/**
 * Can this rule be pushed to every bot?
 *
 * The backend only accepts a **pending** or an **approved** rule for the
 * approve call (src/octop/infra/agents/office/rules.py), and a rule that is
 * already **projected** or **rejected** may not be approved again. A draft
 * can be synced: it is submitted first.
 *
 * The states come from this owner, so the pages do not decide them.
 */
export function canSyncToAll(status: OfficeRuleStatus): boolean {
  return status === "draft" || status === "pending" || status === "approved";
}

/**
 * Push a rule to every bot — the one action behind the 「同步到所有 bot」
 * button.
 *
 * The report says what the projection really did: the number of bots that
 * got the text and the number of targets that took it. A target that failed
 * or was edited by hand is **not** counted as a success.
 */
export async function syncRuleToAllBots(
  rule: OfficeRuleSpec,
  t: Translate,
): Promise<void> {
  if (!canSyncToAll(rule.status)) {
    message.warning(
      rule.scope === "office"
        ? t(
            "office.rule.syncNotAllowed",
            "该状态的规则不能同步到所有 bot",
          )
        : t(
            "office.rule.syncNotAllowedLanding",
            "该状态的规则不能同步到所有落点",
          ),
    );
    return;
  }
  // a draft has to go through the review queue before it may be projected
  if (rule.status === "draft") {
    await officeRulesApi.submit(rule.rule_id);
  }
  const result = await officeRulesApi.approve(rule.rule_id);
  reportSync(result, rule.scope, t);
}

/**
 * What the sync did — the counts the reader asked for.
 *
 * The bots are the workspace landings (target_kind "agent_workspace"); the
 * globals are the runner wide files. A failed or conflicted target is
 * reported as what it is: not a bot that got the rule.
 *
 * The scope decides what the words may claim. Only the office level writes
 * into bot workspaces, so a rule of another scope has no bot landing to
 * count — saying "0 个 bot" there would be a number about nothing.
 */
function reportSync(
  result: OfficeApproveResult,
  scope: OfficeRuleScope,
  t: Translate,
): void {
  const applied = result.projections.filter((p) => p.state === "applied");
  const bots = applied.filter((p) => p.target_kind === "agent_workspace").length;
  const total = result.projections.length;
  const counts = { n: bots, ok: applied.length, total };

  // a layer that is never projected has no landing to report at all
  if (scope === "project" || scope === "agent") {
    message.success(
      t("office.rule.syncNotProjected", "该层级不投影，规则就地生效"),
    );
    return;
  }
  // no bot landing at all — the count would be a number about nothing
  if (!result.projections.some((p) => p.target_kind === "agent_workspace")) {
    const text = t(
      "office.rule.syncScopeNoBot",
      "该规则没有 bot 落点，目标：{{total}} 个落点，{{ok}} 个生效",
      counts,
    );
    if (applied.length < total) message.warning(text);
    else message.success(text);
    return;
  }
  if (applied.length < total) {
    message.warning(
      t(
        "office.rule.syncPartial",
        "同步到 {{n}} 个 bot，但只有 {{ok}}/{{total}} 个落点生效",
        counts,
      ),
    );
    return;
  }
  message.success(
    t(
      "office.rule.syncResult",
      "同步到 {{n}} 个 bot，{{ok}}/{{total}} 个落点生效",
      counts,
    ),
  );
}
