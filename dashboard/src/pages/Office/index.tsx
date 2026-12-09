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
import type {
  SkillPackage,
  SkillPackageDetail,
} from "../../api/types/skillPackage";
import { useAgent } from "../../context/AgentContext";
import ApprovalPanel from "./components/ApprovalPanel";
import { canSubmit, canSyncToAll, syncRuleToAllBots } from "./components/approval";
import PendingPanel from "./components/PendingPanel";
import RuleCard from "./components/RuleCard";
import TreePane from "./components/TreePane";
import TreeFoot from "./components/TreeFoot";
import StatusChip from "./components/StatusChip";
import FactGrid from "./components/FactGrid";
import PanelShell, { ActionMenu, PanelList } from "./components/PanelShell";
import { agentRootDir } from "./components/effectiveBaseline";
import {
  buildOfficeTree,
  findNode,
  groupProjections,
  nodePath,
  ownRulesForAgent,
  projectionsForNode,
  rulesForNode,
} from "./components/officeTree";
import {
  copyPolicyLabel,
  formatDate,
  scopeLabel,
  visibilityLabel,
} from "./components/labels";
import styles from "./index.module.less";

type OfficeTab = "overview" | "pending";
type PanelTab = "content" | "approval" | "ledger";

/**
 * The runner wide files an office rule lands on: the mcode AGENTS.md of the
 * host and the codex AGENTS.md of the container (see the backend
 * build_targets — the mcode target exists even when the host is unreachable).
 */
