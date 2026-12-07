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
import { Drawer, Input } from "antd";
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
import RuleCard from "./components/RuleCard";
import RuleBody from "./components/RuleBody";
import RuleTree from "./components/RuleTree";
import FactGrid from "./components/FactGrid";
import { agentRootDir } from "./components/effectiveBaseline";
import {
  buildAgentTree,
  findNode,
  groupProjections,
  nodePath,
} from "./components/officeTree";
import styles from "./index.module.less";

interface SkillSummary {
  slug?: string;
  name: string;
  description?: string;
  kind?: string;
  enabled?: boolean;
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
  const [selectedId, setSelectedId] = useState<string>("agent");
  const [query, setQuery] = useState("");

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
        ).catch(() => [] as SkillSummary[]),
        listAgentSubagents(agentId).catch(() => [] as AgentSubagentSummary[]),
        octopThreadsApi.list(agentId, 20).catch(() => [] as OctopThread[]),
        memoryDashboardApi.statsCounts(agentId).catch(() => null),
        gitApi.status(agentId).catch(() => null),
      ]);
      setSoul(soulText);
      setIdentity(identityText);
      setSkills(skillList);
      setSubagents(subagentList);
      setThreads(threadList);
      setMemory(counts);
      setGit(status);

      // 适用规则：办公区级（对每个 bot 生效）+ 本 bot 级。
      const [allRules, allProjections] = await Promise.all([
        officeRulesApi.list().catch(() => [] as OfficeRuleSpec[]),
        officeRulesApi.projections().catch(() => [] as OfficeRuleProjection[]),
      ]);
      const applicable = allRules.filter(
        (rule) =>
          rule.scope === "office" ||
          (rule.scope === "agent" && rule.scope_key === agentId),
      );
      setRules(applicable);
      setProjections(
        allProjections.filter((projection) =>
          applicable.some((rule) => rule.rule_id === projection.rule_id),
        ),
      );

      const latest = threadList[0];
      if (latest?.thread_id) {
        const history = await trajectoryApi
          .history(agentId, latest.thread_id, { limit: 50 })
          .catch(() => null);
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

  const projectionsByRule = useMemo(
    () => groupProjections(projections),
    [projections],
  );

  const tree = useMemo(
    () =>
      buildAgentTree({
        t: tRef.current,
        agentName: agent?.name ?? agentId,
        rules,
        projections,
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
      rules,
      projections,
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

  const panelBody = (() => {
    if (loading && rules.length === 0) return <ListSkeleton rows={4} />;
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
    if (id === "file:SOUL.md") {
      return soul ? (
        <div className={styles.panelSection}>
          <h3 className={styles.panelSectionTitle}>
            {t("office.agent.soul", "SOUL")}
          </h3>
          <RuleBody
            content={soul}
            expandLabel={t("office.rule.expandBody", "展开全文")}
            collapseLabel={t("office.rule.collapseBody", "收起正文")}
          />
        </div>
      ) : (
        <EmptyState
          variant="mascot"
          description={t("office.agent.noSoul", "没有读到 SOUL.md")}
        />
      );
    }
    if (id === "file:IDENTITY.md") {
      return identity ? (
        <div className={styles.panelSection}>
          <h3 className={styles.panelSectionTitle}>
            {t("office.agent.identity", "One job / Anti-jobs")}
          </h3>
          <RuleBody
            content={identity}
            expandLabel={t("office.rule.expandBody", "展开全文")}
            collapseLabel={t("office.rule.collapseBody", "收起正文")}
          />
        </div>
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
        <div className={styles.panelSection}>
          <h3 className={styles.panelSectionTitle}>{skill.name}</h3>
          <FactGrid
            items={[
              { label: "slug", value: skill.slug ?? "-" },
              {
                label: t("office.agent.sourceLayer", "来源层"),
                value: t("office.agent.own", "bot 级"),
              },
              {
                label: t("office.agent.description", "说明"),
                value: skill.description ?? "-",
              },
            ]}
          />
        </div>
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
        <div className={styles.panelSection}>
          <h3 className={styles.panelSectionTitle}>{sub.name}</h3>
          <FactGrid items={[{ label: "slug", value: sub.slug }]} />
          {sub.description ? (
            <p className={styles.subagentDesc}>{sub.description}</p>
          ) : null}
          <button
            type="button"
            className={styles.panelLink}
            onClick={() => void openSubagent(sub.slug)}
          >
            {t("office.agent.drillDown", "下钻")}
          </button>
        </div>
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
        <div className={styles.panelSection}>
          <h3 className={styles.panelSectionTitle}>
            {t("office.agent.trajectory", "轨迹")}
          </h3>
          <ul className={styles.experienceList}>
            {events.slice(-5).map((event) => (
              <li key={event.event_id}>{event.summary || event.kind}</li>
            ))}
          </ul>
        </div>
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
        <div className={styles.panelSection}>
          <h3 className={styles.panelSectionTitle}>
            {t("office.agent.memory", "记忆")}
          </h3>
          <FactGrid
            items={[
              { label: "atoms", value: memory.atoms },
              { label: "entities", value: memory.entities },
              { label: "episodes", value: memory.episodes },
            ]}
          />
        </div>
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
        <div className={styles.panelSection}>
          <h3 className={styles.panelSectionTitle}>
            {t("office.agent.changes", "文件改动")}
          </h3>
          <ul className={styles.experienceList}>
            {files.slice(0, 8).map((file) => (
              <li key={file.path}>{file.path}</li>
            ))}
          </ul>
        </div>
      );
    }
    // the bot root
    return (
      <div className={styles.panelSection}>
        <h3 className={styles.panelSectionTitle}>
          {agent?.name ?? t("office.agent.title", "bot")}
        </h3>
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
            {
              label: t("office.agent.skills", "自己的 skills"),
              value: skills.length,
            },
          ]}
        />
        {threads.length > 0 ? (
          <>
            <h3 className={styles.panelSectionTitle}>
              {t("office.agent.work", "工作内容")}
            </h3>
            <ul className={styles.experienceList}>
              {threads.slice(0, 10).map((thread) => (
                <li key={thread.thread_id}>
                  {thread.title ?? thread.thread_id}
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </div>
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
          </div>
          <div className={styles.treeBody}>
            <RuleTree
              nodes={tree}
              selectedId={selectedId}
              onSelect={setSelectedId}
              query={query}
              ariaLabel={t("office.tree.title", "规则树")}
            />
          </div>
          <div className={styles.treeFoot}>
            {t(
              "office.tree.counts",
              "规则 {{n}} 条 · 待审 {{p}} · 异常落点 {{a}}",
              {
                n: rules.length,
                p: rules.filter((rule) => rule.status === "pending").length,
                a: projections.filter((p) => p.state !== "applied").length,
              },
            )}
          </div>
        </section>

        <section className={styles.panelPane}>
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
