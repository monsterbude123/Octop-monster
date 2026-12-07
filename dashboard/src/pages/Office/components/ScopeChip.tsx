/**
 * ScopeChip — the layer marker of a rule (办公区 / 工作区 / 项目 / bot).
 *
 * Deliberately neutral: the layer is not a status, so it must not compete
 * with {@link StatusChip} for attention (see the taste ledger — "状态只用一个
 * 标记", non-interactive capsules are template noise).
 */
import styles from "../index.module.less";

interface ScopeChipProps {
  label: string;
  className?: string;
}

export default function ScopeChip({ label, className }: ScopeChipProps) {
  return (
    <span className={[styles.scopeChip, className].filter(Boolean).join(" ")}>
      {label}
    </span>
  );
}
