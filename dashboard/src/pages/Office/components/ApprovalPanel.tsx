/**
 * ApprovalPanel — the approval of the selected node.
 *
 * The approval used to sit in the content panel of the node: the reader saw
 * "批准 / 驳回" buttons before he knew what he was approving. The approval
 * is now a tab of its own, and the tab is scoped to the node the reader
 * selected — a rule shows its own review, a folder shows the review of the
 * rules inside it.
 *
 * The rules in scope arrive as data (the pages already hold them), so the
 * panel does not fetch a queue of its own and does not show rules that have
 * nothing to do with the selection.
 *
 * The approve / reject calls and the words after them come from
 * `approval.ts` — the same owner the top level queue uses.
 */
import type { ReactNode } from "react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Input, Modal } from "antd";
import { message } from "@/utils/antdMessage";
import { EmptyState } from "../../../components/EmptyState";
import { ListSkeleton } from "../../../components/Skeleton";
import type { OfficeRuleSpec } from "../../../api/types/officeRules";
import {
  approveLabel,
  approveRule,
  canApprove,
  canReject,
  rejectRule,
} from "./approval";
import ScopeChip from "./ScopeChip";
import StatusChip from "./StatusChip";
import { scopeLabel } from "./labels";
import styles from "../index.module.less";

interface ApprovalPanelProps {
  /** The rules in scope — the ones under the selected node. */
  rules: OfficeRuleSpec[];
  /** Called after a rule left the review flow. */
  onReviewed?: () => void;
  /** Shown while the scope is still empty. */
  loading?: boolean;
  /** An extra affordance of the page — e.g. the way to the full queue. */
  extra?: ReactNode;
}

export default function ApprovalPanel({
  rules,
  onReviewed,
  loading,
  extra,
}: ApprovalPanelProps) {
  const { t } = useTranslation();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<OfficeRuleSpec | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [rejecting, setRejecting] = useState(false);

  const approve = async (rule: OfficeRuleSpec) => {
    setBusyId(rule.rule_id);
    try {
      await approveRule(rule, t);
      onReviewed?.();
    } catch (e) {
      message.error(
        (e as Error).message ?? t("office.pending.approveFailed", "批准失败"),
      );
    } finally {
      setBusyId(null);
    }
  };

  const confirmReject = async () => {
    if (!rejectTarget) return;
    setRejecting(true);
    try {
      await rejectRule(rejectTarget, rejectReason.trim(), t);
      setRejectTarget(null);
      setRejectReason("");
      onReviewed?.();
    } catch (e) {
      message.error(
        (e as Error).message ?? t("office.pending.rejectFailed", "驳回失败"),
      );
    } finally {
      setRejecting(false);
    }
  };

  if (loading && rules.length === 0) return <ListSkeleton rows={3} />;

  return (
    <div className={styles.approvalPanel}>
      {rules.length === 0 ? (
        <EmptyState
          variant="mascot"
          description={t("office.panel.approvalEmpty", "这个节点没有待审内容")}
        />
      ) : (
        <ul className={styles.approvalList}>
          {rules.map((rule) => (
            <li key={rule.rule_id} className={styles.approvalRow}>
              <div className={styles.approvalHead}>
                <span className={styles.approvalTitle}>
                  {rule.title || t("office.rule.untitled", "未命名规范")}
                </span>
                <StatusChip kind="rule" state={rule.status} t={t} />
                <ScopeChip label={scopeLabel(rule.scope, t)} />
              </div>
              <div className={styles.approvalMeta}>
                <span>
                  {t("office.rule.version", "版本")} {rule.version}
                </span>
                {rule.author_id ? (
                  <span>
                    {t("office.rule.author", "提交人")} {rule.author_id}
                  </span>
                ) : null}
                {rule.reviewer_id ? (
                  <span>
                    {t("office.rule.reviewer", "审核人")} {rule.reviewer_id}
                  </span>
                ) : null}
              </div>
              {rule.review_note ? (
                <p className={styles.approvalNote}>{rule.review_note}</p>
              ) : null}
              {canApprove(rule.status) || canReject(rule.status) ? (
                <div className={styles.approvalActions}>
                  {canApprove(rule.status) ? (
                    <Button
                      type="primary"
                      size="small"
                      loading={busyId === rule.rule_id}
                      onClick={() => void approve(rule)}
                    >
                      {approveLabel(rule.status, t)}
                    </Button>
                  ) : null}
                  {canReject(rule.status) ? (
                    <Button
                      size="small"
                      danger
                      disabled={busyId === rule.rule_id}
                      onClick={() => {
                        setRejectTarget(rule);
                        setRejectReason("");
                      }}
                    >
                      {t("office.pending.reject", "驳回")}
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {extra}

      <Modal
        title={t("office.pending.rejectTitle", "驳回这条规范")}
        open={!!rejectTarget}
        confirmLoading={rejecting}
        okText={t("office.pending.confirmReject", "确认驳回")}
        cancelText={t("common.cancel", "取消")}
        okButtonProps={{ danger: true }}
        onCancel={() => {
          if (rejecting) return;
          setRejectTarget(null);
          setRejectReason("");
        }}
        onOk={() => void confirmReject()}
      >
        <p>
          {t(
            "office.pending.rejectHint",
            "驳回后规范回到草稿状态，请写明原因。",
          )}
        </p>
        <Input.TextArea
          rows={3}
          value={rejectReason}
          onChange={(e) => setRejectReason(e.target.value)}
          placeholder={t("office.pending.rejectReason", "驳回原因")}
        />
      </Modal>
    </div>
  );
}
