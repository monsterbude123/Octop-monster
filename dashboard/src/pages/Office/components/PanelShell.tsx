/**
 * PanelShell — the one skeleton of the right pane.
 *
 * Every node used to render as "a title plus a table of fields". That left
 * the pane empty, said nothing about what the node *is*, and offered the
 * reader no next step. The shell gives every node the same three parts:
 *
 *   · head — what this node is: the name, **one** status marker, and one
 *     line of positioning written as a fact (not as an adjective);
 *   · actions — one primary action, everything else behind 更多;
 *   · body — the real content of the node: the file, the list, the ledger.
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

interface PanelShellProps {
  title: string;
  status?: ReactNode;
  lead?: ReactNode;
  primary?: {
    label: string;
    onClick: () => void;
    loading?: boolean;
    disabled?: boolean;
  };
  more?: PanelAction[];
  children: ReactNode;
}

export default function PanelShell({
  title,
  status,
  lead,
  primary,
  more,
  children,
}: PanelShellProps) {
  const { t } = useTranslation();
  const items = (more ?? []).map((action) => ({
    key: action.key,
    label: action.label,
    danger: action.danger,
    onClick: action.onSelect,
  }));

  return (
    <div className={styles.panelShell}>
      <div className={styles.panelShellHead}>
        <div className={styles.panelShellTitleRow}>
          <h2 className={styles.panelShellTitle}>{title}</h2>
          {status}
        </div>
        {lead ? <p className={styles.panelShellLead}>{lead}</p> : null}
      </div>

      {primary || items.length ? (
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
          {items.length ? (
            <Dropdown
              menu={{ items }}
              trigger={["click"]}
              placement="bottomLeft"
            >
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
      ) : null}

      <div className={styles.panelShellBody}>{children}</div>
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
