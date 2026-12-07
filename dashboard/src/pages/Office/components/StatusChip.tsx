/**
 * StatusChip — the single status marker of the office pages.
 *
 * The office cards used to express the same state twice (a state capsule plus
 * a projection tag) and mixed two colour systems (antd preset colours and
 * Octop tokens). This component is the single owner now:
 *
 *   - one marker per card, never two;
 *   - icon + text + colour — the colour is only an aid, the text carries it;
 *   - every colour comes from a `--fn-*` token, no antd palette.
 *
 * The two state machines stay separate (see contract §3): the review status
 * of the rule and the state of its projection ledger rows.
 */
import cx from "classnames";
import {
  AlertTriangle,
  CheckCircle2,
  CircleDashed,
  Clock3,
  FilePen,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import type {
  OfficeProjectionState,
  OfficeRuleStatus,
} from "../../../api/types/officeRules";
import { projectionStateLabel, statusLabel } from "./labels";
import styles from "../index.module.less";

export type StatusTone = "ok" | "warn" | "bad" | "plain";

type Translate = (key: string, fallback: string) => string;

const RULE_TONE: Record<OfficeRuleStatus, StatusTone> = {
  draft: "plain",
  pending: "warn",
  approved: "ok",
  rejected: "bad",
  projected: "ok",
};

const PROJ_TONE: Record<OfficeProjectionState, StatusTone> = {
  applied: "ok",
  failed: "bad",
  conflict: "bad",
  stale: "warn",
};

const RULE_ICON = {
  draft: FilePen,
  pending: Clock3,
  approved: CheckCircle2,
  rejected: XCircle,
  projected: CheckCircle2,
} as const;

const PROJ_ICON = {
  applied: CheckCircle2,
  failed: ShieldAlert,
  conflict: AlertTriangle,
  stale: CircleDashed,
} as const;

/** Tone of a review status. */
export function ruleTone(status: OfficeRuleStatus): StatusTone {
  return RULE_TONE[status] ?? "plain";
}

/** Tone of a projection ledger state. */
export function projectionTone(state: OfficeProjectionState): StatusTone {
  return PROJ_TONE[state] ?? "plain";
}

interface StatusChipProps {
  /** Which state machine the value belongs to. */
  kind: "rule" | "projection";
  state: string;
  t: Translate;
  className?: string;
}

/**
 * One status marker. Always renders an icon **and** a text label, so the
 * state is readable without relying on the colour.
 */
export default function StatusChip({
  kind,
  state,
  t,
  className,
}: StatusChipProps) {
  const isRule = kind === "rule";
  const tone = isRule
    ? ruleTone(state as OfficeRuleStatus)
    : projectionTone(state as OfficeProjectionState);
  const text = isRule
    ? statusLabel(state as OfficeRuleStatus, t)
    : projectionStateLabel(state as OfficeProjectionState, t);
  const Icon = isRule
    ? RULE_ICON[state as OfficeRuleStatus] ?? CircleDashed
    : PROJ_ICON[state as OfficeProjectionState] ?? CircleDashed;
  const toneClass = {
    ok: styles.toneOk,
    warn: styles.toneWarn,
    bad: styles.toneBad,
    plain: styles.tonePlain,
  }[tone];

  return (
    <span
      className={cx(styles.statusChip, toneClass, className)}
      data-status={state}
      data-tone={tone}
    >
      <Icon size={12} strokeWidth={2} aria-hidden="true" />
      <span className={styles.statusChipText}>{text}</span>
    </span>
  );
}
