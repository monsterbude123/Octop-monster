/**
 * RuleCard — one office rule with its provenance.
 *
 * Every rule must answer three questions (contract §7): which layer it comes
 * from, which file it was projected into, and whether it is effective.
 *
 * The card is ordered by what the reader came for:
 *
 *   · head — the name, **one** status marker, the scope and the actions;
 *   · body — **the rule text itself**, open by default: a rule is opened to
 *     be read, not to be summarised;
 *   · meta — the internal identifiers (rule id, source file, version) and
 *     the projection table, folded away by default.
 *
 * The old order put the metadata grid and a 17-row projection table between
 * the reader and the text: the content was the last thing on the card and
 * collapsed to a first paragraph that happened to repeat the title. This is
 * "内容直出 + 减法" — the text is the body, the identifiers are a folded
 * detail (内部标识进折叠区).
 */
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button, Input } from "antd";
import {
  OctopCard,
  OctopCardHeader,
  OctopCardHeaderActions,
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
  /**
   * The in-place editor of the rule text.
   *
   * The editor is **in the card**, not in a dialog: the reader edits the text
   * where he reads it, and the save that syncs it to every bot is one click
   * next to the text he just wrote.
   */
  editor?: {
    /** The text being edited. */
    value: string;
    onChange: (value: string) => void;
    /** Save the text as a draft (version +1, back to draft). */
    onSave: () => void;
    /** Save the text and push it to every bot. */
    onSaveAndSync?: () => void;
    /** Leave the editor without saving. */
    onCancel: () => void;
    busy?: boolean;
  };
}

export default function RuleCard({
  rule,
  projections,
  actions,
  editor,
}: RuleCardProps) {
  const { t } = useTranslation();
  const status = effectiveStatus(rule, projections);
  const { scope } = rule;
  const targets = projections.map((p) => p.target_path).filter(Boolean);
  // the identifiers and the ledger are a detail — folded until asked for
  const [metaOpen, setMetaOpen] = useState(false);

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
        </OctopCardTitleBlock>
        {actions ? (
          <OctopCardHeaderActions>{actions}</OctopCardHeaderActions>
        ) : null}
      </OctopCardHeader>

      {/* the content itself — the reason the reader opened this node.
          It is NOT in OctopCardDesc: that slot is a fixed 44px, two-line
          clamp, so the rule text would be cut to two lines. */}
      {editor ? (
        /* the editor takes the place of the text — the rule is edited where
           it is read, not in a dialog on top of the page. */
        <div className={styles.ruleEditor}>
          <Input.TextArea
            className={styles.ruleEditorTextarea}
            rows={12}
            value={editor.value}
            onChange={(event) => editor.onChange(event.target.value)}
            aria-label={t("office.rule.editTitle", "编辑规范正文")}
          />
          <div className={styles.ruleEditorActions}>
            <Button
              type="primary"
              size="small"
              loading={editor.busy}
              onClick={editor.onSave}
            >
              {t("office.rule.saveDraft", "保存为草稿")}
            </Button>
            {editor.onSaveAndSync ? (
              <Button
                size="small"
                loading={editor.busy}
                onClick={editor.onSaveAndSync}
              >
                {scope === "office"
                  ? t("office.rule.saveAndSync", "保存并同步到所有 bot")
                  : t("office.rule.saveAndSyncLanding", "保存并同步到所有落点")}
              </Button>
            ) : null}
            <Button size="small" onClick={editor.onCancel}>
              {t("common.cancel", "取消")}
            </Button>
          </div>
          <p className={styles.ruleEditorHint}>
            {t(
              "office.rule.editHint",
              "改正文 = 版本 +1 并回到「草稿」，要走提交待审才生效。",
            )}
          </p>
        </div>
      ) : (
        <RuleBody
          content={rule.content}
          className={styles.ruleBodyHero}
          expandLabel={t("office.rule.expandBody", "展开全文")}
          collapseLabel={t("office.rule.collapseBody", "收起正文")}
        />
      )}

      {/* internal identifiers and the projection ledger — folded away */}
      <div className={styles.ruleMeta}>
        <button
          type="button"
          className={styles.ruleMetaToggle}
          aria-expanded={metaOpen}
          onClick={() => setMetaOpen((value) => !value)}
        >
          <span>{t("office.rule.meta", "元数据与落点")}</span>
          <span className={styles.ruleMetaSummary}>
            {t("office.rule.metaSummary", "版本 {{v}} · 落点 {{n}} 个", {
              v: rule.version,
              n: projections.length,
            })}
          </span>
        </button>
        {metaOpen ? (
          <div className={styles.ruleMetaBody}>
            <FactGrid
              items={[
                {
                  label: t("office.rule.idLabel", "规则 ID"),
                  value: rule.rule_id,
                },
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
              ]}
            />
            {projections.length > 0 ? (
              <ProjectionTable projections={projections} t={t} />
            ) : null}
          </div>
        ) : null}
      </div>
    </OctopCard>
  );
}
