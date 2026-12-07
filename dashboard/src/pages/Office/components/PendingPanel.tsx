/**
 * PendingPanel — the office review queue.
 *
 * Data source: `GET /api/office/rules/pending` (contract §5).
 * Approve → `POST /api/office/rules/{id}/approve` (returns the rule plus
 * what the projection did on every target), reject → `POST
 * /api/office/rules/{id}/reject` with a review note.
 *
 * A projection that failed or conflicted does **not** block the approval —
 * the panel has to say so explicitly instead of showing a green tick.
 *
 * The queue reuses the office owners: one {@link StatusChip} per row (icon +
 * text + token colour), the shared {@link EmptyState} / {@link ListSkeleton}
 * and the shared Markdown renderer for the rule text.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Button, Drawer, Input, Modal } from "antd";
import { message } from "@/utils/antdMessage";
import GitDiffView from "../../../components/GitDiffView";
import Markdown from "../../../components/Markdown";
import { EmptyState } from "../../../components/EmptyState";
import { ListSkeleton } from "../../../components/Skeleton";
import { officeRulesApi } from "../../../api/modules/officeRules";
import type {
  OfficeApproveResult,
  OfficeRuleDetail,
  OfficeRuleSpec,
} from "../../../api/types/officeRules";
import type { OctopAgent } from "../../../context/AgentContext";
import { buildUnifiedDiff } from "../../../utils/officeDiff";
import {
  loadEffectiveBaseline,
  type EffectiveBaseline,
} from "./effectiveBaseline";
import { scopeLabel } from "./labels";
import ProjectionTable from "./ProjectionTable";
import ScopeChip from "./ScopeChip";
import StatusChip from "./StatusChip";
import styles from "../index.module.less";

interface PendingPanelProps {
  agents: OctopAgent[];
  /** Called after a rule left the queue — the office page refreshes its lists. */
  onReviewed?: () => void;
}

