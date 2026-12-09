/**
 * RuleTree — the file tree of the office, drawn on a canvas.
 *
 * The office pages used to be a wall of cards, so "which rules does this
 * workspace have" was a hunt. The rules live in files, so the interface shows
 * them as a tree: the trunk enters from the left edge, directories are
 * branches, files and rules are glowing nodes, and the DOM keeps only the
 * labels (clickable, focusable, readable by a screen reader).
 *
 * Two rules make the tree usable, and both are structural:
 *   - the rows are in **document order**: a parent takes its own row and its
 *     children follow below it, so the root is at the top and the order is
 *     the order of the files;
 *   - a node with children can be **folded**, because one bot owns 34 skills
 *     and a tree that cannot fold is a list with extra steps.
 *
 * The canvas is decoration **and** structure: the node positions are
 * measured from the text, so nothing overlaps, and the tree occupies the
 * whole pane instead of a corner of it.
 *
 * Owner of the colour is the Octop token system (`--office-accent` ->
 * `--fn-accent`), so the tree follows the palette the user picked.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import cx from "classnames";
import { ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import styles from "../index.module.less";
import type { TreeNode } from "./treeTypes";

export type { TreeNode, TreeNodeKind, TreeTone } from "./treeTypes";

/** The two shapes the tree can take. */
export type TreeView = "tree" | "list";
/** The command "open everything" / "close everything". */
export type FoldAll = "expand" | "collapse";

interface RuleTreeProps {
  nodes: TreeNode[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  /**
   * The ids the search hit. The tree is already pruned by the caller, so
   * the hits only have to be marked — the counter and the drawing read the
   * same computation.
   */
  hits?: Set<string>;
  /**
   * The ids whose branch has to be open: the path of every hit. A hit the
   * reader cannot see is a hit that does not exist.
   */
  reveal?: Set<string>;
  ariaLabel?: string;
  /**
   * The shape of the tree. "tree" is the canvas drawing, "list" is the same
   * nodes as plain rows — the reader wants to scan them, not to look at a
   * drawing. The list is always open: a folded list is a slower list.
   */
  view?: TreeView;
  /**
   * Open everything / close everything. The sequence number makes a repeated
   * command act again.
   */
  foldCommand?: { action: FoldAll; seq: number };
}

interface Placed {
  node: TreeNode;
  depth: number;
  parentId: string | null;
  childIds: string[];
}

interface Point {
  x: number;
  y: number;
}

const PAD_X = 38;
const PAD_Y = 34;
const MIN_ROW = 26;
const MAX_ROW = 44;
/** The hit target of the fold toggle — it sits on the node dot. */
const TOGGLE = 18;
/** The name wraps inside this width — a long name becomes two lines. */
const LABEL_NAME_MAX = 140;
/** The button's own horizontal padding. */
const LABEL_PAD = 10;
/** The label starts this far to the right of the node it belongs to. */
const LABEL_OFFSET = 9;
/**
 * The indent of one tree level.
 *
 * A file tree indents its children under their parent. It does not push the
 * leaves into the next column of the pane: a leaf that sits 800px away from
 * its parent does not read as a child of it, and the tree becomes a slope.
 */
const INDENT = 18;
const LABEL_FONT =
  '11px ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace';

/** Off-screen measuring context — the column width follows the text. */
let measureContext: CanvasRenderingContext2D | null = null;
function measureText(text: string, font: string = LABEL_FONT): number {
  if (typeof document === "undefined") return text.length * 6.6;
  if (!measureContext) {
    const canvas = document.createElement("canvas");
    measureContext = canvas.getContext("2d");
  }
  if (!measureContext) return text.length * 6.6;
  measureContext.font = font;
  return measureContext.measureText(text).width;
}

/** Parse a css colour into rgba components so the canvas can fade it. */
function parseColor(value: string): { r: number; g: number; b: number } {
  const raw = value.trim();
  const hex = raw.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    let body = hex[1];
    if (body.length === 3) {
      body = body
        .split("")
        .map((c) => c + c)
        .join("");
    }
    return {
      r: parseInt(body.slice(0, 2), 16),
      g: parseInt(body.slice(2, 4), 16),
      b: parseInt(body.slice(4, 6), 16),
    };
  }
  const rgb = raw.match(/rgba?\(([^)]+)\)/i);
  if (rgb) {
    const parts = rgb[1].split(",").map((part) => parseFloat(part.trim()));
    return { r: parts[0] ?? 0, g: parts[1] ?? 0, b: parts[2] ?? 0 };
  }
  return { r: 124, g: 58, b: 237 };
}

