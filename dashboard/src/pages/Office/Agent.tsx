/**
 * Agent page — the bot layer of the office hierarchy.
 *
 * Shows what one bot is: its persona (SOUL + One job / Anti-jobs), its own
 * skills, its sub-agent tree, its working experience (trajectory + memory +
 * file changes) and what it is working on (projects + turns).
 *
 * The page uses the same shape as the office page: a file tree on the left
 * (rules › persona › skills › sub-agents › experience) and the content of the
 * selected node on the right.
 *
 * API (all via request() which already prefixes /api):
 *   GET /agents                            → bot record (via AgentContext)
 *   GET /agents/{id}/workspace/file        → SOUL.md / IDENTITY.md
 *   GET /agents/{id}/skills                → own skills
 *   GET /agents/{id}/subagents             → sub-agent tree
 *   GET /subagent-catalog/{slug}           → sub-agent detail (drill-down)
 *   GET /agents/{id}/threads               → turns
 *   GET /agents/{id}/threads/{tid}/trajectory → trajectory of a turn
 *   GET /agents/{id}/memory/stats/counts   → memory counters
 *   GET /agents/{id}/git/status            → file changes
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router-dom";
import { Alert, Button, Drawer } from "antd";
import PageShell from "../../layouts/PageShell";
import { EmptyState } from "../../components/EmptyState";
import { ListSkeleton } from "../../components/Skeleton";
import { request } from "../../api/request";
import { workspaceApi } from "../../api/modules/workspace";
import { gitApi, type GitStatus } from "../../api/modules/git";
import {
  memoryDashboardApi,
  type StatsCounts,
} from "../../api/modules/memoryDashboard";
import {
  octopThreadsApi,
  type OctopThread,
} from "../../api/modules/octopThreads";
import {
  trajectoryApi,
  type TrajectoryEvent,
} from "../../api/modules/trajectory";
import {
  getSubagentCatalogItem,
  listAgentSubagents,
  type AgentSubagentSummary,
  type SubagentCatalogDetail,
} from "../../api/modules/subagents";
import { officeRulesApi } from "../../api/modules/officeRules";
import type {
  OfficeRuleProjection,
  OfficeRuleSpec,
} from "../../api/types/officeRules";
import { useAgent } from "../../context/AgentContext";
import ApprovalPanel from "./components/ApprovalPanel";
import RuleCard from "./components/RuleCard";
import RuleBody from "./components/RuleBody";
import TreePane from "./components/TreePane";
import TreeFoot from "./components/TreeFoot";
import FactGrid from "./components/FactGrid";
import PanelShell, { PanelList } from "./components/PanelShell";
import { agentRootDir } from "./components/effectiveBaseline";
import {
  applicableRulesForAgent,
  buildAgentTree,
  findNode,
  groupProjections,
  nodePath,
  rulesForNode,
} from "./components/officeTree";
import { scopeLabel } from "./components/labels";
import styles from "./index.module.less";

interface SkillSummary {
  slug?: string;
  name: string;
  description?: string;
  kind?: string;
  enabled?: boolean;
}

/** The skill itself — the detail endpoint returns its SKILL.md. */
interface SkillDetail {
  name?: string;
  description?: string;
  body?: string;
  raw?: string;
  frontmatter?: Record<string, unknown>;
}

