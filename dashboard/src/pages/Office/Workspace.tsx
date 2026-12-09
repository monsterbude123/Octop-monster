/**
 * Workspace page — the workspace-directory layer of the office hierarchy.
 *
 * A workspace holds the workspace rules (projected into every project
 * `AGENTS.md`) and the projects themselves. The backend has no workspace
 * entity yet — the workspace is identified by its directory, which is what
 * `scope_key` carries — so the page resolves the workspace through the bots
 * whose workspace root points at it.
 *
 * The page uses the same shape as the office page: a file tree on the left
 * (rules › projects › bots) and the content of the selected node on the
 * right.
 *
 * API (all via request() which already prefixes /api):
 *   GET /office/rules                    → workspace rules (scope=workspace)
 *   GET /office/rules/projections        → projection ledger
 *   GET /agents                          → bots working in this workspace
 *   GET /agents/{id}/workspace/tree      → projects of the workspace directory
 *   GET /agents/{id}/workspace/file      → project AGENTS.md
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router-dom";
import { Alert, Button } from "antd";
import PageShell from "../../layouts/PageShell";
import { EmptyState } from "../../components/EmptyState";
import { ListSkeleton } from "../../components/Skeleton";
import { officeRulesApi } from "../../api/modules/officeRules";
import { workspaceApi } from "../../api/modules/workspace";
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
  buildWorkspaceTree,
  findNode,
  groupProjections,
  nodePath,
  rulesForNode,
  workspaceRulesUnder,
} from "./components/officeTree";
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
  const { t, i18n } = useTranslation();
  const { workspaceId = "" } = useParams<{ workspaceId: string }>();
  const { agents } = useAgent();

  const [rules, setRules] = useState<OfficeRuleSpec[]>([]);
  const [projections, setProjections] = useState<OfficeRuleProjection[]>([]);
  const [projects, setProjects] = useState<WorkspaceProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string>("");
  const [panelTab, setPanelTab] = useState<"content" | "approval">("content");

  const workspaceKey = decodeURIComponent(workspaceId);
  const tRef = useRef(t);
  tRef.current = t;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [allRules, allProjections] = await Promise.all([
        officeRulesApi.list({ scope: "workspace" }).catch((err) => {
          setLoadError(String(err));
          return [] as OfficeRuleSpec[];
        }),
        officeRulesApi.projections().catch((err) => {
          setLoadError(String(err));
          return [] as OfficeRuleProjection[];
        }),
      ]);
      const own = workspaceRulesUnder(workspaceKey, allRules);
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

  const projectionsByRule = useMemo(
    () => groupProjections(projections),
    [projections],
  );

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
        const entries = await workspaceApi.getAgentWorkspaceTree(
          host.agent_id,
          "/",
        );
        const dirs = entries.filter((entry) => entry.is_dir);
        const loaded: WorkspaceProject[] = [];
        for (const dir of dirs) {
          const name =
            dir.path.replace(/\/+$/, "").split("/").pop() ?? dir.path;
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
            .filter((rule) => (agentsMd ?? "").includes(`rule=${rule.rule_id}`))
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

  const tree = useMemo(
    () =>
      buildWorkspaceTree({
        t: tRef.current,
        workspaceKey,
        rules,
        projections,
        projects: projects.map((project) => ({
          name: project.name,
          path: project.path,
          ruleCount: project.projectedRuleIds.length,
        })),
        agents: workspaceAgents,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      workspaceKey,
      rules,
      projections,
      projects,
      workspaceAgents,
      i18n.language,
    ],
  );

  const selectedIdResolved = selectedId || tree[0]?.id || "";
  const selectedNode = useMemo(
    () => findNode(tree, selectedIdResolved),
    [tree, selectedIdResolved],
  );
  const trail = useMemo(
    () => nodePath(tree, selectedIdResolved),
    [tree, selectedIdResolved],
  );

  /**
   * The rules under the selected node — the scope of the approval tab.
   */
  const scopedRules = useMemo(
    () => rulesForNode(selectedNode, rules, workspaceAgents),
    [selectedNode, rules, workspaceAgents],
  );

  const panelBody = (() => {
    if (loading && rules.length === 0) return <ListSkeleton rows={4} />;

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
                  value: (selectedNode.children ?? []).length,
                },
              ]}
            />
          }
        >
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

    if (id.startsWith("rule:")) {
      const ruleId = id.slice("rule:".length);
      const rule = rules.find((item) => item.rule_id === ruleId);
      if (!rule) {
        return (
          <EmptyState
            variant="mascot"
            description={t(
              "office.workspace.rulesEmpty",
              "这个工作区还没有规则",
            )}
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
    if (id.startsWith("proj:")) {
      const path = id.slice("proj:".length);
      const project = projects.find((item) => item.path === path);
      if (!project) {
        return (
          <EmptyState
            variant="mascot"
            description={t(
              "office.workspace.projectsEmpty",
              "工作区目录下没有项目",
            )}
          />
        );
      }
      return (
        <PanelShell
          title={project.name}
          facts={
            <FactGrid
              items={[
                {
                  label: t(
                    "office.workspace.projectRules",
                    "已投影的工作区规则",
                  ),
                  value:
                    project.projectedRuleIds.length === 0
                      ? t("office.projection.none", "未投影")
                      : project.projectedRuleIds
                          .map(
                            (ruleId) =>
                              rules.find((rule) => rule.rule_id === ruleId)
                                ?.title ?? ruleId,
                          )
                          .join(" · "),
                },
                {
                  label: t("office.rule.sourceFile", "来源文件"),
                  value: `${project.path}/AGENTS.md`,
                },
              ]}
            />
          }
        >
          {project.agentsMd ? (
            <RuleBody
              content={project.agentsMd}
              expandLabel={t("office.rule.expandBody", "展开全文")}
              collapseLabel={t("office.rule.collapseBody", "收起正文")}
            />
          ) : (
            <p className={styles.projectMissing}>
              {t("office.workspace.agentsMdMissing", "没有 AGENTS.md")}
              {project.error ? ` · ${project.error}` : ""}
            </p>
          )}
        </PanelShell>
      );
    }
    if (id.startsWith("bot:")) {
      const agentId = id.slice("bot:".length);
      const agent = workspaceAgents.find((item) => item.agent_id === agentId);
      if (!agent) {
        return (
          <EmptyState
            variant="mascot"
            description={t(
              "office.workspace.botsEmpty",
              "没有 bot 绑定到该工作区",
            )}
          />
        );
      }
      return (
        <PanelShell
          title={agent.name}
          facts={
            <FactGrid
              items={[
                {
                  label: t("office.roster.workspace", "办公工作区"),
                  value:
                    agentRootDir(agent) ??
                    t("office.roster.workspaceUnknown", "未绑定工作区"),
                },
              ]}
            />
          }
        >
          <p>
            <Link
              className={styles.officeAgentLink}
              to={`/office/agents/${encodeURIComponent(agentId)}`}
            >
              {t("office.roster.openDetail", "打开这个 bot 的主页")}
            </Link>
          </p>
        </PanelShell>
      );
    }
    if (id.startsWith("scope:")) {
      return (
        <PanelShell
          title={selectedNode.name}
          facts={
            <FactGrid
              items={[
                {
                  label: t("office.panel.itemCount", "条目"),
                  value: (selectedNode.children ?? []).length,
                },
              ]}
            />
          }
        >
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
        </PanelShell>
      );
    }
    // the workspace root
    return (
      <PanelShell
        title={workspaceKey}
        facts={
          <FactGrid
            items={[
              {
                label: t("office.rule.sourceLayer", "来源层"),
                value: scopeLabel("workspace", t),
              },
              {
                label: t("office.workspace.rules", "工作区规则"),
                value: rules.length,
              },
              {
                label: t("office.tree.projects", "项目"),
                value: projects.length,
              },
              {
                label: t("office.tree.bots", "bot"),
                value: workspaceAgents.length,
              },
            ]}
          />
        }
      >
        <p className={styles.officeHint}>
          {t(
            "office.workspace.projectionHint",
            "工作区级规则会带来源标记合段进各项目 AGENTS.md；项目级规则原地读取，不投影。",
          )}
        </p>
      </PanelShell>
    );
  })();

  return (
    <PageShell
      title={t("office.workspace.title", "工作区")}
      subtitle={workspaceKey}
      actions={
        <Link className={styles.officeAgentLink} to="/office">
          {t("office.workspace.back", "返回办公区")}
        </Link>
      }
    >
      <div className={styles.workbench}>
        <TreePane
          nodes={tree}
          selectedId={selectedIdResolved}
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
                    n: rules.length,
                  }),
                  onClick: () => {
                    setSelectedId("group:rules");
                    setPanelTab("content");
                  },
                },
                {
                  key: "pending",
                  label: t("office.tree.footPending", "待审 {{p}}", {
                    p: rules.filter((rule) => rule.status === "pending").length,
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
    </PageShell>
  );
}