const OFFICE_GLOBAL_TARGETS = 2;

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
  /**
   * The detail of the selected skill package. The list endpoint only says
   * "this package has 6 skills" — the detail endpoint says which six, and
   * that is the only answer to "what is this thing".
   */
  const [pkgDetail, setPkgDetail] = useState<SkillPackageDetail | null>(null);
  const [pkgLoading, setPkgLoading] = useState(false);
  const [pkgError, setPkgError] = useState<string | null>(null);
  const [pkgReload, setPkgReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string>("office");
  const [panelTab, setPanelTab] = useState<PanelTab>("content");
  const [busy, setBusy] = useState(false);

  const [editing, setEditing] = useState<OfficeRuleSpec | null>(null);
  const [editText, setEditText] = useState("");
  const [creating, setCreating] = useState(false);
  const [createScope, setCreateScope] = useState<OfficeRuleScope>("office");
  const [createScopeKey, setCreateScopeKey] = useState("");
  const [createTitle, setCreateTitle] = useState("");
  const [createContent, setCreateContent] = useState("");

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

  /** The skill package the reader selected — its detail loads on demand. */
  const selectedPkgId = useMemo(() => {
    if (!selectedNode || !selectedNode.id.startsWith("pkg:")) return null;
    return selectedNode.id.slice("pkg:".length);
  }, [selectedNode]);

  useEffect(() => {
    if (!selectedPkgId) {
      setPkgDetail(null);
      setPkgError(null);
      setPkgLoading(false);
      return;
    }
    let cancelled = false;
    setPkgLoading(true);
    skillPackagesApi
      .get(selectedPkgId)
      .then((detail) => {
        if (cancelled) return;
        setPkgDetail(detail);
        setPkgError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setPkgDetail(null);
        setPkgError(String(err));
      })
      .finally(() => {
        if (!cancelled) setPkgLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedPkgId, pkgReload]);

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

  const reconcileRule = useCallback(
    (rule: OfficeRuleSpec) =>
      run(async () => {
        await officeRulesApi.reconcile(rule.rule_id);
        message.success(tRef.current("office.rule.reconcileOk", "已对账落点"));
        await load();
      }),
    [load, run],
  );

  /**
   * Save the text — as a draft (version +1, back to draft) or straight to
   * every bot.
   *
   * The save is one call (PUT): the rule goes back to draft, and the sync
   * then walks it through submit → approve → projected. The reader asked for
   * "edit and push it to the bots", so the two are one action.
   */
  const saveEdit = useCallback(
    (sync: boolean) =>
      run(async () => {
        if (!editing) return;
        const saved = await officeRulesApi.update(editing.rule_id, {
          title: editing.title,
          content: editText,
        });
        if (sync) {
          await syncRuleToAllBots(saved, tRef.current);
        } else {
          message.success(tRef.current("office.rule.savedDraft", "已保存为草稿"));
        }
        setEditing(null);
        await load();
      }),
    [editText, editing, load, run],
  );

  /** Push the rule to every bot without touching its text. */
  const syncRule = useCallback(
    (rule: OfficeRuleSpec) =>
      run(async () => {
        await syncRuleToAllBots(rule, tRef.current);
        await load();
      }),
    [load, run],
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

  /**
   * Where a sync of this rule lands — the reader can check the range before
   * he presses the button.
   *
   * The projection ledger is the truth: a bot is an "agent_workspace"
   * landing, a global is a "runner_global" landing, a project is a
   * "project_agents_md" landing. A rule that was never projected has no
   * ledger yet, so the scope says what it would land on — and the two
   * scopes the backend does not project say so instead of promising a
   * number that never arrives.
   */
  const syncScopeText = useMemo(() => {
    if (!selectedRule) return null;
    const rows = projectionsByRule.get(selectedRule.rule_id) ?? [];
    const bots = rows.filter((row) => row.target_kind === "agent_workspace")
      .length;
    const globals = rows.filter((row) => row.target_kind === "runner_global")
      .length;
    const projects = rows.filter(
      (row) => row.target_kind === "project_agents_md",
    ).length;
    if (rows.length > 0) {
      if (projects > 0 && bots + globals === 0) {
        return t("office.rule.syncScopeProjects", "同步范围：{{p}} 个项目落点", {
          p: projects,
        });
      }
      if (projects > 0) {
        return t(
          "office.rule.syncScopeMixed",
          "同步范围：{{b}} 个 bot · {{g}} 个全局 · {{p}} 个项目落点",
          { b: bots, g: globals, p: projects },
        );
      }
      return t("office.rule.syncScopeBots", "同步范围：{{b}} 个 bot · {{g}} 个全局", {
        b: bots,
        g: globals,
      });
    }
    if (selectedRule.scope === "office") {
      return t(
        "office.rule.syncScopeNotProjectedOffice",
        "同步范围：尚未投影 · 目标：{{g}} 个全局 + {{n}} 个 bot 的工作区 AGENTS.md",
        { g: OFFICE_GLOBAL_TARGETS, n: agents.length },
      );
    }
    if (selectedRule.scope === "workspace") {
      return t(
        "office.rule.syncScopeNotProjectedWorkspace",
        "同步范围：尚未投影 · 目标：该工作区下的项目 AGENTS.md",
      );
    }
    return t(
      "office.rule.syncScopeNotProjectedScope",
      "同步范围：该层级不投影，规则就地读取",
    );
  }, [agents.length, projectionsByRule, selectedRule, t]);

  /** The rule the reader is editing — the one the panel shows. */
  const editingThisRule =
    !!editing && !!selectedRule && editing.rule_id === selectedRule.rule_id;

  /**
   * The actions of the selected rule.
   *
   * One primary action, the rest behind 更多 — and the review itself is not
   * here: approving lives in the approval tab, so the reader never sees a
   * green button before he knows what he is approving.
   *
   * 「同步到所有 bot」 is the exception: it is the action the reader came
   * for, so it sits next to the primary button instead of hiding in a
   * dropdown. The scope line below it says where the sync would land.
   */
  const ruleActions = selectedRule ? (
    <div className={styles.ruleActionGroup}>
      <ActionMenu
        primary={{
          label: editingThisRule
            ? t("office.rule.cancelEdit", "取消编辑")
            : t("office.rule.edit", "编辑内容"),
          onClick: () => {
            if (editingThisRule) {
              setEditing(null);
              return;
            }
            setEditing(selectedRule);
            setEditText(selectedRule.content);
          },
        }}
        secondary={
          canSyncToAll(selectedRule.status)
            ? {
                label:
                  selectedRule.scope === "office"
                    ? t("office.rule.syncAll", "同步到所有 bot")
                    : t("office.rule.syncToAllLanding", "同步到所有落点"),
                onClick: () => void syncRule(selectedRule),
                loading: busy,
                // while the reader edits, the text is not saved yet — the
                // editor's 「保存并同步到所有 bot」 is the way out
                disabled: editingThisRule,
              }
            : undefined
        }
        more={[
          ...(canSubmit(selectedRule.status)
            ? [
                {
                  key: "submit",
                  label: t("office.rule.submit", "提交待审"),
                  onSelect: () => void submitRule(selectedRule),
                },
              ]
            : []),
          {
            key: "reconcile",
            label: t("office.rule.reconcile", "对账落点"),
            onSelect: () => void reconcileRule(selectedRule),
          },
        ]}
      />
      <span className={styles.ruleSyncScope}>{syncScopeText}</span>
    </div>
  ) : null;

  /**
   * The rules under the selected node — the scope of the approval tab.
   *
   * A rule shows its own review, a folder shows the review of the rules
   * inside it, the root shows all of them.
   */
  const scopedRules = useMemo(
    () => rulesForNode(selectedNode, rules, agents),
    [selectedNode, rules, agents],
  );

  /**
   * The projection rows that belong to the selected node.
   *
   * The ledger used to show the same global list for every node, so the
   * reader could not tell what a bot had of its own. It follows the
   * selection now — a bot sees the rows written into its own workspace.
   */
  const scopedLedger = useMemo(
    () => projectionsForNode(selectedNode, projections, rules, agents),
    [selectedNode, projections, rules, agents],
  );
  const scopedAbnormal = useMemo(
    () => scopedLedger.filter((row) => row.state !== "applied"),
    [scopedLedger],
  );

  /**
   * Where a new rule belongs — the node the reader is standing on.
   *
   * Creating a rule used to start at "办公区级" every time, whatever the
   * reader had selected. A rule is written **for** a place: a bot, a
   * workspace, a directory. The dialog starts there.
   */
  const scopeForSelection = useMemo(() => {
    const node = selectedNode;
    if (!node) return { scope: "office" as OfficeRuleScope, scopeKey: "" };
    if (node.id.startsWith("scope:")) {
      return {
        scope: node.id.slice("scope:".length) as OfficeRuleScope,
        scopeKey: "",
      };
    }
    if (node.id.startsWith("bot:")) {
      return { scope: "agent" as OfficeRuleScope, scopeKey: node.id.slice(4) };
    }
    if (node.id.startsWith("ws:")) {
      return {
        scope: "workspace" as OfficeRuleScope,
        scopeKey: node.id.slice(3),
      };
    }
    return { scope: "office" as OfficeRuleScope, scopeKey: "" };
  }, [selectedNode]);

  const panelBody = (() => {
    if (loading && rules.length === 0) {
      return <ListSkeleton rows={5} />;
    }
    if (panelTab === "ledger") {
      const rows = scopedAbnormal;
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

    if (panelTab === "approval") {
      return (
        <ApprovalPanel
          rules={scopedRules}
          loading={loading}
          onReviewed={() => void load()}
        />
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
    const children = selectedNode.children ?? [];

    // A folder lists its content. Clicking one used to fall through to the
    // page's default panel, which told the reader nothing.
    if (id.startsWith("group:")) {
      return (
        <PanelShell
          title={selectedNode.name}
          facts={
            <FactGrid
              items={[
                {
                  label: t("office.panel.itemCount", "条目"),
                  value: children.length,
                },
              ]}
            />
          }
        >
          <PanelList
            items={children.map((child) => ({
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
        <PanelShell
          title={t("office.title", "办公区")}
          lead={t("office.identity.lead", "这一层的东西对每一个 bot 都生效")}
          facts={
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
          }
        >
          <h3 className={styles.panelSectionTitle}>
            {t("office.panel.directories", "目录内容")}
          </h3>
          <ul className={styles.panelList}>
            {children.map((child) => (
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
        </PanelShell>
      );
    }

    if (id.startsWith("scope:")) {
      const scope = id.slice("scope:".length) as OfficeRuleScope;
      const own = rulesForNode(selectedNode, rules, agents);
      if (own.length === 0) {
        return (
          <EmptyState
            variant="mascot"
            description={t("office.rules.empty", "还没有规则")}
          />
        );
      }
      return (
        <PanelShell
          title={scopeLabel(scope, t)}
          facts={
            <FactGrid
              items={[
                {
                  label: t("office.rules.title", "全局规则"),
                  value: own.length,
                },
                {
                  label: t("office.tabs.pending", "待审"),
                  value: own.filter((rule) => rule.status === "pending").length,
                },
              ]}
            />
          }
        >
          <div className={styles.ruleList}>
            {own.map((rule) => (
              <RuleCard
                key={rule.rule_id}
                rule={rule}
                projections={projectionsByRule.get(rule.rule_id) ?? []}
              />
            ))}
          </div>
        </PanelShell>
      );
    }

    if (selectedRule) {
      return (
        <div className={styles.panelSection}>
          <RuleCard
            rule={selectedRule}
            projections={projectionsByRule.get(selectedRule.rule_id) ?? []}
            actions={ruleActions}
            editor={
              editingThisRule
                ? {
                    value: editText,
                    onChange: setEditText,
                    onSave: () => void saveEdit(false),
                    onSaveAndSync: () => void saveEdit(true),
                    onCancel: () => setEditing(null),
                    busy,
                  }
                : undefined
            }
          />
        </div>
      );
    }

    if (id.startsWith("ws:")) {
      const path = id.slice("ws:".length);
      const members = agents.filter((agent) => agentRootDir(agent) === path);
      return (
        <PanelShell
          title={path}
          facts={
            <FactGrid
              items={[
                {
                  label: t("office.tree.bots", "bot"),
                  value: members.length,
                },
                {
                  label: t("office.workspace.rules", "工作区规则"),
                  value: rulesForNode(selectedNode, rules, agents).length,
                },
              ]}
            />
          }
        >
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
        </PanelShell>
      );
    }

    if (id.startsWith("pkg:")) {
      const pkgId = id.slice("pkg:".length);
      const pkg = packages.find((item) => item.id === pkgId) ?? pkgDetail;
      if (!pkg) {
        return (
          <EmptyState
            variant="mascot"
            description={t("office.skills.empty", "还没有全局 skill 包")}
          />
        );
      }
      const mountedAgents = agents.filter((agent) =>
        (agent.skill_package_ids ?? []).includes(pkgId),
      );
      const skills = pkgDetail?.skills ?? [];
      return (
        <PanelShell
          title={pkg.name}
          lead={pkg.description || undefined}
          facts={
            <FactGrid
              items={[
                {
                  label: t("office.skills.count", "skill 数"),
                  value: pkg.skill_count,
                },
                {
                  label: t("office.pkg.creator", "创建者"),
                  value:
                    pkg.creator_display_name ??
                    pkg.creator_username ??
                    pkg.created_by,
                },
                {
                  label: t("office.pkg.visibility", "可见性"),
                  value: visibilityLabel(pkg.visibility, t),
                },
                {
                  label: t("office.assets.shared", "共享"),
                  value: pkg.shared
                    ? t("office.assets.yes", "是")
                    : t("office.assets.no", "否"),
                },
                {
                  label: t("office.pkg.copyPolicy", "复制策略"),
                  value: copyPolicyLabel(pkg.copy_policy, t),
                },
                {
                  label: t("office.pkg.updatedAt", "更新时间"),
                  value: formatDate(pkg.updated_at),
                },
                {
                  label: t("office.skills.mountStatus", "挂载状态"),
                  value:
                    mountedAgents.length > 0
                      ? t("office.skills.mounted", "已挂载 {{n}} 个 bot", {
                          n: mountedAgents.length,
                        })
                      : t("office.skills.unmounted", "未挂载"),
                },
              ]}
            />
          }
        >
          {pkgLoading ? <ListSkeleton rows={3} /> : null}
          {pkgError ? (
            <Alert
              type="error"
              showIcon
              message={t("office.pkg.loadFailed", "包详情加载失败")}
              description={pkgError}
              action={
                <Button size="small" onClick={() => setPkgReload((n) => n + 1)}>
                  {t("office.panel.retry", "重试")}
                </Button>
              }
            />
          ) : null}
          <h3 className={styles.panelSectionTitle}>
            {t("office.pkg.skills", "包内 skill")}
          </h3>
          {skills.length === 0 ? (
            <p className={styles.panelProse}>
              {pkgLoading
                ? ""
                : t("office.pkg.noSkills", "这个包里还没有 skill")}
            </p>
          ) : (
            <ul className={styles.panelList}>
              {skills.map((skill) => (
                <li key={skill.slug} className={styles.panelRow}>
                  <span className={styles.panelRowTitle}>{skill.name}</span>
                  <span className={styles.panelRowSlug}>{skill.slug}</span>
                  {skill.description ? (
                    <p className={styles.panelRowDesc}>{skill.description}</p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          <h3 className={styles.panelSectionTitle}>
            {t("office.pkg.mountedBots", "挂载它的 bot")}
          </h3>
          {mountedAgents.length === 0 ? (
            <p className={styles.panelProse}>
              {t("office.pkg.notMounted", "还没有 bot 挂载这个包")}
            </p>
          ) : (
            <PanelList
              items={mountedAgents.map((agent) => ({
                id: `bot:${agent.agent_id}`,
                name: agent.name,
                meta: agent.state,
              }))}
              onSelect={setSelectedId}
            />
          )}
        </PanelShell>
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
      const ownRules = ownRulesForAgent(agent, rules);
      // the rules that really apply to this bot — the same answer the bot
      // page gives, because both come from one owner
      const applicableRules = rulesForNode(selectedNode, rules, agents);
      const mountedPackages = (agent.skill_package_ids ?? [])
        .map((mountedId) => packages.find((item) => item.id === mountedId))
        .filter((item): item is SkillPackage => Boolean(item));
      return (
        <PanelShell
          title={agent.name}
          lead={agent.description ?? undefined}
          facts={
            <FactGrid
              items={[
                {
                  label: t("office.bot.state", "状态"),
                  value: agent.state,
                },
                {
                  label: t("office.bot.model", "默认模型"),
                  value: agent.default_model ?? "-",
                },
                {
                  label: t("office.bot.owner", "归属"),
                  value: agent.owner_username ?? "-",
                },
                {
                  label: t("office.bot.shared", "共享"),
                  value: agent.is_shared
                    ? t("office.assets.yes", "是")
                    : t("office.assets.no", "否"),
                },
                {
                  label: t("office.roster.workspace", "办公工作区"),
                  value:
                    agentRootDir(agent) ??
                    t("office.roster.workspaceUnknown", "未绑定工作区"),
                },
                {
                  label: t("office.bot.rules", "bot 级规则"),
                  value: ownRules.length,
                },
                {
                  label: t("office.bot.packages", "挂载 skill 包"),
                  value: mountedPackages.length,
                },
              ]}
            />
          }
        >
          {/*
            The jump to the bot page is a link in the body, not a button in
            the head: the head of a panel belongs to the node, and a jump
            is not an attribute of the bot.
          */}
          <p>
            <Link
              className={styles.officeAgentLink}
              to={`/office/agents/${encodeURIComponent(agentId)}`}
            >
              {t("office.roster.openDetail", "打开这个 bot 的主页")}
            </Link>
          </p>
          <h3 className={styles.panelSectionTitle}>
            {t("office.bot.applicableRules", "适用规则")}
          </h3>
          {applicableRules.length === 0 ? (
            <p className={styles.panelProse}>
              {t("office.agent.noRules", "没有适用规则")}
            </p>
          ) : (
            <PanelList
              items={applicableRules.map((rule) => ({
                id: `rule:${rule.rule_id}`,
                name: rule.title || t("office.rule.untitled", "未命名规范"),
                meta: rule.status,
              }))}
              onSelect={setSelectedId}
            />
          )}
          <h3 className={styles.panelSectionTitle}>
            {t("office.bot.mountedPackages", "挂载的 skill 包")}
          </h3>
          {mountedPackages.length === 0 ? (
            <p className={styles.panelProse}>
              {t("office.bot.noPackages", "这个 bot 没有挂全局 skill 包")}
            </p>
          ) : (
            <PanelList
              items={mountedPackages.map((pkg) => ({
                id: `pkg:${pkg.id}`,
                name: pkg.name,
                meta: `${pkg.skill_count} ${t(
                  "office.tree.unitSkills",
                  "个 skill",
                )}`,
              }))}
              onSelect={setSelectedId}
            />
          )}
        </PanelShell>
      );
    }

    // a group node — list its children
    return (
      <PanelShell
        title={selectedNode.name}
        facts={
          <FactGrid
            items={[
              {
                label: t("office.panel.itemCount", "条目"),
                value: children.length,
              },
            ]}
          />
        }
      >
        <ul className={styles.panelList}>
          {children.map((child) => (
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
      </PanelShell>
    );
  })();

  const counts = {
    all: rules.length,
    pending: rules.filter((rule) => rule.status === "pending").length,
    abnormal: projections.filter((p) => p.state !== "applied").length,
  };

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
          <TreePane
            nodes={tree}
            selectedId={selectedId}
            onSelect={(id) => {
              setSelectedId(id);
              setPanelTab("content");
            }}
            footer={
              /*
                Every count is a way in: a number the reader cannot click is
                a number he has to go and look for.
              */
              <TreeFoot
                parts={[
                  {
                    key: "rules",
                    label: t("office.tree.footRules", "规则 {{n}} 条", {
                      n: counts.all,
                    }),
                    onClick: () => {
                      setSelectedId("group:rules");
                      setPanelTab("content");
                    },
                  },
                  {
                    key: "pending",
                    label: t("office.tree.footPending", "待审 {{p}}", {
                      p: counts.pending,
                    }),
                    onClick: () => setTab("pending"),
                  },
                  {
                    key: "abnormal",
                    label: t("office.tree.footAbnormal", "异常落点 {{a}}", {
                      a: counts.abnormal,
                    }),
                    onClick: () => {
                      setSelectedId("office");
                      setPanelTab("ledger");
                    },
                  },
                ]}
              />
            }
          />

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
                    panelTab === "approval"
                      ? `${styles.panelTab} ${styles.panelTabOn}`
                      : styles.panelTab
                  }
                  aria-pressed={panelTab === "approval"}
                  onClick={() => setPanelTab("approval")}
                >
                  {t("office.panel.approval", "审批")}
                  {scopedRules.some((rule) => rule.status === "pending") ? (
                    <span className={styles.panelTabBadge}>
                      {
                        scopedRules.filter((rule) => rule.status === "pending")
                          .length
                      }
                    </span>
                  ) : null}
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
                  {scopedAbnormal.length > 0 ? (
                    <span className={styles.panelTabBadge}>
                      {scopedAbnormal.length}
                    </span>
                  ) : null}
                </button>
              </div>
              <Button
                size="small"
                onClick={() => {
                  // the rule is written for the place the reader stands in
                  setCreateScope(scopeForSelection.scope);
                  setCreateScopeKey(scopeForSelection.scopeKey);
                  setCreating(true);
                }}
              >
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
            <span>{t("office.rule.scopeLabel", "层级")}</span>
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
    </PageShell.Tabbed>
  );
}
