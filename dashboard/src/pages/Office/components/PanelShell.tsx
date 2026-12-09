/**
 * PanelShell — the one skeleton of the right pane.
 *
 * Every node used to render as "a title plus a table of fields". That left
 * the pane empty, said nothing about what the node *is*, and offered the
 * reader no next step. The shell gives every node the same parts, in this
 * order:
 *
 *   · head — what this node is: the name, **one** status marker, the
 *     actions of this node (one primary, the rest behind 更多);
 *   · facts — the main attributes of the node, so the first thing on the
 *     panel is *what this node is*;
 *   · body — the detail of the node: the file, the list, the ledger.
 *
 * The actions sit in the head row, not in a band of their own: the first
 * visual of the panel is the node, not a row of buttons.
 *
 * The panel does not stretch its content across the whole pane: a fact that
 * sits 900px away from its label is a fact nobody reads.
 */
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button, Dropdown } from "antd";
import { MoreHorizontal } from "lucide-react";
import styles from "../index.module.less";

export interface PanelAction {
  key: string;
  label: string;
  danger?: boolean;
  onSelect: () => void;
}

interface PrimaryAction {
  label: string;
  onClick: () => void;
  loading?: boolean;
  disabled?: boolean;
}

/**
 * The action next to the primary one.
 *
 * Some actions must not hide behind 更多: "同步到所有 bot" is the action the
 * reader came for, and a dropdown is one click too deep for it.
 */
interface SecondaryAction {
  label: string;
  onClick: () => void;
  loading?: boolean;
  disabled?: boolean;
}

/**
 * The actions of a node: one primary action, everything else behind 更多.
 *
 * The owner is here because two shapes need it — the panel shell and the
 * rule card — and the rule "one primary per block" has to hold in both.
 */
export function ActionMenu({
  primary,
  secondary,
  more,
}: {
  primary?: PrimaryAction;
  secondary?: SecondaryAction;
  more?: PanelAction[];
}) {
  const { t } = useTranslation();
  const items = (more ?? []).map((action) => ({
    key: action.key,
    label: action.label,
    danger: action.danger,
    onClick: action.onSelect,
  }));
  if (!primary && !secondary && items.length === 0) return null;

  return (
    <div className={styles.panelShellActions}>
      {primary ? (
        <Button
          type="primary"
          size="small"
          loading={primary.loading}
          disabled={primary.disabled}
          onClick={primary.onClick}
        >
          {primary.label}
        </Button>
      ) : null}
      {secondary ? (
        <Button
          size="small"
          loading={secondary.loading}
          disabled={secondary.disabled}
          onClick={secondary.onClick}
        >
          {secondary.label}
        </Button>
      ) : null}
      {items.length ? (
        <Dropdown menu={{ items }} trigger={["click"]} placement="bottomLeft">
          <Button
            size="small"
            icon={<MoreHorizontal size={13} />}
            aria-label={t("office.panel.more", "更多")}
          >
            {t("office.panel.more", "更多")}
          </Button>
        </Dropdown>
      ) : null}
    </div>
  );
}

interface PanelShellProps {
  title: string;
  status?: ReactNode;
  lead?: ReactNode;
  /** The main attributes of the node — the first thing on the panel. */
  facts?: ReactNode;
  primary?: PrimaryAction;
  more?: PanelAction[];
  /** The detail of the node — a node may have attributes and nothing else. */
  children?: ReactNode;
}

export default function PanelShell({
  title,
  status,
  lead,
  facts,
  primary,
  more,
  children,
}: PanelShellProps) {
  return (
    <div className={styles.panelShell}>
      <div className={styles.panelShellHead}>
        <div className={styles.panelShellTitleRow}>
          <h2 className={styles.panelShellTitle}>{title}</h2>
          {status}
          <ActionMenu primary={primary} more={more} />
        </div>
        {lead ? <p className={styles.panelShellLead}>{lead}</p> : null}
      </div>

      {facts ? <div className={styles.panelShellFacts}>{facts}</div> : null}

      {children ? (
        <div className={styles.panelShellBody}>{children}</div>
      ) : null}
    </div>
  );
}

export interface PanelListItem {
  id: string;
  name: string;
  meta?: string;
}

/**
 * A list of things, one per row, each row clickable.
 *
 * The groups in the tree ("own skills", "experience") used to show the bot's
 * root panel — clicking a folder did nothing. A folder lists its content,
 * and every row leads to it.
 */
export function PanelList({
  items,
  onSelect,
}: {
  items: PanelListItem[];
  onSelect: (id: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <ul className={styles.panelList}>
      {items.map((item) => (
        <li key={item.id}>
          <button
            type="button"
            className={styles.panelLink}
            onClick={() => onSelect(item.id)}
          >
            <span>{item.name}</span>
            {item.meta ? (
              <span className={styles.panelLinkMeta}>{item.meta}</span>
            ) : null}
          </button>
        </li>
      ))}
    </ul>
  );
}
