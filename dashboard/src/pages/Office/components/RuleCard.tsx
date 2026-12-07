/**
 * RuleCard — one office rule with its provenance.
 *
 * Every rule must answer three questions (contract §7): which layer it comes
 * from, which file it was projected into, and whether it is effective.
 *
 * The card shows **one** status marker (StatusChip — icon + text + token
 * colour) instead of the old state capsule plus projection tag, the rule text
 * is rendered as Markdown through the shared renderer, and the projection
 * ledger became a table whose reason can be read to the end.
 */
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  OctopCard,
  OctopCardDesc,
  OctopCardHeader,
  OctopCardHeaderActions,
  OctopCardId,
  OctopCardName,
  OctopCardNameRow,
  OctopCardTitleBlock,
} from "../../../components/OctopCard/OctopCard";
import type {
  OfficeRuleProjection,
  OfficeRuleSpec,
} from "../../../api/types/officeRules";
import { effectiveStatus, scopeLabel } from "./labels";
import FactGrid from "./FactGrid";
import ProjectionTable from "./ProjectionTable";
import RuleBody from "./RuleBody";
import ScopeChip from "./ScopeChip";
import StatusChip from "./StatusChip";
import styles from "../index.module.less";

interface RuleCardProps {
  rule: OfficeRuleSpec;
  projections: OfficeRuleProjection[];
  actions?: ReactNode;
}

export default function RuleCard({
  rule,
  projections,
  actions,
}: RuleCardProps) {
  const { t } = useTranslation();
  const status = effectiveStatus(rule, projections);
  const targets = projections.map((p) => p.target_path).filter(Boolean);

  return (
    <OctopCard className={styles.ruleCard}>
      <OctopCardHeader>
        <OctopCardTitleBlock>
          <OctopCardNameRow>
            <OctopCardName>
              {rule.title || t("office.rule.untitled", "未命名规范")}
            </OctopCardName>
            <StatusChip kind={status.kind} state={status.state} t={t} />
            <ScopeChip label={scopeLabel(rule.scope, t)} />
          </OctopCardNameRow>
          <OctopCardId
            value={rule.rule_id}
            label={t("office.rule.idLabel", "规则 ID")}
          />
        </OctopCardTitleBlock>
        {actions ? (
          <OctopCardHeaderActions>{actions}</OctopCardHeaderActions>
        ) : null}
      </OctopCardHeader>

      <OctopCardDesc compact>
        <FactGrid
          items={[
            {
              label: t("office.rule.sourceFile", "来源文件"),
              value:
                targets.length === 0
                  ? t("office.rule.noProjection", "尚未投影到任何落点")
                  : targets.length === 1
                  ? targets[0]
                  : `${targets[0]} ${t(
                      "office.rule.targetMore",
                      "等 {{n}} 个",
                      {
                        n: targets.length,
                      },
                    )}`,
            },
            {
              label: t("office.rule.version", "版本"),
              value: rule.version,
            },
            {
              label: t("office.rule.targets", "落点"),
              value: t("office.rule.targetCount", "{{n}} 个", {
                n: projections.length,
              }),
            },
          ]}
        />
      </OctopCardDesc>

      {projections.length > 0 ? (
        <ProjectionTable projections={projections} t={t} />
      ) : null}

      <RuleBody
        content={rule.content}
        expandLabel={t("office.rule.expandBody", "展开全文")}
        collapseLabel={t("office.rule.collapseBody", "收起正文")}
      />
    </OctopCard>
  );
}