export default function PendingPanel({
  agents,
  onReviewed,
}: PendingPanelProps) {
  const { t } = useTranslation();
  const [rules, setRules] = useState<OfficeRuleSpec[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [selected, setSelected] = useState<OfficeRuleSpec | null>(null);
  const [detail, setDetail] = useState<OfficeRuleDetail | null>(null);
  const [baseline, setBaseline] = useState<EffectiveBaseline | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [rejectTarget, setRejectTarget] = useState<OfficeRuleSpec | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [rejecting, setRejecting] = useState(false);

  /**
   * The i18n hook returns a fresh `t` on every render — keeping it in the
   * dependency list of the loader would re-fire the request in a loop.
   */
  const tRef = useRef(t);
  tRef.current = t;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRules(await officeRulesApi.pending());
    } catch (e) {
      message.error(
        (e as Error).message ??
          tRef.current("office.pending.loadFailed", "加载待审队列失败"),
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openDetail = useCallback(
    async (rule: OfficeRuleSpec) => {
      setSelected(rule);
      setDetail(null);
      setBaseline(null);
      setDetailLoading(true);
      try {
        const loaded = await officeRulesApi.get(rule.rule_id);
        setDetail(loaded);
        const found = await loadEffectiveBaseline(
          loaded,
          loaded.projections,
          agents,
        );
        setBaseline(found);
      } catch (e) {
        message.error(
          (e as Error).message ??
            tRef.current("office.pending.loadFailed", "加载待审队列失败"),
        );
      } finally {
        setDetailLoading(false);
      }
    },
    [agents],
  );

  const approve = useCallback(
    async (rule: OfficeRuleSpec) => {
      setBusyId(rule.rule_id);
      try {
        const result: OfficeApproveResult = await officeRulesApi.approve(
          rule.rule_id,
        );
        reportApproval(result, tRef.current);
        setSelected(null);
        await load();
        onReviewed?.();
      } catch (e) {
        message.error(
          (e as Error).message ??
            tRef.current("office.pending.approveFailed", "批准失败"),
        );
      } finally {
        setBusyId(null);
      }
    },
    [load, onReviewed],
  );

  const reject = useCallback(async () => {
    if (!rejectTarget) return;
    setRejecting(true);
    try {
      await officeRulesApi.reject(rejectTarget.rule_id, rejectReason.trim());
      message.success(tRef.current("office.pending.rejectOk", "已驳回"));
      setRejectTarget(null);
      setRejectReason("");
      setSelected(null);
      await load();
      onReviewed?.();
    } catch (e) {
      message.error(
        (e as Error).message ??
          tRef.current("office.pending.rejectFailed", "驳回失败"),
      );
    } finally {
      setRejecting(false);
    }
  }, [load, onReviewed, rejectReason, rejectTarget]);

  const diff = useCallback(() => {
    if (!selected || !baseline) return "";
    return buildUnifiedDiff(baseline.text, selected.content, {
      oldLabel: `a/${baseline.sourcePath}`,
      newLabel: `b/${selected.rule_id}`,
    });
  }, [baseline, selected]);

  return (
    <div className={styles.pendingPanel}>
      {loading && rules.length === 0 ? (
        <ListSkeleton rows={4} />
      ) : rules.length === 0 ? (
        <EmptyState
          variant="mascot"
          description={t("office.pending.empty", "没有待审的规范")}
        />
      ) : (
        <ul className={styles.pendingList}>
          {rules.map((rule) => (
            <li key={rule.rule_id} className={styles.pendingRow}>
              <button
                type="button"
                className={styles.pendingMain}
                onClick={() => void openDetail(rule)}
              >
                <span className={styles.pendingTitle}>
                  {rule.title || t("office.rule.untitled", "未命名规范")}
                </span>
                <span className={styles.pendingMeta}>
                  <StatusChip kind="rule" state={rule.status} t={t} />
                  <ScopeChip label={scopeLabel(rule.scope, t)} />
                  <span>
                    {t("office.rule.version", "版本")} {rule.version}
                  </span>
                  {rule.author_id ? (
                    <span>
                      {t("office.rule.author", "提交人")} {rule.author_id}
                    </span>
                  ) : null}
                </span>
              </button>
              <div className={styles.pendingActions}>
                <Button
                  type="primary"
                  size="small"
                  loading={busyId === rule.rule_id}
                  onClick={() => void approve(rule)}
                >
                  {t("office.pending.approve", "批准")}
                </Button>
                <Button
                  type="text"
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
              </div>
            </li>
          ))}
        </ul>
      )}

      <Drawer
        title={t("office.pending.detailTitle", "待审规范详情")}
        open={!!selected}
        onClose={() => setSelected(null)}
        width={720}
      >
        {selected ? (
          <div className={styles.pendingDetail}>
            <h3 className={styles.pendingDetailTitle}>
              {selected.title || t("office.rule.untitled", "未命名规范")}
            </h3>
            <div className={styles.pendingMeta}>
              <ScopeChip label={scopeLabel(selected.scope, t)} />
              <span>
                {t("office.rule.version", "版本")} {selected.version}
              </span>
              <span>
                {t("office.rule.sourceLayer", "来源层")}{" "}
                {scopeLabel(selected.scope, t)}
              </span>
              {selected.scope_key ? (
                <span>
                  {t("office.rule.scopeKey", "作用域定位")} {selected.scope_key}
                </span>
              ) : null}
            </div>

            {detailLoading ? <ListSkeleton rows={3} /> : null}

            {detail && detail.projections.length > 0 ? (
              <ProjectionTable projections={detail.projections} t={t} />
            ) : null}

            <h4 className={styles.pendingSectionTitle}>
              {t("office.pending.diffTitle", "与当前生效版本的差异")}
            </h4>
            {baseline ? (
              <>
                <p className={styles.pendingBaselineSource}>
                  {t("office.pending.baselineSource", "基线来源")}：
                  {baseline.sourcePath}
                </p>
                <div className={styles.pendingDiff}>
                  <GitDiffView diff={diff()} />
                </div>
              </>
            ) : (
              <Alert
                type="info"
                showIcon
                message={t(
                  "office.pending.diffUnavailable",
                  "后端未提供历史版本，当前只能看到待审全文",
                )}
              />
            )}

            <h4 className={styles.pendingSectionTitle}>
              {t("office.pending.contentTitle", "规范全文")}
            </h4>
            <div className={styles.pendingContent}>
              <Markdown content={selected.content} />
            </div>

            <div className={styles.pendingDetailActions}>
              <Button
                type="primary"
                loading={busyId === selected.rule_id}
                onClick={() => void approve(selected)}
              >
                {t("office.pending.approve", "批准")}
              </Button>
              <Button
                danger
                onClick={() => {
                  setRejectTarget(selected);
                  setRejectReason("");
                }}
              >
                {t("office.pending.reject", "驳回")}
              </Button>
            </div>
          </div>
        ) : null}
      </Drawer>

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
        onOk={() => void reject()}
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

/**
 * Report what the approval did — the projection may have failed or hit a
 * conflict even though the rule itself was approved.
 */
function reportApproval(
  result: OfficeApproveResult,
  t: (key: string, fallback: string) => string,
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