function rgba(
  color: { r: number; g: number; b: number },
  alpha: number,
): string {
  return `rgba(${color.r}, ${color.g}, ${color.b}, ${alpha})`;
}

function flatten(nodes: TreeNode[]): Placed[] {
  const placed: Placed[] = [];
  const walk = (list: TreeNode[], depth: number, parentId: string | null) => {
    for (const node of list) {
      const children = node.children ?? [];
      placed.push({
        node,
        depth,
        parentId,
        childIds: children.map((child) => child.id),
      });
      walk(children, depth + 1, node.id);
    }
  };
  walk(nodes, 0, null);
  return placed;
}

/**
 * Drop the children of the folded nodes. The node keeps its place, only the
 * rows below it are gone — that is what folding a file tree does.
 */
function foldTree(nodes: TreeNode[], folded: Set<string>): TreeNode[] {
  const walk = (list: TreeNode[]): TreeNode[] =>
    list.map((node) => {
      const children = node.children ?? [];
      if (children.length === 0) return node;
      if (folded.has(node.id)) return { ...node, children: [] };
      return { ...node, children: walk(children) };
    });
  return walk(nodes);
}

export default function RuleTree({
  nodes,
  selectedId,
  onSelect,
  hits,
  reveal,
  ariaLabel,
  view = "tree",
  foldCommand,
}: RuleTreeProps) {
  const { t } = useTranslation();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  // The label is measured with the font it is rendered with, otherwise the
  // measurement and the rendering disagree and the pane scrolls for nothing.
  const [labelFont, setLabelFont] = useState(LABEL_FONT);
  const [folded, setFolded] = useState<Set<string>>(() => new Set());
  /** The label of every node — the selected one is scrolled into the view. */
  const labelRefs = useRef(new Map<string, HTMLButtonElement | null>());
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  const hitsRef = useRef(hits);
  hitsRef.current = hits;

  const toggle = useCallback((id: string) => {
    setFolded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    if (typeof ResizeObserver === "undefined") {
      // jsdom / very old browsers — fall back to a virtual pane so the
      // labels still have a position instead of collapsing into one point.
      setSize({ width: 480, height: 600 });
      return;
    }
    const readFont = () => {
      const family = window
        .getComputedStyle(host)
        .getPropertyValue("--fn-font-mono")
        .trim();
      setLabelFont(family ? `11px ${family}` : LABEL_FONT);
    };
    // The pane is measured by its content width: the scrollbar is not part
    // of the room the tree may use, counting it makes the tree overflow.
    const measure = () => {
      const rect = host.getBoundingClientRect();
      return {
        width: Math.max(0, host.clientWidth || rect.width),
        height: Math.max(0, rect.height),
      };
    };
    const observer = new ResizeObserver(() => {
      readFont();
      setSize(measure());
    });
    observer.observe(host);
    readFont();
    setSize(measure());
    return () => observer.disconnect();
  }, []);

  const original = useMemo(() => flatten(nodes), [nodes]);
  /** Nodes that have children — they get the fold toggle. */
  const expandable = useMemo(
    () =>
      new Set(
        original
          .filter((item) => item.childIds.length > 0)
          .map((item) => item.node.id),
      ),
    [original],
  );
  /**
   * The label of a parent opens and closes it.
   *
   * The fold toggle lives on an 18px dot beside the node — a reader who
   * clicks the name of a folder expects the folder to open, not to be
   * selected and nothing else. Clicking the label selects the node and, if
   * it has children, opens it.
   *
   * The children are counted in the **original** tree: a folded node has no
   * children left in the visible tree, so asking it would make the second
   * click do nothing — the folder could be closed but never opened again.
   */
  const handleLabelClick = useCallback(
    (item: Placed) => {
      onSelect(item.node.id);
      if (expandable.has(item.node.id)) toggle(item.node.id);
    },
    [expandable, onSelect, toggle],
  );

  const visibleNodes = useMemo(() => foldTree(nodes, folded), [nodes, folded]);

  /**
   * A selected node has to be visible: when the reader picks a node inside
   * a folded branch, the branch opens. Otherwise the tree and the panel
   * disagree about what is selected.
   */
  const revealAncestors = useCallback(
    (id: string | null) => {
      if (!id) return;
      const chain: string[] = [];
      let parent = original.find((p) => p.node.id === id)?.parentId ?? null;
      while (parent) {
        chain.push(parent);
        parent = original.find((p) => p.node.id === parent)?.parentId ?? null;
      }
      if (chain.length === 0) return;
      setFolded((prev) => {
        const next = new Set(prev);
        let changed = false;
        for (const item of chain) {
          if (next.delete(item)) changed = true;
        }
        return changed ? next : prev;
      });
    },
    [original],
  );

  useEffect(() => {
    revealAncestors(selectedId);
  }, [revealAncestors, selectedId]);

  /**
   * The path of a hit has to be open.
   *
   * The search cuts the tree down to the matches; when the branch that
   * holds a match is folded, the match is not on the screen and the reader
   * searches a second time. The path of the hit is opened.
   */
  useEffect(() => {
    if (!reveal || reveal.size === 0) return;
    setFolded((prev) => {
      const next = new Set(prev);
      let changed = false;
      for (const id of reveal) {
        if (next.delete(id)) changed = true;
      }
      return changed ? next : prev;
    });
  }, [reveal]);
  const placed = useMemo(() => flatten(visibleNodes), [visibleNodes]);

  /**
   * "Open everything" / "close everything" — the command carries a sequence
   * number, so the same command twice in a row still acts and a fresh load
   * of the data does not unfold what the reader folded by hand.
   */
  const lastFold = useRef<number>(-1);
  useEffect(() => {
    if (!foldCommand || foldCommand.seq === lastFold.current) return;
    lastFold.current = foldCommand.seq;
    setFolded(
      foldCommand.action === "collapse"
        ? new Set(expandable)
        : new Set<string>(),
    );
  }, [foldCommand, expandable]);

  const layout = useMemo(() => {
    const map = new Map<string, Point>();
    // A pane without a measured size (jsdom, hidden pane) still needs a
    // layout, otherwise every label would collapse onto the same spot.
    const paneWidth = size.width > 0 ? size.width : 480;
    const paneHeight = size.height > 0 ? size.height : 600;
    if (placed.length === 0) {
      return {
        map,
        contentHeight: paneHeight,
        stageWidth: paneWidth,
        labelMax: 260,
      };
    }

    // Document order: a parent takes its own row, its children follow below
    // it. The rows are the rows of a file tree, so the root is at the top.
    const labelLines = placed.reduce((acc, item) => {
      const lines = Math.max(
        1,
        Math.ceil(measureText(item.node.name, labelFont) / LABEL_NAME_MAX),
      );
      return Math.max(acc, lines);
    }, 1);
    const rowHeight = Math.max(
      MIN_ROW,
      labelLines * 15 + 6,
      Math.min(MAX_ROW, (paneHeight - PAD_Y * 2) / placed.length),
    );
    // One row per node, one indent per level: a child sits under its
    // parent. The rows are still in document order.
    const maxDepth = placed.reduce((acc, item) => Math.max(acc, item.depth), 0);
    placed.forEach((item, index) => {
      map.set(item.node.id, {
        x: PAD_X + item.depth * INDENT,
        y: PAD_Y + index * rowHeight,
      });
    });

    // The label is the unit of measurement: the widest label of the tree
    // decides how far the stage reaches.
    let widest = 0;
    for (const item of placed) {
      const nameWidth = Math.min(
        measureText(item.node.name, labelFont),
        LABEL_NAME_MAX,
      );
      const metaWidth = item.node.meta
        ? measureText(item.node.meta, labelFont) + 6
        : 0;
      widest = Math.max(widest, nameWidth + metaWidth);
    }
    const labelMax = widest + LABEL_PAD;

    const stageWidth = Math.max(
      paneWidth,
      PAD_X + maxDepth * INDENT + LABEL_OFFSET + labelMax + 24,
    );
    // The stage is as tall as the tree needs: the pane scrolls when the tree
    // is bigger than the window, the tree never gets cut off silently.
    const contentHeight = PAD_Y * 2 + placed.length * rowHeight;
    return { map, contentHeight, stageWidth, labelMax };
  }, [placed, size.width, size.height, labelFont]);

  const positions = layout.map;
  const contentHeight = layout.contentHeight;
  const stageWidth = layout.stageWidth;
  const labelMax = layout.labelMax;

  /**
   * The selected node has to be on the screen.
   *
   * The reader picks a rule in the panel, a bot in a list or a node in the
   * breadcrumb — the tree has to show which node he is looking at. The
   * pane scrolls the label into the view, as little as it takes.
   */
  useEffect(() => {
    if (!selectedId) return;
    const label = labelRefs.current.get(selectedId);
    label?.scrollIntoView?.({ block: "nearest" });
  }, [selectedId, contentHeight]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const host = hostRef.current;
    if (!canvas || !host) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    // The canvas is as wide as the stage — when the tree is wider than the
    // pane the pane scrolls, the drawing is never cut in half.
    const width = stageWidth;
    const height = contentHeight;
    if (width <= 0 || height <= 0) return;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const style = window.getComputedStyle(host);
    const colors = {
      accent: parseColor(style.getPropertyValue("--office-accent") || ""),
      warn: parseColor(style.getPropertyValue("--fn-color-warning") || ""),
      danger: parseColor(style.getPropertyValue("--fn-color-danger") || ""),
      text: parseColor(style.getPropertyValue("--fn-text-primary") || ""),
    };

    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const motes = Array.from({ length: 34 }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      vx: (Math.random() - 0.5) * 0.14,
      vy: (Math.random() - 0.5) * 0.14,
      r: 0.4 + Math.random() * 0.9,
      a: 0.12 + Math.random() * 0.4,
    }));
    const threads = Array.from({ length: 16 }, () => ({
      y: Math.random() * height,
      amp: 5 + Math.random() * 14,
      len: 0.25 + Math.random() * 0.45,
      x0: Math.random() * 1.4 - 0.2,
      phase: Math.random() * Math.PI * 2,
      a: 0.03 + Math.random() * 0.035,
      speed: 0.00004 + Math.random() * 0.00008,
    }));

    const draw = () => {
      ctx.clearRect(0, 0, width, height);
      const now = reduced ? 0 : Date.now();

      // ambient filaments — the reference texture, kept faint
      for (const thread of threads) {
        const drift = ((thread.x0 + now * thread.speed) % 1.6) - 0.3;
        ctx.strokeStyle = rgba(colors.accent, thread.a);
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        for (let step = 0; step <= 1; step += 0.1) {
          const x = drift * width + step * width * thread.len;
          const y =
            thread.y +
            Math.sin(step * 7 + thread.phase + now * 0.00022) * thread.amp;
          if (step === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }

      for (const mote of motes) {
        if (!reduced) {
          mote.x += mote.vx;
          mote.y += mote.vy;
          if (mote.x < 0) mote.x = width;
          if (mote.x > width) mote.x = 0;
          if (mote.y < 0) mote.y = height;
          if (mote.y > height) mote.y = 0;
        }
        ctx.globalAlpha = mote.a;
        ctx.fillStyle = rgba(colors.accent, 1);
        ctx.beginPath();
        ctx.arc(mote.x, mote.y, mote.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      const selected = selectedRef.current;
      const hitSet = hitsRef.current;

      const isOnPath = (id: string): boolean => {
        let current: Placed | undefined = placed.find((p) => p.node.id === id);
        while (current) {
          if (current.node.id === selected) return true;
          current = current.parentId
            ? placed.find((p) => p.node.id === current?.parentId)
            : undefined;
        }
        return false;
      };

      // the trunk enters from the left edge
      const roots = placed.filter((item) => item.parentId === null);
      for (const root of roots) {
        const point = positions.get(root.node.id);
        if (!point) continue;
        const gradient = ctx.createLinearGradient(0, 0, point.x, 0);
        gradient.addColorStop(0, rgba(colors.accent, 0));
        gradient.addColorStop(1, rgba(colors.accent, 0.55));
        ctx.strokeStyle = gradient;
        ctx.lineWidth = 1.3;
        ctx.shadowColor = rgba(colors.accent, 0.8);
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.moveTo(0, point.y);
        ctx.lineTo(point.x, point.y);
        ctx.stroke();
        ctx.shadowBlur = 0;
      }

      // branches
      for (const item of placed) {
        if (!item.parentId) continue;
        const from = positions.get(item.parentId);
        const to = positions.get(item.node.id);
        if (!from || !to) continue;
        const onPath = isOnPath(item.node.id);
        ctx.globalAlpha = onPath ? 0.9 : 0.26;
        ctx.strokeStyle = rgba(colors.accent, 1);
        ctx.lineWidth = onPath ? 1.5 : 0.9;
        if (onPath) {
          ctx.shadowColor = rgba(colors.accent, 0.8);
          ctx.shadowBlur = 12;
        }
        const dx = (to.x - from.x) * 0.45;
        ctx.beginPath();
        ctx.moveTo(from.x, from.y);
        ctx.bezierCurveTo(from.x + dx, from.y, to.x - dx, to.y, to.x, to.y);
        ctx.stroke();
        ctx.shadowBlur = 0;
      }
      ctx.globalAlpha = 1;

      // nodes
      for (const item of placed) {
        const point = positions.get(item.node.id);
        if (!point) continue;
        const isHit = hitSet?.has(item.node.id) ?? false;
        const isSelected = item.node.id === selected;
        ctx.globalAlpha = 1;

        if (item.node.tone === "warn" || item.node.tone === "bad") {
          ctx.strokeStyle = rgba(
            item.node.tone === "bad" ? colors.danger : colors.warn,
            0.8,
          );
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(point.x, point.y, 6.5, 0, Math.PI * 2);
          ctx.stroke();
        }

        // A node with children is a ring — the DOM draws the fold toggle
        // inside it, so the control and the drawing say the same thing.
        if (expandable.has(item.node.id)) {
          ctx.strokeStyle = rgba(
            isSelected ? colors.text : colors.accent,
            0.85,
          );
          ctx.lineWidth = isSelected ? 1.4 : 1;
          ctx.beginPath();
          ctx.arc(point.x, point.y, isSelected ? 7 : 6, 0, Math.PI * 2);
          ctx.stroke();
          ctx.globalAlpha = 1;
          continue;
        }

        const radius =
          item.node.kind === "file"
            ? 3.1
            : item.node.kind === "bot"
            ? 3.4
            : item.node.kind === "rule"
            ? 2.7
            : 2.4;
        ctx.shadowColor = rgba(colors.accent, 0.9);
        ctx.shadowBlur = isSelected
          ? 16
          : isHit
          ? 14
          : item.node.kind === "file"
          ? 7
          : 4;
        ctx.fillStyle = isSelected
          ? rgba(colors.text, 1)
          : rgba(colors.accent, isHit ? 1 : 0.85);
        ctx.beginPath();
        ctx.arc(
          point.x,
          point.y,
          (isSelected ? radius + 0.9 : radius) + (isHit ? 0.8 : 0),
          0,
          Math.PI * 2,
        );
        ctx.fill();
        ctx.shadowBlur = 0;
      }
      ctx.globalAlpha = 1;
    };

    let frame = 0;
    if (reduced) {
      draw();
    } else {
      const loop = () => {
        draw();
        frame = window.requestAnimationFrame(loop);
      };
      frame = window.requestAnimationFrame(loop);
    }
    return () => window.cancelAnimationFrame(frame);
  }, [placed, positions, stageWidth, contentHeight, expandable]);

  return (
    <div className={styles.treeHost} ref={hostRef}>
      {view === "list" ? (
        <ul
          className={styles.treeList}
          role={ariaLabel ? "tree" : undefined}
          aria-label={ariaLabel}
        >
          {original.map((item) => {
            const isHit = hits?.has(item.node.id) ?? false;
            const isSelected = item.node.id === selectedId;
            return (
              <li
                key={item.node.id}
                className={cx(
                  styles.treeListRow,
                  isSelected && styles.treeListRowSelected,
                )}
                style={{ paddingLeft: `${item.depth * INDENT}px` }}
              >
                <button
                  type="button"
                  className={cx(
                    styles.treeListLabel,
                    isHit && styles.treeLabelHit,
                    item.node.kind === "bot" && styles.treeLabelBot,
                  )}
                  onClick={() => onSelect(item.node.id)}
                  title={item.node.meta ?? item.node.name}
                >
                  <span className={styles.treeLabelName}>{item.node.name}</span>
                  {item.node.meta ? (
                    <span className={styles.treeLabelMeta}>
                      {item.node.meta}
                    </span>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <div
          className={styles.treeStage}
          style={{ height: `${contentHeight}px`, width: `${stageWidth}px` }}
        >
          <canvas
            ref={canvasRef}
            className={styles.treeCanvas}
            aria-hidden="true"
          />
          <div
            className={styles.treeLabels}
            role={ariaLabel ? "tree" : undefined}
            aria-label={ariaLabel}
          >
            {placed.map((item) => {
              const point = positions.get(item.node.id);
              if (!point) return null;
              const isHit = hits?.has(item.node.id) ?? false;
              const isFolded = folded.has(item.node.id);
              return (
                <div key={item.node.id}>
                  {expandable.has(item.node.id) ? (
                    <button
                      type="button"
                      className={cx(
                        styles.treeToggle,
                        !isFolded && styles.treeToggleOpen,
                      )}
                      style={{
                        left: `${point.x - TOGGLE / 2}px`,
                        top: `${point.y - TOGGLE / 2}px`,
                        width: `${TOGGLE}px`,
                        height: `${TOGGLE}px`,
                      }}
                      aria-label={
                        isFolded
                          ? t("office.tree.expand", "展开")
                          : t("office.tree.collapse", "收起")
                      }
                      aria-expanded={!isFolded}
                      onClick={(event) => {
                        event.stopPropagation();
                        toggle(item.node.id);
                      }}
                    >
                      <ChevronRight size={12} strokeWidth={2} />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className={cx(
                      styles.treeLabel,
                      expandable.has(item.node.id) && styles.treeLabelParent,
                      item.node.id === selectedId && styles.treeLabelSelected,
                      isHit && styles.treeLabelHit,
                      item.node.kind === "bot" && styles.treeLabelBot,
                    )}
                    style={{
                      left: `${point.x + LABEL_OFFSET}px`,
                      top: `${point.y}px`,
                      maxWidth: `${labelMax}px`,
                    }}
                    onClick={() => handleLabelClick(item)}
                    title={item.node.meta ?? item.node.name}
                    ref={(element) => {
                      labelRefs.current.set(item.node.id, element);
                    }}
                  >
                    <span
                      className={styles.treeLabelName}
                      style={{ maxWidth: `${LABEL_NAME_MAX}px` }}
                    >
                      {item.node.name}
                    </span>
                    {item.node.meta ? (
                      <span className={styles.treeLabelMeta}>
                        {item.node.meta}
                      </span>
                    ) : null}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
