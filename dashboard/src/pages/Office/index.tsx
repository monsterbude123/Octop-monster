/**
 * Office page — the office layer of the office hierarchy (容器 | 宿主机).
 *
 * The page shows what the whole instance agrees on: the global rules, the
 * global skills, the shared assets and the bot roster (including where each
 * bot works). The 「待审」 tab carries the review queue of the contract (§7).
 *
 * The shape is a **file tree** (contract §7 / design truth: the rules live in
 * files, so the interface shows them as files): the left pane is the tree
 * drawn on a canvas, the right pane is the content of the selected node —
 * content / projection ledger, without leaving the page.
 *
 * API (all via request() which already prefixes /api):
 *   GET  /health                     → instance identity
 *   GET  /office/rules               → rules (filterable by scope / status)
 *   GET  /office/rules/projections   → projection ledger (conflict / drift)
 *   GET  /office/rules/pending       → review queue (待审 tab)
 *   GET  /skill-packages             → global skill packages
 *   GET  /agents                     → bot roster (via AgentContext)
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Alert, Button, Input, Modal, Select } from "antd";
import { message } from "@/utils/antdMessage";
import PageShell from "../../layouts/PageShell";
import TabBar from "../../components/TabLabel/TabBar";
import { EmptyState } from "../../components/EmptyState";
import { ListSkeleton } from "../../components/Skeleton";
import { officeRulesApi } from "../../api/modules/officeRules";
import { rootApi, type OctopHealth } from "../../api/modules/root";
import { skillPackagesApi } from "../../api/modules/skillPackages";
import type {
  OfficeRuleProjection,
  OfficeRuleScope,
  OfficeRuleSpec,
} from "../../api/types/officeRules";
import type { SkillPackage } from "../../api/types/skillPackage";
import { useAgent } from "../../context/AgentContext";
import PendingPanel from "./components/PendingPanel";
import RuleCard from "./components/RuleCard";
import RuleTree from "./components/RuleTree";
import StatusChip from "./components/StatusChip";
import FactGrid from "./components/FactGrid";
import PanelShell, { PanelList } from "./components/PanelShell";
import { agentRootDir } from "./components/effectiveBaseline";
import {
  buildOfficeTree,
  countMatches,
  findNode,
  groupProjections,
  nodePath,
} from "./components/officeTree";
import { scopeLabel } from "./components/labels";
import styles from "./index.module.less";

type OfficeTab = "overview" | "pending";
type PanelTab = "content" | "ledger";

const SCOPE_OPTIONS: { value: OfficeRuleScope; label: string }[] = [
  { value: "office", label: "办公区级" },
  { value: "workspace", label: "工作区级" },
  { value: "project", label: "项目级" },
  { value: "agent", label: "bot 级" },
];

export default function OfficePage() {
  const { t, i18n } = useTranslation();
  const { agents } = useAgent();
  const [tab, setTab] = useState<OfficeTab>("overview");
  const [health, setHealth] = useState<OctopHealth | null>(null);
  const [rules, setRules] = useState<OfficeRuleSpec[]>([]);
  const [projections, setProjections] = useState<OfficeRuleProjection[]>([]);
  const [packages, setPackages] = useState<SkillPackage[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string>("office");
  const [query, setQuery] = useState("");
  const [panelTab, setPanelTab] = useState<PanelTab>("content");
  const [busy, setBusy] = useState(false);

  const [editing, setEditing] = useState<OfficeRuleSpec | null>(null);
  const [editText, setEditText] = useState("");
  const [creating, setCreating] = useState(false);
  const [createScope, setCreateScope] = useState<OfficeRuleScope>("office");
  const [createScopeKey, setCreateScopeKey] = useState("");
  const [createTitle, setCreateTitle] = useState("");
  const [createContent, setCreateContent] = useState("");
  const [rejectTarget, setRejectTarget] = useState<OfficeRuleSpec | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  const tRef = useRef(t);
  tRef.current = t;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [healthResult, rulesResult, projectionsResult, packagesResult] =
        await Promise.all([
          rootApi.getHealth().catch((err) => {
            setLoadError(String(err));
            return null;
          }),
          officeRulesApi.list().catch((err) => {
            setLoadError(String(err));
            return [] as OfficeRuleSpec[];
          }),
          officeRulesApi.projections().catch((err) => {
            setLoadError(String(err));
            return [] as OfficeRuleProjection[];
          }),
          skillPackagesApi.list().catch((err) => {
            setLoadError(String(err));
            return [] as SkillPackage[];
          }),
        ]);
      setHealth(healthResult);
      setRules(rulesResult);
      setProjections(projectionsResult);
      setPackages(packagesResult);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const tree = useMemo(
    () =>
      buildOfficeTree({
        t: tRef.current,
        health,
        rules,
        projections,
        packages,
        agents,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [health, rules, projections, packages, agents, i18n.language],
  );

  const selectedNode = useMemo(
    () => findNode(tree, selectedId),
    [tree, selectedId],
  );
  const trail = useMemo(() => nodePath(tree, selectedId), [tree, selectedId]);
  const projectionsByRule = useMemo(
    () => groupProjections(projections),
    [projections],
  );

  const selectedRule = useMemo(() => {
    if (!selectedNode || !selectedNode.id.startsWith("rule:")) return null;
    const ruleId = selectedNode.id.slice("rule:".length);
    return rules.find((rule) => rule.rule_id === ruleId) ?? null;
  }, [rules, selectedNode]);

  const run = useCallback(async (task: () => Promise<void>) => {
    setBusy(true);
    try {
      await task();
    } catch (e) {
      message.error(
        (e as Error).message ??
          tRef.current("office.action.failed", "操作失败"),
      );
    } finally {
      setBusy(false);
    }
  }, []);

  const submitRule = useCallback(
    (rule: OfficeRuleSpec) =>
      run(async () => {
        await officeRulesApi.submit(rule.rule_id);
        message.success(tRef.current("office.rule.submitOk", "已提交待审"));
        await load();
      }),
    [load, run],
  );

  const approveRule = useCallback(
    (rule: OfficeRuleSpec) =>
      run(async () => {
        const result = await officeRulesApi.approve(rule.rule_id);
        const failed = result.projections.filter((p) => p.state === "failed");
        const conflict = result.projections.filter(
          (p) => p.state === "conflict",
        );
        if (conflict.length > 0) {
          message.warning(
            tRef.current(
              "office.pending.approveConflict",
              "已批准，但落点被改过，需人工处理",
            ),
          );
        } else if (failed.length > 0) {
          message.warning(
            tRef.current(
              "office.pending.approveFailedProjection",
              "已批准，但投影失败",
            ),
          );
        } else {
          message.success(
            tRef.current("office.pending.approveOk", "已批准并投影"),
          );
        }
        await load();
      }),
    [load, run],
  );

  const rejectRule = useCallback(
    () =>
      run(async () => {
        if (!rejectTarget) return;
        await officeRulesApi.reject(rejectTarget.rule_id, rejectReason.trim());
        message.success(tRef.current("office.pending.rejectOk", "已驳回"));
        setRejectTarget(null);
        setRejectReason("");
        await load();
      }),
    [load, rejectReason, rejectTarget, run],
  );

  const reconcileRule = useCallback(
    (rule: OfficeRuleSpec) =>
      run(async () => {
        await officeRulesApi.reconcile(rule.rule_id);
        message.success(tRef.current("office.rule.reconcileOk", "已对账落点"));
        await load();
      }),
    [load, run],
  );

  const saveEdit = useCallback(
    () =>
      run(async () => {
        if (!editing) return;
        await officeRulesApi.update(editing.rule_id, {
          title: editing.title,
          content: editText,
        });
        message.success(tRef.current("office.rule.savedDraft", "已保存为草稿"));
        setEditing(null);
        await load();
      }),
    [editText, editing, load, run],
  );

  const createRule = useCallback(
    () =>
      run(async () => {
        await officeRulesApi.create({
          scope: createScope,
          scope_key: createScopeKey.trim(),
          title: createTitle.trim(),
          content: createContent,
        });
        message.success(tRef.current("office.rule.created", "已创建草稿"));
        setCreating(false);
        setCreateTitle("");
        setCreateContent("");
        setCreateScopeKey("");
        await load();
      }),
    [createContent, createScope, createScopeKey, createTitle, load, run],
  );

  const ruleActions = selectedRule ? (
    <div className={styles.panelActions}>
      <Button
        size="small"
        onClick={() => {
          setEditing(selectedRule);
          setEditText(selectedRule.content);
        }}
      >
        {t("office.rule.edit", "编辑内容")}
      </Button>
      {selectedRule.status === "draft" || selectedRule.status === "rejected" ? (
        <Button
          size="small"
          type="primary"
          loading={busy}
          onClick={() => void submitRule(selectedRule)}
        >
          {t("office.rule.submit", "提交待审")}
        </Button>
      ) : null}
      {selectedRule.status === "pending" ? (
        <>
          <Button
            size="small"
            type="primary"
            loading={busy}
            onClick={() => void approveRule(selectedRule)}
          >
            {t("office.pending.approve", "批准")}
          </Button>
          <Button
            size="small"
            danger
            onClick={() => {
              setRejectTarget(selectedRule);
              setRejectReason("");
            }}
          >
            {t("office.rule.reject", "驳回（不删除）")}
          </Button>
        </>
      ) : null}
      <Button
        size="small"
        loading={busy}
        onClick={() => void reconcileRule(selectedRule)}
      >
        {t("office.rule.reconcile", "对账落点")}
      </Button>
    </div>
  ) : null;

  const panelBody = (() => {
    if (loading && rules.length === 0) {
      return <ListSkeleton rows={5} />;
    }
    if (panelTab === "ledger") {
      const rows = projections.filter((p) => p.state !== "applied");
      if (rows.length === 0) {
        return (
          <EmptyState
            variant="mascot"
            description={t("office.panel.ledgerEmpty", "全部落点已投影生效")}
          />
        );
      }
      return (
        <div className={styles.panelSection}>
          <h3 className={styles.panelSectionTitle}>
            {t("office.panel.ledgerTitle", "投影台账 · 异常")}
          </h3>
          <ul className={styles.ledgerList}>
            {rows.map((row) => {
              const rule = rules.find((item) => item.rule_id === row.rule_id);
              return (
                <li
                  key={`${row.target_kind}:${row.target_id}`}
                  className={styles.ledgerRow}
                >
                  <div className={styles.ledgerHead}>
                    <span className={styles.ledgerTitle}>
                      {rule?.title ?? row.rule_id}
                    </span>
                    <StatusChip kind="projection" state={row.state} t={t} />
                  </div>
                  <p className={styles.ledgerTarget}>{row.target_path}</p>
                  {row.detail ? (
                    <p className={styles.ledgerDetail}>{row.detail}</p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      );
    }

    if (!selectedNode) {
      return (
        <EmptyState
          variant="mascot"
          description={t("office.panel.selectNode", "在左侧树里选一个节点")}
        />
      );
    }

    const id = selectedNode.id;

    // A folder lists its content. Clicking one used to fall through to the
    // page's default panel, which told the reader nothing.
    if (id.startsWith("group:")) {
      return (
        <PanelShell title={selectedNode.name}>
          <PanelList
            items={(selectedNode.children ?? []).map((child) => ({
              id: child.id,
              name: child.name,
              meta: child.meta,
            }))}
            onSelect={setSelectedId}
          />
        </PanelShell>
      );
    }

    if (id === "office") {
      return (
        <div className={styles.panelSection}>
          <h3 className={styles.panelSectionTitle}>
            {t("office.identity.title", "实例身份")}
          </h3>
          <FactGrid
            items={[
              {
                label: t("office.identity.status", "状态"),
                value: health?.ok
                  ? t("office.identity.ok", "运行中")
                  : t("office.identity.unknown", "未知"),
              },
              {
                label: t("office.identity.db", "数据库"),
                value: health?.db
                  ? t("office.identity.connected", "已连接")
                  : t("office.identity.unknown", "未知"),
              },
              {
                label: t("office.identity.users", "用户数"),
                value: health?.users_loaded ?? "-",
              },
              {
                label: t("office.identity.agents", "bot 数"),
                value: health?.agents_running ?? "-",
              },
              {
                label: t("office.identity.channels", "通道"),
                value: health?.channels?.length ?? 0,
              },
              {
                label: t("office.rules.title", "全局规则"),
                value: rules.length,
              },
            ]}
          />
          <h3 className={styles.panelSectionTitle}>
            {t("office.panel.directories", "目录内容")}
          </h3>
          <ul className={styles.panelList}>
            {(selectedNode.children ?? []).map((child) => (
              <li key={child.id}>
                <button
                  type="button"
                  className={styles.panelLink}
                  onClick={() => setSelectedId(child.id)}
                >
                  {child.name}
                  <span className={styles.panelLinkMeta}>{child.meta}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      );
    }

    if (id.startsWith("scope:")) {
      const scope = id.slice("scope:".length) as OfficeRuleScope;
      const own = rules.filter((rule) => rule.scope === scope);
      if (own.length === 0) {
        return (
          <EmptyState
            variant="mascot"
            description={t("office.rules.empty", "还没有规则")}
          />
        );
      }
      return (
        <div className={styles.panelSection}>
          <h3 className={styles.panelSectionTitle}>
            {scopeLabel(scope, t)} · {own.length}
          </h3>
          <div className={styles.ruleList}>
            {own.map((rule) => (
              <RuleCard
                key={rule.rule_id}
                rule={rule}
                projections={projectionsByRule.get(rule.rule_id) ?? []}
              />
            ))}
          </div>
        </div>
      );
    }

    if (selectedRule) {
      return (
        <div className={styles.panelSection}>
          <RuleCard
            rule={selectedRule}
            projections={projectionsByRule.get(selectedRule.rule_id) ?? []}
          />
        </div>
      );
    }

    if (id.startsWith("ws:")) {
      const path = id.slice("ws:".length);
      const members = agents.filter((agent) => agentRootDir(agent) === path);
      return (
        <div className={styles.panelSection}>
          <h3 className={styles.panelSectionTitle}>{path}</h3>
          <FactGrid
            items={[
              {
                label: t("office.tree.bots", "bot"),
                value: members.length,
              },
              {
                label: t("office.workspace.rules", "工作区规则"),
                value: rules.filter(
                  (rule) =>
                    rule.scope === "workspace" &&
                    rule.scope_key.replace(/\\/g, "/") ===
                      path.replace(/\\/g, "/"),
                ).length,
              },
            ]}
          />
          <ul className={styles.panelList}>
            {members.map((agent) => (
              <li key={agent.agent_id}>
                <Link
                  className={styles.panelLink}
                  to={`/office/agents/${encodeURIComponent(agent.agent_id)}`}
                >
                  {agent.name}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      );
    }

    if (id.startsWith("pkg:")) {
      const pkgId = id.slice("pkg:".length);
      const pkg = packages.find((item) => item.id === pkgId);
      if (!pkg) {
        return (
          <EmptyState
            variant="mascot"
            description={t("office.skills.empty", "还没有全局 skill 包")}
          />
        );
      }
      const mounted = agents.filter((agent) =>
        (agent.skill_package_ids ?? []).includes(pkg.id),
      ).length;
      return (
        <div className={styles.panelSection}>
          <h3 className={styles.panelSectionTitle}>{pkg.name}</h3>
          <FactGrid
            items={[
              {
                label: t("office.skills.count", "skill 数"),
                value: pkg.skill_count,
              },
              {
                label: t("office.skills.mountStatus", "挂载状态"),
                value:
                  mounted > 0
                    ? t("office.skills.mounted", "已挂载 {{n}} 个 bot", {
                        n: mounted,
                      })
                    : t("office.skills.unmounted", "未挂载"),
              },
              {
                label: t("office.assets.shared", "共享"),
                value: pkg.shared
                  ? t("office.assets.yes", "是")
                  : t("office.assets.no", "否"),
              },
            ]}
          />
        </div>
      );
    }

    if (id.startsWith("bot:")) {
      const agentId = id.slice("bot:".length);
      const agent = agents.find((item) => item.agent_id === agentId);
      if (!agent) {
        return (
          <EmptyState
            variant="mascot"
            description={t("office.roster.empty", "还没有 bot")}
          />
        );
      }
      return (
        <div className={styles.panelSection}>
          <h3 className={styles.panelSectionTitle}>{agent.name}</h3>
          <FactGrid
            items={[
              {
                label: t("office.roster.workspace", "办公工作区"),
                value:
                  agentRootDir(agent) ??
                  t("office.roster.workspaceUnknown", "未绑定工作区"),
              },
              {
                label: t("office.agent.own", "bot 级"),
                value: rules.filter(
                  (rule) =>
                    rule.scope === "agent" && rule.scope_key === agentId,
                ).length,
              },
            ]}
          />
          <Link
            className={styles.panelLink}
            to={`/office/agents/${encodeURIComponent(agentId)}`}
          >
            {t("office.roster.open", "进入")}
          </Link>
        </div>
      );
    }

    // a group node — list its children
    return (
      <div className={styles.panelSection}>
        <h3 className={styles.panelSectionTitle}>{selectedNode.name}</h3>
        <ul className={styles.panelList}>
          {(selectedNode.children ?? []).map((child) => (
            <li key={child.id}>
              <button
                type="button"
                className={styles.panelLink}
                onClick={() => setSelectedId(child.id)}
              >
                {child.name}
                <span className={styles.panelLinkMeta}>{child.meta}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    );
  })();

  const counts = {
    all: rules.length,
    pending: rules.filter((rule) => rule.status === "pending").length,
    abnormal: projections.filter((p) => p.state !== "applied").length,
  };

  const { matched, total } = useMemo(
    () => countMatches(tree, query),
    [tree, query],
  );

  return (
    <PageShell.Tabbed
      title={t("office.title", "办公区")}
      subtitle={t(
        "office.subtitle",
        "容器 / 宿主机层：全局规则、全局 skills、共享资产与 bot 名册",
      )}
      tabBar={
        <TabBar
          plain
          activeKey={tab}
          onChange={(key) => setTab(key as OfficeTab)}
          tabs={[
            { key: "overview", labelKey: "office.tabs.overview" },
            { key: "pending", labelKey: "office.tabs.pending" },
          ]}
        />
      }
    >
      {tab === "overview" ? (
        <div className={styles.workbench}>
          <section className={styles.treePane}>
            <div className={styles.treeHead}>
              <h2 className={styles.treeTitle}>
                {t("office.tree.title", "规则树")}
              </h2>
              <Input
                size="small"
                allowClear
                value={query}
                placeholder={t("office.tree.search", "搜索文件 / 规则")}
                aria-label={t("office.tree.search", "搜索文件 / 规则")}
                onChange={(event) => setQuery(event.target.value)}
              />
              {query ? (
                <span className={styles.treeMatchCount}>
                  {t("office.tree.matches", "匹配 {{n}} / {{total}}", {
                    n: matched,
                    total,
                  })}
                </span>
              ) : null}
            </div>
            <div className={styles.treeBody}>
              <RuleTree
                nodes={tree}
                selectedId={selectedId}
                onSelect={(id) => {
                  setSelectedId(id);
                  setPanelTab("content");
                }}
                query={query}
                ariaLabel={t("office.tree.title", "规则树")}
              />
            </div>
            <div className={styles.treeFoot}>
              {t(
                "office.tree.counts",
                "规则 {{n}} 条 · 待审 {{p}} · 异常落点 {{a}}",
                {
                  n: counts.all,
                  p: counts.pending,
                  a: counts.abnormal,
                },
              )}
            </div>
          </section>

          <section className={styles.panelPane}>
            <div className={styles.panelHead}>
              <div className={styles.panelTabs}>
                <button
                  type="button"
                  className={
                    panelTab === "content"
                      ? `${styles.panelTab} ${styles.panelTabOn}`
                      : styles.panelTab
                  }
                  aria-pressed={panelTab === "content"}
                  onClick={() => setPanelTab("content")}
                >
                  {t("office.panel.content", "内容")}
                </button>
                <button
                  type="button"
                  className={
                    panelTab === "ledger"
                      ? `${styles.panelTab} ${styles.panelTabOn}`
                      : styles.panelTab
                  }
                  aria-pressed={panelTab === "ledger"}
                  onClick={() => setPanelTab("ledger")}
                >
                  {t("office.panel.ledger", "投影台账")}
                </button>
              </div>
              <Button size="small" onClick={() => setCreating(true)}>
                {t("office.rule.create", "新建规范")}
              </Button>
            </div>
            <div className={styles.panelCrumb}>
              {trail.map((node, index) => (
                <span key={node.id}>
                  {index > 0 ? (
                    <span className={styles.panelCrumbSep}> / </span>
                  ) : null}
                  <button
                    type="button"
                    className={styles.panelCrumbLink}
                    onClick={() => setSelectedId(node.id)}
                  >
                    {node.name}
                  </button>
                </span>
              ))}
            </div>
            {ruleActions}
            {loadError ? (
              <Alert
                type="error"
                showIcon
                message={t("office.panel.loadFailed", "加载失败")}
                description={loadError}
                action={
                  <Button size="small" onClick={() => void load()}>
                    {t("office.panel.retry", "重试")}
                  </Button>
                }
              />
            ) : null}
            <div className={styles.panelBody}>{panelBody}</div>
          </section>
        </div>
      ) : (
        <PendingPanel agents={agents} onReviewed={() => void load()} />
      )}

      <Modal
        title={t("office.rule.editTitle", "编辑规范正文")}
        open={!!editing}
        okText={t("office.rule.saveDraft", "保存为草稿")}
        cancelText={t("common.cancel", "取消")}
        confirmLoading={busy}
        onCancel={() => setEditing(null)}
        onOk={() => void saveEdit()}
      >
        <p className={styles.modalHint}>
          {t(
            "office.rule.editHint",
            "改正文 = 版本 +1 并回到「草稿」，要走提交待审才生效。",
          )}
        </p>
        <Input.TextArea
          rows={12}
          value={editText}
          onChange={(event) => setEditText(event.target.value)}
          aria-label={t("office.rule.editTitle", "编辑规范正文")}
        />
      </Modal>

      <Modal
        title={t("office.rule.createTitle", "新建规范（草稿）")}
        open={creating}
        okText={t("office.rule.create", "新建规范")}
        cancelText={t("common.cancel", "取消")}
        confirmLoading={busy}
        okButtonProps={{
          disabled: !createTitle.trim() || !createContent.trim(),
        }}
        onCancel={() => setCreating(false)}
        onOk={() => void createRule()}
      >
        <div className={styles.modalGrid}>
          <label className={styles.modalField}>
            <span>{t("office.rule.scope", "层级")}</span>
            <Select
              value={createScope}
              onChange={(value) => setCreateScope(value)}
              options={SCOPE_OPTIONS.map((option) => ({
                value: option.value,
                label: scopeLabel(option.value, t),
              }))}
            />
          </label>
          <label className={styles.modalField}>
            <span>{t("office.rule.scopeKey", "作用域定位")}</span>
            <Input
              value={createScopeKey}
              onChange={(event) => setCreateScopeKey(event.target.value)}
              placeholder={t(
                "office.rule.scopeKeyPlaceholder",
                "例如 workspaces/alpha",
              )}
            />
          </label>
          <label className={styles.modalFieldWide}>
            <span>{t("office.rule.titleLabel", "标题")}</span>
            <Input
              value={createTitle}
              onChange={(event) => setCreateTitle(event.target.value)}
            />
          </label>
          <label className={styles.modalFieldWide}>
            <span>{t("office.pending.contentTitle", "规范全文")}</span>
            <Input.TextArea
              rows={8}
              value={createContent}
              onChange={(event) => setCreateContent(event.target.value)}
            />
          </label>
        </div>
      </Modal>

      <Modal
        title={t("office.pending.rejectTitle", "驳回这条规范")}
        open={!!rejectTarget}
        okText={t("office.pending.confirmReject", "确认驳回")}
        cancelText={t("common.cancel", "取消")}
        confirmLoading={busy}
        okButtonProps={{ danger: true }}
        onCancel={() => setRejectTarget(null)}
        onOk={() => void rejectRule()}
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
          onChange={(event) => setRejectReason(event.target.value)}
          placeholder={t("office.pending.rejectReason", "驳回原因")}
        />
      </Modal>
    </PageShell.Tabbed>
  );
}
