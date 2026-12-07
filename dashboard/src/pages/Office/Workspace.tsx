/**
 * Workspace page — the workspace-directory layer of the office hierarchy.
 *
 * A workspace holds the workspace rules (projected into every project
 * ``AGENTS.md``) and the projects themselves. The backend has no workspace
 * entity yet — the workspace is identified by its directory, which is what
 * ``scope_key`` carries — so the page resolves the workspace through the bots
 * whose workspace root points at it.
 *
 * API (all via request() which already prefixes /api):
 *   GET /office/rules                    → workspace rules (scope=workspace)
 *   GET /office/rules/projections        → projection ledger
 *   GET /agents                          → bots working in this workspace
 *   GET /agents/{id}/workspace/tree      → projects of the workspace directory
 *   GET /agents/{id}/workspace/file      → project AGENTS.md
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router-dom";
import { Empty, Skeleton, Tag } from "antd";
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
import { officeRulesApi } from "../../api/modules/officeRules";
import { workspaceApi } from "../../api/modules/workspace";
import type {
  OfficeRuleProjection,
  OfficeRuleSpec,
} from "../../api/types/officeRules";
import { useAgent } from "../../context/AgentContext";
import RuleCard from "./components/RuleCard";
import { agentRootDir } from "./components/effectiveBaseline";
import { scopeLabel } from "./components/labels";
import styles from "./index.module.less";

interface WorkspaceProject {
  name: string;
  path: string;
  agentsMd: string | null;
  /** Rule ids projected into this project's AGENTS.md. */
  projectedRuleIds: string[];
  error?: string;
}

function normalize(value: string): string {
  return value.replace(/\\/g, "/").replace(/\/+$/, "");
}

