/**
 * GitDiffView moved to ``components/GitDiffView`` — the unified-diff renderer
 * is used by more than one page (agent workspace + office review panel).
 * This shim keeps the old import path working.
 */
export { default, parseUnifiedDiff } from "../../../../components/GitDiffView";
export type { DiffRow } from "../../../../components/GitDiffView";
