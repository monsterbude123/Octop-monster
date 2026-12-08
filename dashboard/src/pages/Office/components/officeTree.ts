/**
 * officeTree — builds the file tree of the three office layers.
 *
 * The tree is the shape of the data, not a decoration: the rules live in
 * files, the workspaces are directories and the bots are the leaves. Every
 * node carries the id of the thing it stands for, so the panel can resolve
 * it back to the record (`rule:<rule_id>`, `ws:<path>`, `bot:<agent_id>` …).
 */
import type { OfficeHealthLike } from "./treeTypes";
import type { TreeNode } from "./RuleTree";
import type {
  OfficeProjectionState,
  OfficeRuleProjection,
  OfficeRuleScope,
  OfficeRuleSpec,
} from "../../../api/types/officeRules";
import type { SkillPackage } from "../../../api/types/skillPackage";
import type { OctopAgent } from "../../../context/AgentContext";
import { agentRootDir } from "./effectiveBaseline";
import { scopeLabel, worstProjectionState } from "./labels";

type Translate = (key: string, fallback: string) => string;

/**
 * "12 条" — the number plus a translated unit. The office tree builders only
 * need a noun, so the unit is translated separately and the count is
 * concatenated (no interpolation helper needed).
 */
function withUnit(
  t: Translate,
  unitKey: string,
  fallback: string,
  n: number,
): string {
  return `${n} ${t(unitKey, fallback)}`;
}

export const OFFICE_SCOPES: OfficeRuleScope[] = [
  "office",
  "workspace",
  "project",
  "agent",
];

/** Group the projection ledger rows by the rule they belong to. */
export function groupProjections(
  projections: OfficeRuleProjection[],
): Map<string, OfficeRuleProjection[]> {
  const map = new Map<string, OfficeRuleProjection[]>();
  for (const projection of projections) {
    const list = map.get(projection.rule_id) ?? [];
    list.push(projection);
    map.set(projection.rule_id, list);
  }
  return map;
}

/** Tone of a rule node — the worst thing that happened to it. */
export function ruleTone(
  rule: OfficeRuleSpec,
  projections: OfficeRuleProjection[],
): "ok" | "warn" | "bad" | "plain" {
  if (rule.status === "rejected") return "bad";
  if (rule.status === "pending") return "warn";
  if (rule.status === "draft") return "plain";
  const worst: OfficeProjectionState | "none" = worstProjectionState(
    projections.map((p) => p.state),
  );
  if (worst === "conflict" || worst === "failed") return "bad";
  if (worst === "stale") return "warn";
  return "ok";
}

function ruleNode(
  rule: OfficeRuleSpec,
  projections: OfficeRuleProjection[],
  t: Translate,
): TreeNode {
  return {
    id: `rule:${rule.rule_id}`,
    name: rule.title || t("office.rule.untitled", "未命名规范"),
    kind: "rule",
    meta: `v${rule.version}`,
    tone: ruleTone(rule, projections),
    children: [],
  };
}

