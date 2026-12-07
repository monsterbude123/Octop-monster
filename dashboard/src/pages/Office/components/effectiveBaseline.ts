/**
 * The **currently effective** text of a rule.
 *
 * The backend keeps only the current text of a rule (no version history), so
 * the old side of a pending diff is the marked block that still lives in the
 * projection target:
 *
 *     <!-- octop:<family>:<key> sha=<sha> rule=<rule_id> -->
 *
 * Only targets reachable through the dashboard API can be read:
 *   - ``agent_workspace`` → the bot's own ``AGENTS.md``
 *   - ``project_agents_md`` → a project file under a bot's workspace root
 *   - ``runner_global`` → the host / container profile file — not reachable
 */
import { workspaceApi } from "../../../api/modules/workspace";
import type {
  OfficeRuleProjection,
  OfficeRuleSpec,
} from "../../../api/types/officeRules";
import type { OctopAgent } from "../../../context/AgentContext";
import { extractOfficeRuleBlock } from "../../../utils/officeDiff";

export interface EffectiveBaseline {
  /** Rule text the target currently carries. */
  text: string;
  /** Where the baseline was read from. */
  sourcePath: string;
  /** Sha the target carries (the projected sha of the last projection). */
  sha: string;
}

/** Workspace root of an agent (``config.backend.root_dir``), if it has one. */
export function agentRootDir(agent: OctopAgent): string | null {
  const config = agent.config;
  if (!config || typeof config !== "object") return null;
  const backend = (config as Record<string, unknown>).backend;
  if (!backend || typeof backend !== "object") return null;
  const root = (backend as Record<string, unknown>).root_dir;
  return typeof root === "string" && root.trim() ? root.trim() : null;
}

function normalizePath(value: string): string {
  return value.replace(/\\/g, "/").replace(/\/+$/, "");
}

/** Path of ``target`` relative to ``root``, or null when it is outside. */
export function relativeToRoot(
  root: string,
  target: string,
): string | null {
  const normalizedRoot = normalizePath(root);
  const normalizedTarget = normalizePath(target);
  if (!normalizedRoot) return null;
  if (normalizedTarget === normalizedRoot) return "";
  const prefix = `${normalizedRoot}/`;
  if (!normalizedTarget.startsWith(prefix)) return null;
  return normalizedTarget.slice(prefix.length);
}

async function readTargetFile(
  agentId: string,
  path: string,
): Promise<string | null> {
  try {
    const file = await workspaceApi.readWorkspaceFile(agentId, path);
    return file.content ?? null;
  } catch {
    return null;
  }
}

/**
 * Find the text the projection targets currently carry for this rule.
 *
 * Returns null when no target is reachable (or none of them carries the
 * rule) — the panel then shows the pending text only.
 */
export async function loadEffectiveBaseline(
  rule: OfficeRuleSpec,
  projections: OfficeRuleProjection[],
  agents: OctopAgent[],
): Promise<EffectiveBaseline | null> {
  for (const projection of projections) {
    const candidates: { agentId: string; path: string; label: string }[] = [];

    if (projection.target_kind === "agent_workspace") {
      candidates.push({
        agentId: projection.target_id,
        path: "AGENTS.md",
        label: projection.target_path,
      });
    } else if (projection.target_kind === "project_agents_md") {
      const targetPath = projection.target_path;
      for (const agent of agents) {
        const root = agentRootDir(agent);
        if (!root) continue;
        const relative = relativeToRoot(root, targetPath);
        if (relative === null || relative === "") continue;
        candidates.push({
          agentId: agent.agent_id,
          path: relative,
          label: targetPath,
        });
      }
    } else {
      // runner_global lives on the host profile / container — not readable here.
      continue;
    }

    for (const candidate of candidates) {
      const content = await readTargetFile(candidate.agentId, candidate.path);
      if (content === null) continue;
      const block = extractOfficeRuleBlock(
        content,
        rule.scope,
        rule.scope_key,
        rule.rule_id,
      );
      if (!block) continue;
      return { text: block.body, sourcePath: candidate.label, sha: block.sha };
    }
  }
  return null;
}
