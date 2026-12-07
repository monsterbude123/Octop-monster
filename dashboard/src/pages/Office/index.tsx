/**
 * Office page — the office layer of the office hierarchy (容器 | 宿主机).
 *
 * Shows what the whole instance agrees on: the global rules, the global
 * skills, the shared assets and the bot roster (including where each bot
 * works). The 「待审」 tab carries the review queue of the contract (§7).
 *
 * API (all via request() which already prefixes /api):
 *   GET  /health                     → instance identity
 *   GET  /office/rules               → rules (filterable by scope / status)
 *   GET  /office/rules/projections   → projection ledger (conflict / drift)
 *   GET  /office/rules/pending       → review queue (待审 tab)
 *   GET  /skill-packages             → global skill packages
 *   GET  /agents                     → bot roster (via AgentContext)
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Empty, Select, Skeleton, Tag } from "antd";
import PageShell from "../../layouts/PageShell";
import TabBar from "../../components/TabLabel/TabBar";
import {
  OctopCard,
  OctopCardDesc,
  OctopCardGrid,
  OctopCardHeader,
  OctopCardName,
  OctopCardNameRow,
  OctopCardTitleBlock,
} from "../../components/OctopCard/OctopCard";
import { officeRulesApi } from "../../api/modules/officeRules";
import { rootApi, type OctopHealth } from "../../api/modules/root";
import { skillPackagesApi } from "../../api/modules/skillPackages";
import type {
  OfficeRuleProjection,
  OfficeRuleScope,
  OfficeRuleSpec,
} from "../../api/types/officeRules";
import type { SkillPackage } from "../../api/types/skillPackage";
import { useAgent } from "../../context/AgentContext";
import PendingPanel from "./components/PendingPanel";
import RuleCard from "./components/RuleCard";
import { agentRootDir } from "./components/effectiveBaseline";
import { scopeLabel } from "./components/labels";
import styles from "./index.module.less";

type OfficeTab = "overview" | "pending";

const SCOPE_OPTIONS: { value: OfficeRuleScope | ""; label: string }[] = [
  { value: "", label: "全部层级" },
  { value: "office", label: "办公区级" },
  { value: "workspace", label: "工作区级" },
  { value: "project", label: "项目级" },
  { value: "agent", label: "bot 级" },
];

export default function OfficePage() {
  const { t } = useTranslation();
  const { agents } = useAgent();
  const [tab, setTab] = useState<OfficeTab>("overview");
  const [health, setHealth] = useState<OctopHealth | null>(null);
  const [rules, setRules] = useState<OfficeRuleSpec[]>([]);
  const [projections, setProjections] = useState<OfficeRuleProjection[]>([]);
  const [packages, setPackages] = useState<SkillPackage[]>([]);
  const [loading, setLoading] = useState(true);
  const [scope, setScope] = useState<OfficeRuleScope | "">("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [healthResult, rulesResult, projectionsResult, packagesResult] =
        await Promise.all([
          rootApi.getHealth().catch(() => null),
          officeRulesApi.list().catch(() => [] as OfficeRuleSpec[]),
          officeRulesApi.projections().catch(() => [] as OfficeRuleProjection[]),
          skillPackagesApi.list().catch(() => [] as SkillPackage[]),
        ]);
      setHealth(healthResult);
      setRules(rulesResult);
      setProjections(projectionsResult);
      setPackages(packagesResult);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const projectionsByRule = useMemo(() => {
    const map = new Map<string, OfficeRuleProjection[]>();
    for (const projection of projections) {
      const list = map.get(projection.rule_id) ?? [];
      list.push(projection);
      map.set(projection.rule_id, list);
    }
    return map;
  }, [projections]);

  const visibleRules = useMemo(
    () => (scope ? rules.filter((rule) => rule.scope === scope) : rules),
    [rules, scope],
  );

  /** How many bots mount a global skill package. */
  const mountCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const agent of agents) {
      for (const packageId of agent.skill_package_ids ?? []) {
        counts.set(packageId, (counts.get(packageId) ?? 0) + 1);
      }
    }
    return counts;
  }, [agents]);

  const sharedPackages = packages.filter((pkg) => pkg.shared);
  const sharedAgents = agents.filter((agent) => agent.is_shared);

  return (
    <PageShell.Tabbed
      title={t("office.title", "办公区")}
      subtitle={t(
        "office.subtitle",
        "容器 / 宿主机层：全局规则、全局 skills、共享资产与 bot 名册",
      )}
      tabBar={
        <TabBar
          plain
          activeKey={tab}
          onChange={(key) => setTab(key as OfficeTab)}
          tabs={[
            { key: "overview", labelKey: "office.tabs.overview" },
            { key: "pending", labelKey: "office.tabs.pending" },
          ]}
        />
      }
    >
      {tab === "overview" ? (
        <div className={styles.officeBody}>
          {/* 实例身份 */}
          <section className={styles.officeSection}>
            <h2 className={styles.officeSectionTitle}>
              {t("office.identity.title", "实例身份")}
            </h2>
            <OctopCard className={styles.identityCard}>
              <OctopCardDesc compact>
                <div className={styles.identityFacts}>
                  <span>
                    <span className={styles.ruleFactLabel}>
                      {t("office.identity.status", "状态")}
                    </span>
                    {health?.ok
                      ? t("office.identity.ok", "运行中")
                      : t("office.identity.unknown", "未知")}
                  </span>
                  <span>
                    <span className={styles.ruleFactLabel}>
                      {t("office.identity.db", "数据库")}
                    </span>
                    {health?.db
                      ? t("office.identity.connected", "已连接")
                      : t("office.identity.unknown", "未知")}
                  </span>
                  <span>
                    <span className={styles.ruleFactLabel}>
                      {t("office.identity.users", "用户数")}
                    </span>
                    {health?.users_loaded ?? "-"}
                  </span>
                  <span>
                    <span className={styles.ruleFactLabel}>
                      {t("office.identity.agents", "bot 数")}
                    </span>
                    {health?.agents_running ?? "-"}
                  </span>
                  <span>
                    <span className={styles.ruleFactLabel}>
                      {t("office.identity.channels", "通道")}
                    </span>
                    {health?.channels?.length ?? 0}
                  </span>
                </div>
              </OctopCardDesc>
            </OctopCard>
          </section>

          {/* 全局规则 */}
          <section className={styles.officeSection}>
            <div className={styles.officeSectionHead}>
              <h2 className={styles.officeSectionTitle}>
                {t("office.rules.title", "全局规则")}
              </h2>
              <Select
                value={scope}
                onChange={setScope}
                options={SCOPE_OPTIONS.map((option) => ({
                  value: option.value,
                  label:
                    option.value === ""
                      ? t("office.rules.allScopes", "全部层级")
                      : scopeLabel(option.value, t),
                }))}
                className={styles.officeScopeSelect}
                aria-label={t("office.rules.scopeFilter", "层级筛选")}
              />
            </div>
            {loading && rules.length === 0 ? (
              <Skeleton active />
            ) : visibleRules.length === 0 ? (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={t("office.rules.empty", "还没有规则")}
              />
            ) : (
              <div className={styles.ruleList}>
                {visibleRules.map((rule) => (
                  <RuleCard
                    key={rule.rule_id}
                    rule={rule}
                    projections={projectionsByRule.get(rule.rule_id) ?? []}
                  />
                ))}
              </div>
            )}
          </section>

          {/* 全局 skills */}
          <section className={styles.officeSection}>
            <h2 className={styles.officeSectionTitle}>
              {t("office.skills.title", "全局 skills")}
            </h2>
            {loading && packages.length === 0 ? (
              <Skeleton active />
            ) : packages.length === 0 ? (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={t("office.skills.empty", "还没有全局 skill 包")}
              />
            ) : (
              <OctopCardGrid className={styles.officeGrid}>
                {packages.map((pkg) => {
                  const mounted = mountCounts.get(pkg.id) ?? 0;
                  return (
                    <OctopCard key={pkg.id}>
                      <OctopCardHeader centered>
                        <OctopCardTitleBlock>
                          <OctopCardNameRow>
                            <OctopCardName>{pkg.name}</OctopCardName>
                            {pkg.shared ? (
                              <Tag color="blue">
                                {t("office.assets.shared", "共享")}
                              </Tag>
                            ) : null}
                          </OctopCardNameRow>
                        </OctopCardTitleBlock>
                      </OctopCardHeader>
                      <OctopCardDesc compact>
                        <div className={styles.identityFacts}>
                          <span>
                            <span className={styles.ruleFactLabel}>
                              {t("office.skills.count", "skill 数")}
                            </span>
                            {pkg.skill_count}
                          </span>
                          <span>
                            <span className={styles.ruleFactLabel}>
                              {t("office.skills.mountStatus", "挂载状态")}
                            </span>
                            {mounted > 0
                              ? t(
                                  "office.skills.mounted",
                                  "已挂载 {{n}} 个 bot",
                                  { n: mounted },
                                )
                              : t("office.skills.unmounted", "未挂载")}
                          </span>
                        </div>
                      </OctopCardDesc>
                    </OctopCard>
                  );
                })}
              </OctopCardGrid>
            )}
          </section>

          {/* 共享资产 */}
          <section className={styles.officeSection}>
            <h2 className={styles.officeSectionTitle}>
              {t("office.assets.title", "共享资产")}
            </h2>
            {sharedPackages.length === 0 && sharedAgents.length === 0 ? (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={t("office.assets.empty", "还没有共享资产")}
              />
            ) : (
              <div className={styles.officeAssetList}>
                {sharedPackages.map((pkg) => (
                  <Tag key={`pkg-${pkg.id}`} color="blue">
                    {pkg.name}
                  </Tag>
                ))}
                {sharedAgents.map((agent) => (
                  <Tag key={`agent-${agent.agent_id}`} color="cyan">
                    {agent.name}
                  </Tag>
                ))}
              </div>
            )}
          </section>

          {/* bot 名册 */}
          <section className={styles.officeSection}>
            <h2 className={styles.officeSectionTitle}>
              {t("office.roster.title", "bot 名册")}
            </h2>
            {agents.length === 0 ? (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={t("office.roster.empty", "还没有 bot")}
              />
            ) : (
              <OctopCardGrid className={styles.officeGrid}>
                {agents.map((agent) => {
                  const rootDir = agentRootDir(agent);
                  return (
                    <OctopCard key={agent.agent_id}>
                      <OctopCardHeader centered>
                        <OctopCardTitleBlock>
                          <OctopCardNameRow>
                            <OctopCardName>{agent.name}</OctopCardName>
                            <Link
                              className={styles.officeAgentLink}
                              to={`/office/agents/${encodeURIComponent(agent.agent_id)}`}
                            >
                              {t("office.roster.open", "进入")}
                            </Link>
                          </OctopCardNameRow>
                        </OctopCardTitleBlock>
                      </OctopCardHeader>
                      <OctopCardDesc compact>
                        <div className={styles.identityFacts}>
                          <span>
                            <span className={styles.ruleFactLabel}>
                              {t("office.roster.workspace", "办公工作区")}
                            </span>
                            {rootDir ?? t("office.roster.workspaceUnknown", "未绑定工作区")}
                          </span>
                        </div>
                      </OctopCardDesc>
                    </OctopCard>
                  );
                })}
              </OctopCardGrid>
            )}
          </section>
        </div>
      ) : (
        <PendingPanel agents={agents} onReviewed={() => void load()} />
      )}
    </PageShell.Tabbed>
  );
}