/** Workspaces the bots work in, derived from their workspace root. */
export function workspaceNames(
  agents: OctopAgent[],
): { path: string; name: string; agents: OctopAgent[] }[] {
  const map = new Map<string, OctopAgent[]>();
  for (const agent of agents) {
    const root = agentRootDir(agent);
    if (!root) continue;
    const list = map.get(root) ?? [];
    list.push(agent);
    map.set(root, list);
  }
  return [...map.entries()]
    .map(([path, list]) => ({
      path,
      name:
        path.replace(/\\/g, "/").replace(/\/+$/, "").split("/").pop() || path,
      agents: list,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export interface OfficeTreeInput {
  t: Translate;
  health: OfficeHealthLike | null;
  rules: OfficeRuleSpec[];
  projections: OfficeRuleProjection[];
  packages: SkillPackage[];
  agents: OctopAgent[];
}

/** The office tree — instance › rules › workspaces › skills › bots. */
export function buildOfficeTree({
  t,
  health,
  rules,
  projections,
  packages,
  agents,
}: OfficeTreeInput): TreeNode[] {
  const byRule = groupProjections(projections);

  const scopeNodes = OFFICE_SCOPES.map((scope) => {
    const own = rules.filter((rule) => rule.scope === scope);
    return {
      id: `scope:${scope}`,
      name: scopeLabel(scope, t),
      kind: "dir" as const,
      meta: withUnit(t, "office.tree.unitRules", "条", own.length),
      children: own.map((rule) =>
        ruleNode(rule, byRule.get(rule.rule_id) ?? [], t),
      ),
    };
  }).filter((node) => node.children.length > 0);

  const workspaces = workspaceNames(agents);
  const workspaceNodes = workspaces.map((workspace) => ({
    id: `ws:${workspace.path}`,
    name: workspace.name,
    kind: "dir" as const,
    meta: withUnit(
      t,
      "office.tree.unitBots",
      "个 bot",
      workspace.agents.length,
    ),
    children: [] as TreeNode[],
  }));

  const skillNodes = packages.map((pkg) => ({
    id: `pkg:${pkg.id}`,
    name: pkg.name,
    kind: "file" as const,
    meta: withUnit(t, "office.tree.unitSkills", "个 skill", pkg.skill_count),
    children: [] as TreeNode[],
  }));

  const botNodes = agents.map((agent) => ({
    id: `bot:${agent.agent_id}`,
    name: agent.name,
    kind: "bot" as const,
    meta:
      agentRootDir(agent) ??
      t("office.roster.workspaceUnknown", "未绑定工作区"),
    children: [] as TreeNode[],
  }));

  const root: TreeNode = {
    id: "office",
    name: t("office.title", "办公区"),
    kind: "root",
    meta: health?.ok
      ? t("office.identity.ok", "运行中")
      : t("office.identity.unknown", "未知"),
    children: [
      {
        id: "group:rules",
        name: t("office.tree.rules", "规则"),
        kind: "dir",
        meta: withUnit(t, "office.tree.unitRules", "条", rules.length),
        children: scopeNodes,
      },
      {
        id: "group:workspaces",
        name: t("office.tree.workspaces", "工作区"),
        kind: "dir",
        meta: withUnit(t, "office.tree.unitItems", "个", workspaceNodes.length),
        children: workspaceNodes,
      },
      {
        id: "group:skills",
        name: t("office.tree.skills", "skills"),
        kind: "dir",
        meta: withUnit(t, "office.tree.unitItems", "个", skillNodes.length),
        children: skillNodes,
      },
      {
        id: "group:bots",
        name: t("office.tree.bots", "bot"),
        kind: "dir",
        meta: withUnit(t, "office.tree.unitItems", "个", botNodes.length),
        children: botNodes,
      },
    ],
  };

  return [root];
}

export interface WorkspaceTreeInput {
  t: Translate;
  workspaceKey: string;
  rules: OfficeRuleSpec[];
  projections: OfficeRuleProjection[];
  projects: { name: string; path: string; ruleCount: number }[];
  agents: OctopAgent[];
}

/** The workspace tree — workspace › rules › projects › bots. */
export function buildWorkspaceTree({
  t,
  workspaceKey,
  rules,
  projections,
  projects,
  agents,
}: WorkspaceTreeInput): TreeNode[] {
  const byRule = groupProjections(projections);
  const root: TreeNode = {
    id: `workspace:${workspaceKey}`,
    name: workspaceKey,
    kind: "root",
    meta: t("office.workspace.title", "工作区"),
    children: [
      {
        id: "group:rules",
        name: t("office.tree.rules", "规则"),
        kind: "dir",
        meta: withUnit(t, "office.tree.unitRules", "条", rules.length),
        children: rules.map((rule) =>
          ruleNode(rule, byRule.get(rule.rule_id) ?? [], t),
        ),
      },
      {
        id: "group:projects",
        name: t("office.tree.projects", "项目"),
        kind: "dir",
        meta: withUnit(t, "office.tree.unitItems", "个", projects.length),
        children: projects.map((project) => ({
          id: `proj:${project.path}`,
          name: project.name,
          kind: "dir" as const,
          meta: withUnit(t, "office.tree.unitRules", "条", project.ruleCount),
          children: [] as TreeNode[],
        })),
      },
      {
        id: "group:bots",
        name: t("office.tree.bots", "bot"),
        kind: "dir",
        meta: withUnit(t, "office.tree.unitItems", "个", agents.length),
        children: agents.map((agent) => ({
          id: `bot:${agent.agent_id}`,
          name: agent.name,
          kind: "bot" as const,
          meta:
            agentRootDir(agent) ??
            t("office.roster.workspaceUnknown", "未绑定工作区"),
          children: [] as TreeNode[],
        })),
      },
    ],
  };
  return [root];
}

export interface AgentTreeInput {
  t: Translate;
  agentName: string;
  rules: OfficeRuleSpec[];
  projections: OfficeRuleProjection[];
  skills: { name: string; slug?: string }[];
  subagents: { slug: string; name: string }[];
  hasSoul: boolean;
  hasIdentity: boolean;
  eventCount: number;
  memoryCount: number;
  changeCount: number;
}

/** The bot tree — bot › rules › persona › skills › sub-agents › experience. */
export function buildAgentTree({
  t,
  agentName,
  rules,
  projections,
  skills,
  subagents,
  hasSoul,
  hasIdentity,
  eventCount,
  memoryCount,
  changeCount,
}: AgentTreeInput): TreeNode[] {
  const byRule = groupProjections(projections);
  const root: TreeNode = {
    id: "agent",
    name: agentName,
    kind: "root",
    meta: t("office.agent.title", "bot"),
    children: [
      {
        id: "group:rules",
        name: t("office.tree.rules", "规则"),
        kind: "dir",
        meta: withUnit(t, "office.tree.unitRules", "条", rules.length),
        children: rules.map((rule) =>
          ruleNode(rule, byRule.get(rule.rule_id) ?? [], t),
        ),
      },
      {
        id: "group:persona",
        name: t("office.agent.persona", "人格与职责"),
        kind: "dir",
        meta: "",
        children: [
          {
            id: "file:SOUL.md",
            name: "SOUL.md",
            kind: "file",
            meta: hasSoul ? "" : t("office.agent.noSoul", "没有读到 SOUL.md"),
            children: [],
          },
          {
            id: "file:IDENTITY.md",
            name: "IDENTITY.md",
            kind: "file",
            meta: hasIdentity
              ? ""
              : t("office.agent.noIdentity", "没有读到 IDENTITY.md"),
            children: [],
          },
        ],
      },
      {
        id: "group:skills",
        name: t("office.agent.skills", "自己的 skills"),
        kind: "dir",
        meta: withUnit(t, "office.tree.unitItems", "个", skills.length),
        children: skills.map((skill) => ({
          id: `skill:${skill.slug ?? skill.name}`,
          name: skill.name,
          kind: "file" as const,
          meta: skill.slug ?? "",
          children: [] as TreeNode[],
        })),
      },
      {
        id: "group:subagents",
        name: t("office.agent.subagents", "代理 Agent 树"),
        kind: "dir",
        meta: withUnit(t, "office.tree.unitItems", "个", subagents.length),
        children: subagents.map((sub) => ({
          id: `sub:${sub.slug}`,
          name: sub.name,
          kind: "bot" as const,
          meta: sub.slug,
          children: [] as TreeNode[],
        })),
      },
      {
        id: "group:experience",
        name: t("office.agent.experience", "工作经验"),
        kind: "dir",
        meta: "",
        children: [
          {
            id: "exp:trajectory",
            name: t("office.agent.trajectory", "轨迹"),
            kind: "file",
            meta: String(eventCount),
            children: [],
          },
          {
            id: "exp:memory",
            name: t("office.agent.memory", "记忆"),
            kind: "file",
            meta: String(memoryCount),
            children: [],
          },
          {
            id: "exp:changes",
            name: t("office.agent.changes", "文件改动"),
            kind: "file",
            meta: String(changeCount),
            children: [],
          },
        ],
      },
    ],
  };
  return [root];
}

/** Find a node by id in a forest. */
export function findNode(
  nodes: TreeNode[],
  id: string | null,
): TreeNode | null {
  if (!id) return null;
  const walk = (list: TreeNode[]): TreeNode | null => {
    for (const node of list) {
      if (node.id === id) return node;
      const hit = walk(node.children ?? []);
      if (hit) return hit;
    }
    return null;
  };
  return walk(nodes);
}

/**
 * How many nodes the search text hits, and how many there are in all.
 *
 * The tree dims what does not match, so the reader has to be told how much
 * is left: "12 / 48" says more than a tree that silently stays dim.
 */
export function countMatches(
  nodes: TreeNode[],
  query: string,
): { matched: number; total: number } {
  const needle = query.trim().toLowerCase();
  let matched = 0;
  let total = 0;
  const walk = (list: TreeNode[]) => {
    for (const node of list) {
      total += 1;
      const haystack = `${node.name} ${node.meta ?? ""}`.toLowerCase();
      if (needle && haystack.includes(needle)) matched += 1;
      walk(node.children ?? []);
    }
  };
  walk(nodes);
  return { matched, total };
}

/**
 * The rule ids under a node, the node itself included.
 *
 * The review tab of the panel is scoped to what the reader selected: a rule
 * shows its own review, a folder shows the review of the rules inside it.
 */
export function ruleIdsUnder(node: TreeNode | null): string[] {
  if (!node) return [];
  const ids: string[] = [];
  const walk = (current: TreeNode) => {
    if (current.id.startsWith("rule:")) ids.push(current.id.slice(5));
    for (const child of current.children ?? []) walk(child);
  };
  walk(node);
  return ids;
}

/** The path of a node, root first — the breadcrumb of the panel. */
export function nodePath(nodes: TreeNode[], id: string | null): TreeNode[] {
  const walk = (list: TreeNode[], trail: TreeNode[]): TreeNode[] | null => {
    for (const node of list) {
      const next = [...trail, node];
      if (node.id === id) return next;
      const hit = walk(node.children ?? [], next);
      if (hit) return hit;
    }
    return null;
  };
  return walk(nodes, []) ?? [];
}
