/**
 * RuleBody — the rule text, rendered as Markdown.
 *
 * Before this component the office pages printed the rule text into a bare
 * pre element, which threw away every bit of structure of the Markdown source
 * (contract §8 asks for the full rule text to be readable). The owner is the
 * app-wide `components/Markdown` renderer — it is reused as-is, never forked.
 *
 * The body starts collapsed on the first paragraph and offers "展开全文", so a
 * long rule does not push the rest of the card out of the screen.
 */
import { useMemo, useState } from "react";
import Markdown from "../../../components/Markdown";
import styles from "../index.module.less";

interface RuleBodyProps {
  /** Markdown source of the rule / file. */
  content: string;
  /** Label of the "expand" affordance. */
  expandLabel: string;
  /** Label of the "collapse" affordance. */
  collapseLabel: string;
  className?: string;
  /**
   * Open the whole text on the first render.
   *
   * A rule is opened to be read — the reader who clicks a rule wants the
   * rule, not a summary of it. The toggle stays, so a long text can still
   * be folded back to its first paragraph.
   */
  defaultExpanded?: boolean;
}

/** First non-empty paragraph of a Markdown source. */
function firstParagraph(content: string): string {
  const blocks = content
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean);
  return blocks.length > 0 ? blocks[0] : "";
}

export default function RuleBody({
  content,
  expandLabel,
  collapseLabel,
  className,
  defaultExpanded = false,
}: RuleBodyProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const text = content ?? "";
  const lead = useMemo(() => firstParagraph(text), [text]);
  const collapsible = lead.length > 0 && lead.length < text.trim().length;

  return (
    <div className={[styles.ruleBody, className].filter(Boolean).join(" ")}>
      <div className={styles.ruleBodyInner}>
        <Markdown
          content={expanded || !collapsible ? text : lead}
          className={styles.ruleBodyMarkdown}
        />
      </div>
      {collapsible ? (
        <button
          type="button"
          className={styles.ruleBodyToggle}
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? collapseLabel : expandLabel}
        </button>
      ) : null}
    </div>
  );
}
