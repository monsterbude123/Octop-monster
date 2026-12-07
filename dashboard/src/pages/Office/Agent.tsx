/**
 * Agent page — the bot layer of the office hierarchy.
 *
 * Shows what one bot is: its persona (SOUL + One job / Anti-jobs), its own
 * skills, its sub-agent tree, its working experience (trajectory + memory +
 * file changes) and what it is working on (projects + turns).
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
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router-dom";
import { Drawer, Empty, Skeleton, Tag } from "antd";
import PageShell from "../../layouts/PageShell";
import {
  OctopCard,
  OctopCardDesc,
  OctopCardGrid,
  OctopCardHeader,
  OctopCardName,
  OctopCardNameRow,
  OctopCardTitleBlock,
} from "../../components/OctopCard/OctopCard";
import { request } from "../../api/request";
import { workspaceApi } from "../../api/modules/workspace";
import { gitApi, type GitStatus } from "../../api/modules/git";
import { memoryDashboardApi, type StatsCounts } from "../../api/modules/memoryDashboard";
import { octopThreadsApi, type OctopThread } from "../../api/modules/octopThreads";
import { trajectoryApi, type TrajectoryEvent } from "../../api/modules/trajectory";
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
import { agentRootDir } from "./components/effectiveBaseline";
import styles from "./index.module.less";

interface SkillSummary {
  slug?: string;
  name: string;
  description?: string;
  kind?: string;
  enabled?: boolean;
}

export default function OfficeAgentPage() {
  const { t } = useTranslation();
  const { agentId = "" } = useParams<{ agentId: string }>();
  const { agents } = useAgent();

  const [soul, setSoul] = useState<string | null>(null);
  const [identity, setIdentity] = useState<string | null>(null);
  const [skills, setSkills] = useState<SkillSummary[]>([]);
  const [subagents, setSubagents] = useState<AgentSubagentSummary[]>([]);
  const [subagentDetail, setSubagentDetail] = useState<SubagentCatalogDetail | null>(
    null,
  );
  const [threads, setThreads] = useState<OctopThread[]>([]);
  const [events, setEvents] = useState<TrajectoryEvent[]>([]);
  const [memory, setMemory] = useState<StatsCounts | null>(null);
  const [git, setGit] = useState<GitStatus | null>(null);
  const [rules, setRules] = useState<OfficeRuleSpec[]>([]);
  const [projections, setProjections] = useState<OfficeRuleProjection[]>([]);
  const [loading, setLoading] = useState(true);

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
      const [soulText, identityText, skillList, subagentList, threadList, counts, status] =
        await Promise.all([
          readFile("SOUL.md"),
          readFile("IDENTITY.md"),
          request<SkillSummary[]>(`/agents/${encodeURIComponent(agentId)}/skills`).catch(
            () => [] as SkillSummary[],
          ),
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
      const detail = await getSubagentCatalogItem(slug, agentId).catch(() => null);
      setSubagentDetail(detail);
    },
    [agentId],
  );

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
      <div className={styles.officeBody}>
        {loading ? <Skeleton active /> : null}

        {/* 人格与职责 */}
        <section className={styles.officeSection}>
          <h2 className={styles.officeSectionTitle}>
            {t("office.agent.rules", "适用规则")}
          </h2>
          {rules.length === 0 ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={t("office.agent.noRules", "没有适用规则")}
            />
          ) : (
            <div className={styles.ruleList}>
              {rules.map((rule) => (
                <RuleCard
                  key={rule.rule_id}
                  rule={rule}
                  projections={
                    projections.filter((p) => p.rule_id === rule.rule_id)
                  }
                />
              ))}
            </div>
          )}
        </section>

        {/* 人格与职责 */}
        <section className={styles.officeSection}>
          <h2 className={styles.officeSectionTitle}>
            {t("office.agent.persona", "人格与职责")}
          </h2>
          <div className={styles.officeTwoColumns}>
            <OctopCard className={styles.projectCard}>
              <OctopCardHeader centered>
                <OctopCardTitleBlock>
                  <OctopCardNameRow>
                    <OctopCardName>{t("office.agent.soul", "SOUL")}</OctopCardName>
                  </OctopCardNameRow>
                </OctopCardTitleBlock>
              </OctopCardHeader>
              <OctopCardDesc compact>
                <span className={styles.ruleFactLabel}>
                  {t("office.agent.sourceFile", "来源文件")} SOUL.md
                </span>
              </OctopCardDesc>
              {soul ? (
                <pre className={styles.ruleContent}>{soul}</pre>
              ) : (
                <p className={styles.projectMissing}>
                  {t("office.agent.noSoul", "没有读到 SOUL.md")}
                </p>
              )}
            </OctopCard>
            <OctopCard className={styles.projectCard}>
              <OctopCardHeader centered>
                <OctopCardTitleBlock>
                  <OctopCardNameRow>
                    <OctopCardName>
                      {t("office.agent.identity", "One job / Anti-jobs")}
                    </OctopCardName>
                  </OctopCardNameRow>
                </OctopCardTitleBlock>
              </OctopCardHeader>
              <OctopCardDesc compact>
                <span className={styles.ruleFactLabel}>
                  {t("office.agent.sourceFile", "来源文件")} IDENTITY.md
                </span>
              </OctopCardDesc>
              {identity ? (
                <pre className={styles.ruleContent}>{identity}</pre>
              ) : (
                <p className={styles.projectMissing}>
                  {t("office.agent.noIdentity", "没有读到 IDENTITY.md")}
                </p>
              )}
            </OctopCard>
          </div>
        </section>

        {/* 自己的 skills */}
        <section className={styles.officeSection}>
          <h2 className={styles.officeSectionTitle}>
            {t("office.agent.skills", "自己的 skills")}
          </h2>
          {skills.length === 0 ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={t("office.agent.noSkills", "还没有 skills")}
            />
          ) : (
            <OctopCardGrid className={styles.officeGrid}>
              {skills.map((skill) => (
                <OctopCard key={skill.slug ?? skill.name}>
                  <OctopCardHeader centered>
                    <OctopCardTitleBlock>
                      <OctopCardNameRow>
                        <OctopCardName>{skill.name}</OctopCardName>
                      </OctopCardNameRow>
                    </OctopCardTitleBlock>
                  </OctopCardHeader>
                  <OctopCardDesc compact>
                    <span className={styles.ruleFactLabel}>
                      {t("office.agent.sourceLayer", "来源层")} {t("office.agent.own", "bot 级")}
                    </span>
                    {skill.description ? ` · ${skill.description}` : ""}
                  </OctopCardDesc>
                </OctopCard>
              ))}
            </OctopCardGrid>
          )}
        </section>

        {/* 代理 Agent 树 */}
        <section className={styles.officeSection}>
          <h2 className={styles.officeSectionTitle}>
            {t("office.agent.subagents", "代理 Agent 树")}
          </h2>
          {subagents.length === 0 ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={t("office.agent.noSubagents", "还没有子智能体")}
            />
          ) : (
            <ul className={styles.subagentTree}>
              {subagents.map((sub) => (
                <li key={sub.slug} className={styles.subagentNode}>
                  <button
                    type="button"
                    className={styles.subagentButton}
                    onClick={() => void openSubagent(sub.slug)}
                  >
                    <span className={styles.pendingTitle}>{sub.name}</span>
                    <span className={styles.pendingMeta}>
                      <Tag color="default">{sub.slug}</Tag>
                    </span>
                  </button>
                  {sub.description ? (
                    <span className={styles.subagentDesc}>{sub.description}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* 工作经验 */}
        <section className={styles.officeSection}>
          <h2 className={styles.officeSectionTitle}>
            {t("office.agent.experience", "工作经验")}
          </h2>
          <div className={styles.officeThreeColumns}>
            <OctopCard className={styles.projectCard}>
              <OctopCardHeader centered>
                <OctopCardTitleBlock>
                  <OctopCardNameRow>
                    <OctopCardName>{t("office.agent.trajectory", "轨迹")}</OctopCardName>
                  </OctopCardNameRow>
                </OctopCardTitleBlock>
              </OctopCardHeader>
              <OctopCardDesc compact>
                <span className={styles.ruleFactLabel}>
                  {t("office.agent.events", "事件数")} {events.length}
                </span>
                {events.length > 0 ? (
                  <ul className={styles.experienceList}>
                    {events.slice(-5).map((event) => (
                      <li key={event.event_id}>{event.summary || event.kind}</li>
                    ))}
                  </ul>
                ) : (
                  <span className={styles.projectMissing}>
                    {t("office.agent.noData", "暂无数据")}
                  </span>
                )}
              </OctopCardDesc>
            </OctopCard>
            <OctopCard className={styles.projectCard}>
              <OctopCardHeader centered>
                <OctopCardTitleBlock>
                  <OctopCardNameRow>
                    <OctopCardName>{t("office.agent.memory", "记忆")}</OctopCardName>
                  </OctopCardNameRow>
                </OctopCardTitleBlock>
              </OctopCardHeader>
              <OctopCardDesc compact>
                {memory ? (
                  <div className={styles.identityFacts}>
                    <span>
                      <span className={styles.ruleFactLabel}>atoms</span>
                      {memory.atoms}
                    </span>
                    <span>
                      <span className={styles.ruleFactLabel}>entities</span>
                      {memory.entities}
                    </span>
                    <span>
                      <span className={styles.ruleFactLabel}>episodes</span>
                      {memory.episodes}
                    </span>
                  </div>
                ) : (
                  <span className={styles.projectMissing}>
                    {t("office.agent.noData", "暂无数据")}
                  </span>
                )}
              </OctopCardDesc>
            </OctopCard>
            <OctopCard className={styles.projectCard}>
              <OctopCardHeader centered>
                <OctopCardTitleBlock>
                  <OctopCardNameRow>
                    <OctopCardName>{t("office.agent.changes", "文件改动")}</OctopCardName>
                  </OctopCardNameRow>
                </OctopCardTitleBlock>
              </OctopCardHeader>
              <OctopCardDesc compact>
                {git && git.files && git.files.length > 0 ? (
                  <ul className={styles.experienceList}>
                    {git.files.slice(0, 8).map((file) => (
                      <li key={file.path}>{file.path}</li>
                    ))}
                  </ul>
                ) : (
                  <span className={styles.projectMissing}>
                    {t("office.agent.noChanges", "没有改动")}
                  </span>
                )}
              </OctopCardDesc>
            </OctopCard>
          </div>
        </section>

        {/* 工作内容 */}
        <section className={styles.officeSection}>
          <h2 className={styles.officeSectionTitle}>
            {t("office.agent.work", "工作内容")}
          </h2>
          <OctopCard className={styles.projectCard}>
            <OctopCardDesc compact>
              <div className={styles.identityFacts}>
                <span>
                  <span className={styles.ruleFactLabel}>
                    {t("office.agent.workspace", "办公工作区")}
                  </span>
                  {agentRootDir(agent ?? agents[0]) ??
                    t("office.roster.workspaceUnknown", "未绑定工作区")}
                </span>
                <span>
                  <span className={styles.ruleFactLabel}>
                    {t("office.agent.threads", "回合")}
                  </span>
                  {threads.length}
                </span>
              </div>
              {threads.length > 0 ? (
                <ul className={styles.experienceList}>
                  {threads.slice(0, 10).map((thread) => (
                    <li key={thread.thread_id}>
                      {thread.title ?? thread.thread_id}
                    </li>
                  ))}
                </ul>
              ) : (
                <span className={styles.projectMissing}>
                  {t("office.agent.noThreads", "还没有回合")}
                </span>
              )}
            </OctopCardDesc>
          </OctopCard>
        </section>
      </div>

      <Drawer
        title={subagentDetail?.name?.zh ?? subagentDetail?.name?.en ?? ""}
        open={!!subagentDetail}
        onClose={() => setSubagentDetail(null)}
        width={640}
      >
        {subagentDetail ? (
          <pre className={styles.ruleContent}>
            {subagentDetail.content?.zh ?? subagentDetail.content?.en ?? ""}
          </pre>
        ) : null}
      </Drawer>
    </PageShell>
  );
}
