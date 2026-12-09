/**
 * TreeFoot — the counts under the tree, each one a way in.
 *
 * The counts were dead text: the reader was told "待审 3" and then had to
 * go and find the queue himself. Every count is a button that opens the
 * view it talks about — a number you can click is a number you can act on.
 */
import styles from "../index.module.less";

export interface TreeFootPart {
  key: string;
  label: string;
  onClick: () => void;
}

export default function TreeFoot({ parts }: { parts: TreeFootPart[] }) {
  return (
    <div className={styles.treeFootLinks}>
      {parts.map((part) => (
        <button
          key={part.key}
          type="button"
          className={styles.treeFootLink}
          onClick={part.onClick}
        >
          {part.label}
        </button>
      ))}
    </div>
  );
}