export default function OfficeAgentPage() {
  const { t, i18n } = useTranslation();
  const { agentId = "" } = useParams<{ agentId: string }>();
  const { agents } = useAgent();

  const [soul, setSoul] = useState<string | null>(null);
  const [identity, setIdentity] = useState<string | null>(null);
  const [skills, setSkills] = useState<SkillSummary[]>([]);
  const [subagents, setSubagents] = useState<AgentSubagentSummary[]>([]);
  const [subagentDetail, setSubagentDetail] =
    useState<SubagentCatalogDetail | null>(null);
  const [threads, setThreads] = useState<OctopThread[]>([]);
  const [events, setEvents] = useState<TrajectoryEvent[]>([]);
  const [memory, setMemory] = useState<StatsCounts | null>(null);
  const [git, setGit] = useState<GitStatus | null>(null);
  const [rules, setRules] = useState<OfficeRuleSpec[]>([]);
  const [projections, setProjections] = useState<OfficeRuleProjection[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [skillDetail, setSkillDetail] = useState<SkillDetail | null>(null);
  const [skillLoading, setSkillLoading] = useState(false);
  const [skillError, setSkillError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string>("agent");
  const [panelTab, setPanelTab] = useState<"content" | "approval">("content");

  const tRef = useRef(t);
  tRef.current = t;

  const agent = useMemo(
    () => agents.find((item) => item.agent_id === agentId) ?? null,
    [agents, agentId],
  );

  const load = useCallback(async () => {
    if (!agentId) return;
    setLoading(true);
    const readFile = async (name: string): Promise<string | null> => {
      try {
        const file = await workspaceApi.readWorkspaceFile(agentId, name);
        return file.content ?? null;
      } catch {
        return null;
      }
    };
    try {
      const [
        soulText,
        identityText,
        skillList,
        subagentList,
        threadList,
        counts,
        status,
      ] = await Promise.all([
        readFile("SOUL.md"),
        readFile("IDENTITY.md"),
        request<SkillSummary[]>(
          `/agents/${encodeURIComponent(agentId)}/skills`,
        ).catch((err) => {
          setLoadError(String(err));
          return [] as SkillSummary[];
        }),
        listAgentSubagents(agentId).catch((err) => {
          setLoadError(String(err));
          return [] as AgentSubagentSummary[];
        }),
        octopThreadsApi.list(agentId, 20).catch((err) => {
          setLoadError(String(err));
          return [] as OctopThread[];
        }),
        memoryDashboardApi.statsCounts(agentId).catch((err) => {
          setLoadError(String(err));
          return null;
        }),
        gitApi.status(agentId).catch((err) => {
          setLoadError(String(err));
          return null;
        }),
      ]);
      setSoul(soulText);
      setIdentity(identityText);
      setSkills(skillList);
      setSubagents(subagentList);
      setThreads(threadList);
      setMemory(counts);
      setGit(status);

      const [allRules, allProjections] = await Promise.all([
        officeRulesApi.list().catch((err) => {
          setLoadError(String(err));
          return [] as OfficeRuleSpec[];
        }),
        officeRulesApi.projections().catch((err) => {
          setLoadError(String(err));
          return [] as OfficeRuleProjection[];
        }),
      ]);
      // Which of them apply to *this* bot is decided by one owner
      // (components/officeTree.ts) — the same answer the office page gives
      // for the same bot.
      setRules(allRules);
      setProjections(allProjections);

      const latest = threadList[0];
      if (latest?.thread_id) {
        const history = await trajectoryApi
          .history(agentId, latest.thread_id, { limit: 50 })
          .catch((err) => {
            setLoadError(String(err));
            return null;
          });
        setEvents(history?.events ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [agentId]);

  useEffect(() => {
    void load();
  }, [load]);

  const openSubagent = useCallback(
    async (slug: string) => {
      const detail = await getSubagentCatalogItem(slug, agentId).catch(
        () => null,
      );
      setSubagentDetail(detail);
    },
    [agentId],
  );

  /**
   * The rules that apply to this bot — the office level (it applies to
   * every bot), the bot level and the workspace / project levels under
   * the directory the bot works in.
   */
  const applicableRules = useMemo(
    () => (agent ? applicableRulesForAgent(agent, rules) : []),
    [agent, rules],
  );
  const applicableProjections = useMemo(
    () =>
      projections.filter((row) =>
        applicableRules.some((rule) => rule.rule_id === row.rule_id),
      ),
    [projections, applicableRules],
  );
  const projectionsByRule = useMemo(
    () => groupProjections(applicableProjections),
    [applicableProjections],
  );

  const tree = useMemo(
    () =>
      buildAgentTree({
        t: tRef.current,
        agentName: agent?.name ?? agentId,
        rules: applicableRules,
        projections: applicableProjections,
        skills,
        subagents: subagents.map((sub) => ({ slug: sub.slug, name: sub.name })),
        hasSoul: !!soul,
        hasIdentity: !!identity,
        eventCount: events.length,
        memoryCount: memory
          ? memory.atoms + memory.entities + memory.episodes
          : 0,
        changeCount: git?.files?.length ?? 0,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      agent?.name,
      agentId,
      applicableRules,
      applicableProjections,
      skills,
      subagents,
      soul,
      identity,
      events,
      memory,
      git,
      i18n.language,
    ],
  );

  const selectedNode = useMemo(
    () => findNode(tree, selectedId),
    [tree, selectedId],
  );
  const trail = useMemo(() => nodePath(tree, selectedId), [tree, selectedId]);

  // The skill node shows the skill itself: its SKILL.md, not a row of
  // metadata. A reader who picked a skill wants to read the skill.
  const selectedSkillSlug = useMemo(() => {
    const node = findNode(tree, selectedId);
    if (!node || !node.id.startsWith("skill:")) return null;
    const key = node.id.slice("skill:".length);
    const skill = skills.find((item) => (item.slug ?? item.name) === key);
    return skill ? skill.slug ?? skill.name : null;
  }, [tree, selectedId, skills]);

  const loadSkill = useCallback(
    async (slug: string) => {
      setSkillLoading(true);
      setSkillError(null);
      try {
        const detail = await request<SkillDetail>(
          "/agents/" +
            encodeURIComponent(agentId) +
            "/skills/" +
            encodeURIComponent(slug),
        );
        setSkillDetail(detail);
      } catch (err) {
        setSkillError(err instanceof Error ? err.message : String(err));
      } finally {
        setSkillLoading(false);
      }
    },
    [agentId],
  );

  useEffect(() => {
    if (!selectedSkillSlug) {
      setSkillDetail(null);
      setSkillError(null);
      setSkillLoading(false);
      return;
    }
    void loadSkill(selectedSkillSlug);
  }, [selectedSkillSlug, loadSkill]);

  /**
   * The rules under the selected node — the scope of the approval tab.
   */
  const scopedRules = useMemo(
    () => rulesForNode(selectedNode, applicableRules, agent ? [agent] : []),
    [selectedNode, applicableRules, agent],
  );

  const panelBody = (() => {
    if (loading && applicableRules.length === 0) {
      return <ListSkeleton rows={4} />;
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

    if (id.startsWith("rule:")) {
      const ruleId = id.slice("rule:".length);
      const rule = rules.find((item) => item.rule_id === ruleId);
      if (!rule) {
        return (
          <EmptyState
            variant="mascot"
            description={t("office.agent.noRules", "没有适用规则")}
          />
        );
      }
      return (
        <RuleCard
          rule={rule}
          projections={projectionsByRule.get(rule.rule_id) ?? []}
        />
      );
    }

    if (id === "group:rules") {
      return (
        <PanelShell
          title={t("office.agent.rules", "适用规则")}
          lead={t("office.agent.rulesLead", "在这个 bot 身上生效的规则")}
        >
          <PanelList
            items={applicableRules.map((rule) => ({
              id: "rule:" + rule.rule_id,
              name: rule.title || t("office.rule.untitled", "未命名规范"),
              meta: scopeLabel(rule.scope, t),
            }))}
            onSelect={setSelectedId}
          />
        </PanelShell>
      );
    }

    if (id === "group:persona") {
      return (
        <PanelShell
          title={t("office.agent.persona", "人格与职责")}
          lead={t("office.agent.personaLead", "它是谁、它不做什么")}
        >
          <PanelList
            items={[
              {
                id: "file:SOUL.md",
                name: "SOUL.md",
                meta: soul ? "" : t("office.agent.noSoul", "没有读到 SOUL.md"),
              },
              {
                id: "file:IDENTITY.md",
                name: "IDENTITY.md",
                meta: identity
                  ? ""
                  : t("office.agent.noIdentity", "没有读到 IDENTITY.md"),
              },
            ]}
            onSelect={setSelectedId}
          />
        </PanelShell>
      );
    }

    if (id === "group:skills") {
      return (
        <PanelShell
          title={t("office.agent.skills", "自己的 skills")}
          lead={t("office.agent.skillsLead", "装在这个 bot 身上的 skill")}
        >
          <PanelList
            items={skills.map((skill) => ({
              id: "skill:" + (skill.slug ?? skill.name),
              name: skill.name,
              meta: skill.slug,
            }))}
            onSelect={setSelectedId}
          />
        </PanelShell>
      );
    }

    if (id === "group:subagents") {
      return (
        <PanelShell
          title={t("office.agent.subagents", "代理 Agent 树")}
          lead={t("office.agent.subagentsLead", "它可以叫起来干活的子代理")}
        >
          <PanelList
            items={subagents.map((sub) => ({
              id: "sub:" + sub.slug,
              name: sub.name,
              meta: sub.slug,
            }))}
            onSelect={setSelectedId}
          />
        </PanelShell>
      );
    }

    if (id === "group:experience") {
      return (
        <PanelShell
          title={t("office.agent.experience", "工作经验")}
          lead={t("office.agent.experienceLead", "它做过什么、记住了什么")}
        >
          <PanelList
            items={[
              {
                id: "exp:trajectory",
                name: t("office.agent.trajectory", "轨迹"),
                meta: String(events.length),
              },
              {
                id: "exp:memory",
                name: t("office.agent.memory", "记忆"),
                meta: memory
                  ? String(memory.atoms + memory.entities + memory.episodes)
                  : "0",
              },
              {
                id: "exp:changes",
                name: t("office.agent.changes", "文件改动"),
                meta: String(git?.files?.length ?? 0),
              },
            ]}
            onSelect={setSelectedId}
          />
        </PanelShell>
      );
    }

    if (id === "file:SOUL.md") {
      return soul ? (
        <PanelShell
          title="SOUL.md"
          lead={t("office.agent.soulLead", "这个 bot 的人格与语气")}
        >
          <RuleBody
            content={soul}
            expandLabel={t("office.rule.expandBody", "展开全文")}
            collapseLabel={t("office.rule.collapseBody", "收起正文")}
          />
        </PanelShell>
      ) : (
        <EmptyState
          variant="mascot"
          description={t("office.agent.noSoul", "没有读到 SOUL.md")}
        />
      );
    }

    if (id === "file:IDENTITY.md") {
      return identity ? (
        <PanelShell
          title="IDENTITY.md"
          lead={t("office.agent.identityLead", "One job 与 Anti-jobs")}
        >
          <RuleBody
            content={identity}
            expandLabel={t("office.rule.expandBody", "展开全文")}
            collapseLabel={t("office.rule.collapseBody", "收起正文")}
          />
        </PanelShell>
      ) : (
        <EmptyState
          variant="mascot"
          description={t("office.agent.noIdentity", "没有读到 IDENTITY.md")}
        />
      );
    }

    if (id.startsWith("skill:")) {
      const key = id.slice("skill:".length);
      const skill = skills.find((item) => (item.slug ?? item.name) === key);
      if (!skill) {
        return (
          <EmptyState
            variant="mascot"
            description={t("office.agent.noSkills", "还没有 skills")}
          />
        );
      }
      return (
        <PanelShell
          title={skill.name}
          facts={
            <FactGrid
              items={[
                { label: "slug", value: skill.slug ?? "-" },
                {
                  label: t("office.agent.sourceLayer", "来源层"),
                  value: t("office.agent.own", "bot 级"),
                },
              ]}
            />
          }
        >
          {skill.description ? (
            <p className={styles.panelProse}>{skill.description}</p>
          ) : null}
          {skillLoading ? <ListSkeleton rows={3} /> : null}
          {skillError ? (
            <Alert
              type="error"
              showIcon
              message={t("office.agent.skillLoadFailed", "技能内容加载失败")}
              description={skillError}
              action={
                <Button
                  size="small"
                  onClick={() => void loadSkill(skill.slug ?? skill.name)}
                >
                  {t("office.panel.retry", "重试")}
                </Button>
              }
            />
          ) : null}
          {skillDetail ? (
            <>
              <h3 className={styles.panelSectionTitle}>
                {t("office.agent.skillContent", "SKILL.md 正文")}
              </h3>
              <RuleBody
                content={skillDetail.body || skillDetail.raw || ""}
                expandLabel={t("office.rule.expandBody", "展开全文")}
                collapseLabel={t("office.rule.collapseBody", "收起正文")}
              />
            </>
          ) : null}
        </PanelShell>
      );
    }

    if (id.startsWith("sub:")) {
      const slug = id.slice("sub:".length);
      const sub = subagents.find((item) => item.slug === slug);
      if (!sub) {
        return (
          <EmptyState
            variant="mascot"
            description={t("office.agent.noSubagents", "还没有子智能体")}
          />
        );
      }
      return (
        <PanelShell
          title={sub.name}
          facts={<FactGrid items={[{ label: "slug", value: sub.slug }]} />}
        >
          {sub.description ? (
            <p className={styles.panelProse}>{sub.description}</p>
          ) : null}
          <div>
            <button
              type="button"
              className={styles.panelLink}
              onClick={() => void openSubagent(sub.slug)}
            >
              {t("office.agent.drillDown", "下钻")}
            </button>
          </div>
        </PanelShell>
      );
    }

    if (id === "exp:trajectory") {
      if (events.length === 0) {
        return (
          <EmptyState
            variant="mascot"
            description={t("office.agent.noData", "暂无数据")}
          />
        );
      }
      return (
        <PanelShell
          title={t("office.agent.trajectory", "轨迹")}
          lead={t("office.agent.trajectoryLead", "最近这一轮发生了什么")}
        >
          <ul className={styles.experienceList}>
            {events.slice(-5).map((event) => (
              <li key={event.event_id}>{event.summary || event.kind}</li>
            ))}
          </ul>
        </PanelShell>
      );
    }

    if (id === "exp:memory") {
      if (!memory) {
        return (
          <EmptyState
            variant="mascot"
            description={t("office.agent.noData", "暂无数据")}
          />
        );
      }
      return (
        <PanelShell
          title={t("office.agent.memory", "记忆")}
          lead={t("office.agent.memoryLead", "它记住的东西")}
        >
          facts=
          {
            <FactGrid
              items={[
                { label: "atoms", value: memory.atoms },
                { label: "entities", value: memory.entities },
                { label: "episodes", value: memory.episodes },
              ]}
            />
          }
        </PanelShell>
      );
    }

    if (id === "exp:changes") {
      const files = git?.files ?? [];
      if (files.length === 0) {
        return (
          <EmptyState
            variant="mascot"
            description={t("office.agent.noChanges", "没有改动")}
          />
        );
      }
      return (
        <PanelShell
          title={t("office.agent.changes", "文件改动")}
          lead={t("office.agent.changesLead", "工作区里被改过的文件")}
        >
          <ul className={styles.experienceList}>
            {files.slice(0, 8).map((file) => (
              <li key={file.path}>{file.path}</li>
            ))}
          </ul>
        </PanelShell>
      );
    }

    // the bot root
    const oneJob = (identity ?? "")
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line && !line.startsWith("#"));
    return (
      <PanelShell
        title={agent?.name ?? t("office.agent.title", "bot")}
        lead={oneJob ?? agent?.description ?? undefined}
        facts={
          <FactGrid
            items={[
              {
                label: t("office.agent.workspace", "办公工作区"),
                value:
                  agentRootDir(agent ?? agents[0]) ??
                  t("office.roster.workspaceUnknown", "未绑定工作区"),
              },
              {
                label: t("office.agent.threads", "回合"),
                value: threads.length,
              },
              {
                label: t("office.agent.events", "事件数"),
                value: events.length,
              },
            ]}
          />
        }
      >
        <h3 className={styles.panelSectionTitle}>
          {t("office.agent.capabilities", "能力")}
        </h3>
        <PanelList
          items={[
            {
              id: "group:skills",
              name: t("office.agent.skills", "自己的 skills"),
              meta: String(skills.length),
            },
            {
              id: "group:subagents",
              name: t("office.agent.subagents", "代理 Agent 树"),
              meta: String(subagents.length),
            },
            {
              id: "file:SOUL.md",
              name: "SOUL.md",
              meta: soul ? "" : t("office.agent.noSoul", "没有读到 SOUL.md"),
            },
            {
              id: "file:IDENTITY.md",
              name: "IDENTITY.md",
              meta: identity
                ? ""
                : t("office.agent.noIdentity", "没有读到 IDENTITY.md"),
            },
            {
              id: "group:experience",
              name: t("office.agent.experience", "工作经验"),
              meta: String(events.length),
            },
          ]}
          onSelect={setSelectedId}
        />
      </PanelShell>
    );
  })();

  return (
    <PageShell
      title={agent?.name ?? t("office.agent.title", "bot")}
      subtitle={agent?.description ?? agentId}
      actions={
        <Link className={styles.officeAgentLink} to="/office">
          {t("office.workspace.back", "返回办公区")}
        </Link>
      }
    >
      <div className={styles.workbench}>
        <TreePane
          nodes={tree}
          selectedId={selectedId}
          onSelect={(id) => {
            setSelectedId(id);
            setPanelTab("content");
          }}
          footer={
            <TreeFoot
              parts={[
                {
                  key: "rules",
                  label: t("office.tree.footRules", "规则 {{n}} 条", {
                    n: applicableRules.length,
                  }),
                  onClick: () => {
                    setSelectedId("group:rules");
                    setPanelTab("content");
                  },
                },
                {
                  key: "pending",
                  label: t("office.tree.footPending", "待审 {{p}}", {
                    p: applicableRules.filter(
                      (rule) => rule.status === "pending",
                    ).length,
                  }),
                  onClick: () => setPanelTab("approval"),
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
            </div>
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

      <Drawer
        title={subagentDetail?.name?.zh ?? subagentDetail?.name?.en ?? ""}
        open={!!subagentDetail}
        onClose={() => setSubagentDetail(null)}
        width={640}
      >
        {subagentDetail ? (
          <RuleBody
            content={
              subagentDetail.content?.zh ?? subagentDetail.content?.en ?? ""
            }
            expandLabel={t("office.rule.expandBody", "展开全文")}
            collapseLabel={t("office.rule.collapseBody", "收起正文")}
          />
        ) : null}
      </Drawer>
    </PageShell>
  );
}
