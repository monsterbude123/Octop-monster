/**
 * Small structural types shared by the tree builders — kept separate so the
 * tree module does not depend on the whole API surface.
 */

/** The instance identity the office tree shows in its root node. */
export interface OfficeHealthLike {
  ok?: boolean;
  db?: boolean;
  users_loaded?: number;
  agents_running?: number;
  channels?: unknown[];
}

/**
 * The node of the tree — the shape of the data, not a decoration.
 *
 * The types live here and not in RuleTree.tsx so that the tree **builders**
 * (officeTree.ts) and the tree **drawing** (RuleTree.tsx) can both use them
 * without importing each other.
 */
export type TreeNodeKind = "root" | "dir" | "file" | "bot" | "rule";
export type TreeTone = "ok" | "warn" | "bad" | "plain";

export interface TreeNode {
  id: string;
  name: string;
  kind: TreeNodeKind;
  meta?: string;
  tone?: TreeTone;
  children?: TreeNode[];
}
