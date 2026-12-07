/**
 * FactGrid — the label/value facts of a card on a real grid.
 *
 * The office facts used to be a `flex-wrap` row, so the values never lined
 * up and the eye had to re-read every line. A two column grid keeps the
 * values aligned and makes the row scannable.
 */
import type { ReactNode } from "react";
import styles from "../index.module.less";

export interface FactItem {
  label: string;
  value: ReactNode;
}

interface FactGridProps {
  items: FactItem[];
  className?: string;
}

export default function FactGrid({ items, className }: FactGridProps) {
  const visible = items.filter(
    (item) => item.value !== null && item.value !== undefined,
  );
  if (visible.length === 0) return null;
  return (
    <dl className={[styles.factGrid, className].filter(Boolean).join(" ")}>
      {visible.map((item) => (
        <div className={styles.factItem} key={item.label}>
          <dt className={styles.factLabel}>{item.label}</dt>
          <dd className={styles.factValue}>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}
