/**
 * RuleCard — one office rule with its provenance.
 *
 * Every rule must answer three questions (contract §7): which layer it comes
 * from, which file it was projected into, and whether it is effective.
 */
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Tag } from "antd";
import {
  OctopCard,
  OctopCardDesc,
  OctopCardHeader,
  OctopCardHeaderActions,
  OctopCardId,
  OctopCardName,
  OctopCardNameRow,
  OctopCardState,
  OctopCardTitleBlock,
} from "../../../components/OctopCard/OctopCard";
import type {
  OfficeRuleProjection,
  OfficeRuleSpec,
} from "../../../api/types/officeRules";
import {
  projectionStateColor,
  projectionStateLabel,
  scopeLabel,
  statusLabel,
  summarizeProjection,
} from "./labels";
import styles from "../index.module.less";

interface RuleCardProps {
  rule: OfficeRuleSpec;
  projections: OfficeRuleProjection[];
  actions?: ReactNode;
}

export default function RuleCard({ rule, projections, actions }: RuleCardProps) {
  const { t } = useTranslation();
  const summary = summarizeProjection(
    projections.map((p) => p.state),
    t,
  );
  const targets = projections.map((p) => p.target_path).filter(Boolean);

  return (
    <OctopCard className={styles.ruleCard}>
      <OctopCardHeader>
        <OctopCardTitleBlock>
          <OctopCardNameRow>
            <OctopCardName>
              {rule.title || t("office.rule.untitled", "未命名规范")}
            </OctopCardName>
            <OctopCardState className={styles.ruleState}>
              {statusLabel(rule.status, t)}
            </OctopCardState>
            <Tag color={scopeTagColor(rule.scope)} className={styles.ruleTag}>
              {scopeLabel(rule.scope, t)}
            </Tag>
          </OctopCardNameRow>
          <OctopCardId
            value={rule.rule_id}
            label={t("office.rule.idLabel", "规则 ID")}
          />
        </OctopCardTitleBlock>
        {actions ? <OctopCardHeaderActions>{actions}</OctopCardHeaderActions> : null}
      </OctopCardHeader>

      <OctopCardDesc compact>
        <div className={styles.ruleFacts}>
          <span className={styles.ruleFact}>
            <span className={styles.ruleFactLabel}>
              {t("office.rule.sourceLayer", "来源层")}
            </span>
            {scopeLabel(rule.scope, t)}
          </span>
          <span className={styles.ruleFact}>
            <span className={styles.ruleFactLabel}>
              {t("office.rule.sourceFile", "来源文件")}
            </span>
            {targets.length > 0
              ? targets.join(" · ")
              : t("office.rule.noProjection", "尚未投影到任何落点")}
          </span>
          <span className={styles.ruleFact}>
            <span className={styles.ruleFactLabel}>
              {t("office.rule.projection", "投影状态")}
            </span>
            <Tag color={projectionStateColor(summary.state)}>
              {summary.text}
            </Tag>
          </span>
          <span className={styles.ruleFact}>
            <span className={styles.ruleFactLabel}>
              {t("office.rule.version", "版本")}
            </span>
            {rule.version}
          </span>
        </div>
      </OctopCardDesc>

      {projections.length > 0 ? (
        <ul className={styles.projectionList}>
          {projections.map((p) => (
            <li key={`${p.target_kind}:${p.target_id}`} className={styles.projectionRow}>
              <Tag color={projectionStateColor(p.state)}>
                {projectionStateLabel(p.state, t)}
              </Tag>
              <span className={styles.projectionPath} title={p.target_path}>
                {p.target_path}
              </span>
              {p.detail ? (
                <span className={styles.projectionDetail}>{p.detail}</span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      <pre className={styles.ruleContent}>{rule.content}</pre>
    </OctopCard>
  );
}

function scopeTagColor(scope: string): string {
  switch (scope) {
    case "office":
      return "geekblue";
    case "workspace":
      return "cyan";
    case "project":
      return "purple";
    case "agent":
      return "gold";
    default:
      return "default";
  }
}