export default function OfficeWorkspacePage() {
  const { t } = useTranslation();
  const { workspaceId = "" } = useParams<{ workspaceId: string }>();
  const { agents } = useAgent();

  const [rules, setRules] = useState<OfficeRuleSpec[]>([]);
  const [projections, setProjections] = useState<OfficeRuleProjection[]>([]);
  const [projects, setProjects] = useState<WorkspaceProject[]>([]);
  const [loading, setLoading] = useState(true);

  const workspaceKey = decodeURIComponent(workspaceId);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [allRules, allProjections] = await Promise.all([
        officeRulesApi.list({ scope: "workspace" }).catch(() => [] as OfficeRuleSpec[]),
        officeRulesApi.projections().catch(() => [] as OfficeRuleProjection[]),
      ]);
      const own = allRules.filter(
        (rule) => normalize(rule.scope_key) === normalize(workspaceKey),
      );
      setRules(own);
      setProjections(
        allProjections.filter((projection) =>
          own.some((rule) => rule.rule_id === projection.rule_id),
        ),
      );
    } finally {
      setLoading(false);
    }
  }, [workspaceKey]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Bots whose workspace root is this workspace directory. */
  const workspaceAgents = useMemo(() => {
    const target = normalize(workspaceKey);
    return agents.filter((agent) => {
      const root = agentRootDir(agent);
      return root ? normalize(root) === target : false;
    });
  }, [agents, workspaceKey]);

  const projectionsByRule = useMemo(() => {
    const map = new Map<string, OfficeRuleProjection[]>();
    for (const projection of projections) {
      const list = map.get(projection.rule_id) ?? [];
      list.push(projection);
      map.set(projection.rule_id, list);
    }
    return map;
  }, [projections]);

  /** Read the projects (directories) of the workspace and their AGENTS.md. */
  useEffect(() => {
    const host = workspaceAgents[0];
    if (!host) {
      setProjects([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const entries = await workspaceApi.getAgentWorkspaceTree(host.agent_id, "/");
        const dirs = entries.filter((entry) => entry.is_dir);
        const loaded: WorkspaceProject[] = [];
        for (const dir of dirs) {
          const name = dir.path.replace(/\/+$/, "").split("/").pop() ?? dir.path;
          let agentsMd: string | null = null;
          let error: string | undefined;
          try {
            const file = await workspaceApi.readWorkspaceFile(
              host.agent_id,
              `${dir.path}/AGENTS.md`,
            );
            agentsMd = file.content;
          } catch (e) {
            error = (e as Error).message;
          }
          const projectedRuleIds = rules
            .filter((rule) =>
              (agentsMd ?? "").includes(`rule=${rule.rule_id}`),
            )
            .map((rule) => rule.rule_id);
          loaded.push({
            name,
            path: dir.path,
            agentsMd,
            projectedRuleIds,
            error,
          });
        }
        if (!cancelled) setProjects(loaded);
      } catch {
        if (!cancelled) setProjects([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [workspaceAgents, rules]);

  return (
    <PageShell
      title={t("office.workspace.title", "工作区")}
      subtitle={workspaceKey}
      actions={
        <Link
          className={styles.officeAgentLink}
          to="/office"
        >
          {t("office.workspace.back", "返回办公区")}
        </Link>
      }
    >
      <div className={styles.officeBody}>
        {/* 工作区规则 */}
        <section className={styles.officeSection}>
          <h2 className={styles.officeSectionTitle}>
            {t("office.workspace.rules", "工作区规则")}
          </h2>
          {loading && rules.length === 0 ? (
            <Skeleton active />
          ) : rules.length === 0 ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={t("office.workspace.rulesEmpty", "这个工作区还没有规则")}
            />
          ) : (
            <div className={styles.ruleList}>
              {rules.map((rule) => (
                <RuleCard
                  key={rule.rule_id}
                  rule={rule}
                  projections={projectionsByRule.get(rule.rule_id) ?? []}
                />
              ))}
            </div>
          )}
        </section>

        {/* 在此办公的 bot */}
        <section className={styles.officeSection}>
          <h2 className={styles.officeSectionTitle}>
            {t("office.workspace.bots", "在此办公的 bot")}
          </h2>
          {workspaceAgents.length === 0 ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={t("office.workspace.botsEmpty", "没有 bot 绑定到该工作区")}
            />
          ) : (
            <OctopCardGrid className={styles.officeGrid}>
              {workspaceAgents.map((agent) => (
                <OctopCard key={agent.agent_id}>
                  <OctopCardHeader centered>
                    <OctopCardTitleBlock>
                      <OctopCardNameRow>
                        <OctopCardName>{agent.name}</OctopCardName>
                        <Link
                          className={styles.officeAgentLink}
                          to={`/office/agents/${encodeURIComponent(agent.agent_id)}`}
                        >
                          {t("office.roster.open", "进入")}
                        </Link>
                      </OctopCardNameRow>
                    </OctopCardTitleBlock>
                  </OctopCardHeader>
                  <OctopCardDesc compact>
                    <div className={styles.identityFacts}>
                      <span>
                        <span className={styles.ruleFactLabel}>
                          {t("office.roster.workspace", "办公工作区")}
                        </span>
                        {agentRootDir(agent) ??
                          t("office.roster.workspaceUnknown", "未绑定工作区")}
                      </span>
                    </div>
                  </OctopCardDesc>
                </OctopCard>
              ))}
            </OctopCardGrid>
          )}
        </section>

        {/* 项目 */}
        <section className={styles.officeSection}>
          <h2 className={styles.officeSectionTitle}>
            {t("office.workspace.projects", "项目")}
          </h2>
          {projects.length === 0 ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={t("office.workspace.projectsEmpty", "工作区目录下没有项目")}
            />
          ) : (
            <div className={styles.projectList}>
              {projects.map((project) => (
                <OctopCard key={project.path} className={styles.projectCard}>
                  <OctopCardHeader centered>
                    <OctopCardTitleBlock>
                      <OctopCardNameRow>
                        <OctopCardName>{project.name}</OctopCardName>
                      </OctopCardNameRow>
                    </OctopCardTitleBlock>
                  </OctopCardHeader>
                  <OctopCardDesc compact>
                    <div className={styles.identityFacts}>
                      <span>
                        <span className={styles.ruleFactLabel}>
                          {t("office.workspace.projectRules", "已投影的工作区规则")}
                        </span>
                        {project.projectedRuleIds.length === 0
                          ? t("office.projection.none", "未投影")
                          : project.projectedRuleIds
                              .map(
                                (ruleId) =>
                                  rules.find((rule) => rule.rule_id === ruleId)
                                    ?.title ?? ruleId,
                              )
                              .join(" · ")}
                      </span>
                    </div>
                  </OctopCardDesc>
                  {project.agentsMd ? (
                    <pre className={styles.ruleContent}>{project.agentsMd}</pre>
                  ) : (
                    <p className={styles.projectMissing}>
                      {t("office.workspace.agentsMdMissing", "没有 AGENTS.md")}
                      {project.error ? ` · ${project.error}` : ""}
                    </p>
                  )}
                </OctopCard>
              ))}
            </div>
          )}
        </section>

        {/* 层级提示 */}
        <section className={styles.officeSection}>
          <p className={styles.officeHint}>
            {t("office.workspace.scopeHint", "工作区规则的来源层")}：
            {scopeLabel("workspace", t)}
          </p>
          <p className={styles.officeHint}>
            <Tag color="cyan">{scopeLabel("workspace", t)}</Tag>
            {t(
              "office.workspace.projectionHint",
              "工作区级规则会带来源标记合段进各项目 AGENTS.md；项目级规则原地读取，不投影。",
            )}
          </p>
        </section>
      </div>
    </PageShell>
  );
}
