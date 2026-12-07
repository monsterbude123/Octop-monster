/**
 * Unified-diff helpers for the office rules.
 *
 * The office review panel must show what a pending rule changes. The backend
 * stores only the current text of a rule (no version history), so the old
 * side of the diff is the **marked block still living in the projection
 * target** — the same shape the projector writes:
 *
 *     <!-- octop:<family>:<key> sha=<sha> rule=<rule_id> -->
 *     …rule text…
 *     <!-- /octop:<family>:<key> rule=<rule_id> -->
 *
 * The diff itself is produced here (LCS over lines) and rendered with the
 * shared ``GitDiffView`` component, which eats unified-diff text.
 */

/** One line of the edit script. */
type DiffOp = { type: "ctx" | "del" | "add"; line: string };

/** Guard against quadratic blow-up on very large texts. */
const MAX_LCS_CELLS = 4_000_000;

function splitLines(text: string): string[] {
  if (text === "") return [];
  return text.replace(/\r\n/g, "\n").split("\n");
}

function diffLines(a: string[], b: string[]): DiffOp[] {
  const n = a.length;
  const m = b.length;
  if (n === 0 && m === 0) return [];

  if (n === 0) return b.map((line) => ({ type: "add" as const, line }));
  if (m === 0) return a.map((line) => ({ type: "del" as const, line }));

  if (n * m > MAX_LCS_CELLS) {
    // Too large for an exact LCS — fall back to a full replacement.
    return [
      ...a.map((line) => ({ type: "del" as const, line })),
      ...b.map((line) => ({ type: "add" as const, line })),
    ];
  }

  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    const row = dp[i];
    const next = dp[i + 1];
    for (let j = m - 1; j >= 0; j -= 1) {
      row[j] =
        a[i] === b[j]
          ? next[j + 1] + 1
          : Math.max(next[j], row[j + 1]);
    }
  }

  const ops: DiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ type: "ctx", line: a[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: "del", line: a[i] });
      i += 1;
    } else {
      ops.push({ type: "add", line: b[j] });
      j += 1;
    }
  }
  while (i < n) {
    ops.push({ type: "del", line: a[i] });
    i += 1;
  }
  while (j < m) {
    ops.push({ type: "add", line: b[j] });
    j += 1;
  }
  return ops;
}

interface NumberedOp extends DiffOp {
  oldNo: number | null;
  newNo: number | null;
}

function numberOps(ops: DiffOp[]): NumberedOp[] {
  let oldNo = 1;
  let newNo = 1;
  return ops.map((op) => {
    const entry: NumberedOp = {
      ...op,
      oldNo: op.type === "add" ? null : oldNo,
      newNo: op.type === "del" ? null : newNo,
    };
    if (op.type !== "add") oldNo += 1;
    if (op.type !== "del") newNo += 1;
    return entry;
  });
}

/**
 * Build a unified diff between two texts.
 *
 * Returns an empty string when the texts are equal — callers show their own
 * "no difference" state in that case.
 */
export function buildUnifiedDiff(
  oldText: string,
  newText: string,
  options?: { oldLabel?: string; newLabel?: string; context?: number },
): string {
  const context = options?.context ?? 3;
  const oldLabel = options?.oldLabel ?? "a/rule";
  const newLabel = options?.newLabel ?? "b/rule";

  const ops = numberOps(diffLines(splitLines(oldText), splitLines(newText)));
  const changed = ops
    .map((op, index) => (op.type === "ctx" ? -1 : index))
    .filter((index) => index >= 0);
  if (changed.length === 0) return "";

  const hunks: string[] = [];
  let cursor = 0;
  while (cursor < changed.length) {
    const first = changed[cursor];
    let last = first;
    let next = cursor + 1;
    while (
      next < changed.length &&
      changed[next] - last <= context * 2 + 1
    ) {
      last = changed[next];
      next += 1;
    }
    const start = Math.max(0, first - context);
    const stop = Math.min(ops.length - 1, last + context);
    const slice = ops.slice(start, stop + 1);

    const oldCount = slice.filter((op) => op.type !== "add").length;
    const newCount = slice.filter((op) => op.type !== "del").length;
    const oldStart = slice.find((op) => op.oldNo !== null)?.oldNo ?? 0;
    const newStart = slice.find((op) => op.newNo !== null)?.newNo ?? 0;

    const body = slice.map((op) => {
      const prefix = op.type === "add" ? "+" : op.type === "del" ? "-" : " ";
      return `${prefix}${op.line}`;
    });
    hunks.push(
      `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`,
      ...body,
    );
    cursor = next;
  }

  return [`--- ${oldLabel}`, `+++ ${newLabel}`, ...hunks].join("\n");
}

/** Marker id of a scope — mirrors ``marker_id`` of the backend projector. */
export function officeMarkerId(scope: string, scopeKey: string): string {
  const family =
    scope === "office"
      ? "office-rules"
      : scope === "workspace"
      ? "workspace-rules"
      : "rules";
  const key = scope === "office" ? "office" : scopeKey || "default";
  return `${family}:${key}`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Extract the marked block of one rule from a target file.
 *
 * Returns the projected sha and the rule text the target currently carries,
 * or ``null`` when the target does not carry this rule.
 */
export function extractOfficeRuleBlock(
  text: string,
  scope: string,
  scopeKey: string,
  ruleId: string,
): { sha: string; body: string } | null {
  const mid = escapeRegExp(officeMarkerId(scope, scopeKey));
  const rid = escapeRegExp(ruleId);
  const pattern = new RegExp(
    `<!--\\s*octop:${mid}\\s+sha=([0-9a-fA-F]{64})\\s+rule=${rid}\\s*-->\\r?\\n?([\\s\\S]*?)\\r?\\n?<!--\\s*/octop:${mid}\\s+rule=${rid}\\s*-->`,
  );
  const match = pattern.exec(text);
  if (!match) return null;
  return { sha: match[1].toLowerCase(), body: match[2] };
}
