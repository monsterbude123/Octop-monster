/**
 * TreePane — the left pane of the office workbench.
 *
 * The three office pages used to write the tree header themselves: a title,
 * a search field, a match counter. That was the same block three times, and
 * the controls the reader actually needs — **change the shape of the tree**
 * and **open / close everything** — did not exist at all.
 *
 * Two states, both asked for:
 *   · "tree"  — the canvas drawing, the file tree as it is drawn;
 *   · "list"  — the same nodes as plain rows, always open, for scanning.
 *
 * The search text and the match counter live here too, so the pages do not
 * each keep their own copy of the same state.
 */
import type { ReactNode } from "react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Input, Segmented } from "antd";
import { ChevronsDownUp, ChevronsUpDown } from "lucide-react";
import RuleTree, {
  type FoldAll,
  type TreeNode,
  type TreeView,
} from "./RuleTree";
import { matchTree } from "./officeTree";
import styles from "../index.module.less";

interface TreePaneProps {
  nodes: TreeNode[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** The title of the pane — "规则树" on every page for now. */
  title?: string;
  /** The counts under the tree. */
  footer?: ReactNode;
}

export default function TreePane({
  nodes,
  selectedId,
  onSelect,
  title,
  footer,
}: TreePaneProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [view, setView] = useState<TreeView>("tree");
  // The command carries a sequence number: the same command twice in a row
  // still acts, and a fresh load of the data does not unfold what the reader
  // folded by hand.
  const [fold, setFold] = useState<{ action: FoldAll; seq: number }>({
    action: "expand",
    seq: 0,
  });

  /**
   * The search is one computation: the tree that is drawn, the counter
   * above it and the branch that has to open all read this result. The
   * reader can check the counter against the tree in front of him.
   */
  const keep = useMemo(
    () => (selectedId ? new Set([selectedId]) : undefined),
    [selectedId],
  );
  const search = useMemo(
    () => matchTree(nodes, query, keep),
    [nodes, query, keep],
  );

  const sendFold = (action: FoldAll) =>
    setFold((prev) => ({ action, seq: prev.seq + 1 }));

  return (
    <section className={styles.treePane}>
      <div className={styles.treeHead}>
        <div className={styles.treeHeadRow}>
          <h2 className={styles.treeTitle}>
            {title ?? t("office.tree.title", "规则树")}
          </h2>
          <div className={styles.treeTools}>
            <Segmented
              size="small"
              value={view}
              onChange={(value) => setView(value as TreeView)}
              options={[
                {
                  label: t("office.tree.viewTree", "树形"),
                  value: "tree",
                },
                {
                  label: t("office.tree.viewList", "列表"),
                  value: "list",
                },
              ]}
            />
            {/* The list is always open — a fold control would be a control
                that cannot do anything. */}
            {view === "tree" ? (
              <>
                <Button
                  size="small"
                  icon={<ChevronsDownUp size={13} />}
                  aria-label={t("office.tree.expandAll", "全部展开")}
                  title={t("office.tree.expandAll", "全部展开")}
                  onClick={() => sendFold("expand")}
                />
                <Button
                  size="small"
                  icon={<ChevronsUpDown size={13} />}
                  aria-label={t("office.tree.collapseAll", "全部收起")}
                  title={t("office.tree.collapseAll", "全部收起")}
                  onClick={() => sendFold("collapse")}
                />
              </>
            ) : null}
          </div>
        </div>
        <Input
          size="small"
          allowClear
          value={query}
          placeholder={t("office.tree.search", "搜索文件 / 规则")}
          aria-label={t("office.tree.search", "搜索文件 / 规则")}
          onChange={(event) => setQuery(event.target.value)}
        />
        {query ? (
          <span className={styles.treeMatchCount}>
            {t("office.tree.matches", "匹配 {{n}} / {{total}}", {
              n: search.matched.size,
              total: search.visible,
            })}
          </span>
        ) : null}
      </div>
      <div className={styles.treeBody}>
        <RuleTree
          nodes={search.filtered}
          selectedId={selectedId}
          onSelect={onSelect}
          hits={search.matched}
          reveal={search.ancestors}
          view={view}
          foldCommand={fold}
          ariaLabel={t("office.tree.title", "规则树")}
        />
      </div>
      {footer ? <div className={styles.treeFoot}>{footer}</div> : null}
    </section>
  );
}
