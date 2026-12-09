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
  OfficeRuleSpec,
  OfficeRuleStatus,
} from "../../../api/types/officeRules";

type Translate = (key: string, fallback: string) => string;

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
