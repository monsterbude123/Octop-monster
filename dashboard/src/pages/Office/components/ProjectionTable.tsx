/**
 * ProjectionTable — where a rule was projected and what happened there.
 *
 * The projection rows used to be a single line per target with an
 * `ellipsis`, so a long English reason was cut in half and the row leaked
 * out of the card. The reason is now a column of its own: two lines by
 * default, with an explicit "展开原因" affordance for the full sentence
 * (contract §8 — 冲突 / 漂移 must be visible).
 */
import { useState } from "react";
import cx from "classnames";
import type { OfficeRuleProjection } from "../../../api/types/officeRules";
import StatusChip from "./StatusChip";
import styles from "../index.module.less";

type Translate = (key: string, fallback: string) => string;

interface ProjectionTableProps {
  projections: OfficeRuleProjection[];
  t: Translate;
}

/** A reason longer than this is clamped and can be expanded. */
const CLAMP_LENGTH = 42;

function ReasonCell({ detail, t }: { detail: string | null; t: Translate }) {
  const [expanded, setExpanded] = useState(false);
  const text = (detail ?? "").trim();
  if (!text) {
    return <span className={styles.projectionEmpty}>—</span>;
  }
  const long = text.length > CLAMP_LENGTH;
  return (
    <div className={styles.projectionReason}>
      <span
        className={cx(
          styles.projectionReasonText,
          long && !expanded && styles.reasonClamped,
        )}
      >
        {text}
      </span>
      {long ? (
        <button
          type="button"
          className={styles.reasonToggle}
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded
            ? t("office.projection.collapseReason", "收起原因")
            : t("office.projection.expandReason", "展开原因")}
        </button>
      ) : null}
    </div>
  );
}

export default function ProjectionTable({
  projections,
  t,
}: ProjectionTableProps) {
  if (projections.length === 0) return null;
  return (
    <div className={styles.projectionTableWrap}>
      <table className={styles.projectionTable}>
        <thead>
          <tr>
            <th>{t("office.projection.target", "落点")}</th>
            <th>{t("office.projection.state", "状态")}</th>
            <th>{t("office.projection.reason", "原因")}</th>
          </tr>
        </thead>
        <tbody>
          {projections.map((projection) => (
            <tr key={`${projection.target_kind}:${projection.target_id}`}>
              <td className={styles.projectionTarget}>
                <code>{projection.target_path || projection.target_id}</code>
              </td>
              <td>
                <StatusChip kind="projection" state={projection.state} t={t} />
              </td>
              <td>
                <ReasonCell detail={projection.detail} t={t} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
