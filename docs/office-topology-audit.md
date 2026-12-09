# 办公区三层页面 · UIUX 拓扑审计

## §0 范围与跳过声明

- 审计对象：`dashboard/src/pages/Office/**` 共 23 个源文件（其中测试文件 3 个，单列，不计入孤儿与暴露面） + 其引用的 API 能力面（551 个方法 / 54 个 bot 字段）。
- 入口集合与依据：产品导航 `dashboard/src/routes/index.tsx` 的 `/office` `/office/workspaces/:workspaceId` `/office/agents/:agentId` 三条路由；BFS 从 router 文件出发，靠导入边 + JSX 组件边扩散（依据 = router 源码，非随手挑）。
- BFS 跳数上限：3（默认值，过大会被动态段扩散污染）。
- 维度 3 临时入口暴露：**适用**（路由表 + 页面文件双查）。
- 维度 4 生产屏蔽：**部分适用** —— 判运行时守卫与 noindex 两项；本仓 dashboard 是纯 SPA，无中间件层，路径级屏蔽不适用；`export const dynamic` 属服务端渲染声明，与可访问性无关，不计为屏蔽。
- 维度 5 设计稿与生产差异：**不适用** —— 仓内没有设计稿树（未找到 design/figma/prototypes 目录或 .fig/.sketch 文件），没有可比对的基准。

## §1 总览

| 维度 | 状态 | 数 | 占比 |
|---|---|---|---|
| 1 入站引用 | 适用 | 裁定能力已接 1/8（P0 1/1） · 裁定字段已展示 6/8（P0 3/3） · 办公区相关能力零引用 48 项 · bot 字段零展示 44 项 | — |
| 2 可达性 | 适用 | REACHABLE 20 / 软孤儿 0 / 硬孤儿 0 （共 20 个 Office 文件） | 可达 100% |
| 3 临时入口暴露 | 适用 | 暴露 1 项 | — |
| 4 生产屏蔽 | 部分适用 | 运行时守卫 0 处 / 中间件重写 不适用 / noindex 无 / 动态渲染 不适用 | — |
| 5 设计稿与生产差异 | 不适用 | 设计稿资产 0 项 | — |

## §2 维度 1 入站引用

### 2.1 裁定清单：办公区「应该接」却没接的 API 能力

| 能力 | 优先级 | 判定理由 | 现状 |
|---|---|---|---|
| `skillPackagesApi.get` | P0 | skill 包面板要回答「这个包里到底装了什么」，唯一数据源是包详情里的 skills 清单 | 已接（1 次） |
| `skillPackagesApi.listSkillTree` | P2 | 包内单个 skill 的文件树 —— 本轮不做，收益低于噪声 | **未接** |
| `skillPackagesApi.getSkill` | P2 | 包内单个 skill 的 SKILL.md —— 本轮不做 | **未接** |
| `skillPackagesApi.readSkillFile` | P2 | 包内 skill 的文件内容 —— 本轮不做 | **未接** |
| `skillPackagesApi.listMounted` | P2 | bot 挂了哪些包 —— 已能从 agent.skill_package_ids 反查，不必再发一次请求 | **未接** |
| `skillPackagesApi.replaceMounted` | P2 | 改挂载 —— 写操作，不在「看清现状」的范围内 | **未接** |
| `skillPackagesApi.copyToWorkspace` | P2 | 把包复制进 bot —— 写操作 | **未接** |
| `skillPackagesApi.exportPackage` | P2 | 导出包 —— 下载动作，留在 skill 包专页 | **未接** |

### 2.2 裁定清单：bot 记录上有、办公区面板没展示的字段

| 字段 | 优先级 | 判定理由 | 现状 |
|---|---|---|---|
| `description` | P0 | bot 是干什么的 —— 名字之外的第一句说明 | 已展示（1 次） |
| `state` | P0 | bot 此刻在不在跑 | 已展示（3 次） |
| `default_model` | P1 | 这个 bot 默认用哪个模型 | 已展示（1 次） |
| `owner_username` | P1 | 谁拥有它 —— 决定谁能改 | 已展示（1 次） |
| `is_shared` | P1 | 是否共享给了别人 | 已展示（1 次） |
| `visibility` | P1 | 共享给谁（全员 / 分组 / 仅自己） | **未展示** |
| `skill_package_ids` | P0 | 它挂了哪些全局 skill 包 | 已展示（2 次） |
| `last_active` | P2 | 最近活跃时间 —— 有时间戳但无相对表述，先不做 | **未展示** |

### 2.3 全量零引用（办公区语义相关 API 48 项 / bot 字段 44 项）

零引用不等于缺陷 —— 多数能力属于别的页面（skill 包专页、工作区编辑器）。真正的问题是**裁定清单里那些应该接的没接**，见 2.1 / 2.2。

**决策清单（维度 1）**

- P0 `skillPackagesApi.get` → `pkg:` 面板直出包内 skill 清单。
- P0 `skill_package_ids` → `pkg:` 面板直出挂载它的 bot 名单。
- P0 `description` / `state` → `bot:` 面板事实位。
- P1 `default_model` / `owner_username` / `is_shared` / `visibility` → `bot:` 面板事实位。
- P2 其余能力（包内文件树、写操作、导出）明确记为「不在本轮范围」，不挂 P0。

## §3 维度 2 可达性（REACHABLE / 软孤儿 / 硬孤儿）

- 入口：`dashboard/src/routes/index.tsx`
- REACHABLE（20）：`dashboard/src/pages/Office/Agent.tsx`、`dashboard/src/pages/Office/Workspace.tsx`、`dashboard/src/pages/Office/components/ApprovalPanel.tsx`、`dashboard/src/pages/Office/components/FactGrid.tsx`、`dashboard/src/pages/Office/components/PanelShell.tsx`、`dashboard/src/pages/Office/components/PendingPanel.tsx`、`dashboard/src/pages/Office/components/ProjectionTable.tsx`、`dashboard/src/pages/Office/components/RuleBody.tsx`、`dashboard/src/pages/Office/components/RuleCard.tsx`、`dashboard/src/pages/Office/components/RuleTree.tsx`、`dashboard/src/pages/Office/components/ScopeChip.tsx`、`dashboard/src/pages/Office/components/StatusChip.tsx`、`dashboard/src/pages/Office/components/TreeFoot.tsx`、`dashboard/src/pages/Office/components/TreePane.tsx`、`dashboard/src/pages/Office/components/approval.ts`、`dashboard/src/pages/Office/components/effectiveBaseline.ts`、`dashboard/src/pages/Office/components/labels.ts`、`dashboard/src/pages/Office/components/officeTree.ts`、`dashboard/src/pages/Office/components/treeTypes.ts`、`dashboard/src/pages/Office/index.tsx`
- 软孤儿（0）：无
- 硬孤儿（0）：无

### 3.1 交互面清单（用户能碰到的动作）

- 已存在 42 项 / 缺失 0 项（共 42 项）

| 交互 | 归属文件 | 状态 | 文件可达 |
|---|---|---|---|
| 点树标签选中节点 | `RuleTree.tsx` | 在位 | 是 |
| 点节点圆点上的 chevron 折叠 | `RuleTree.tsx` | 在位 | 是 |
| 点标签本身即展开/折叠 | `RuleTree.tsx` | 在位 | 是 |
| 选中时自动展开祖先链 | `RuleTree.tsx` | 在位 | 是 |
| 树按层级缩进而非按 depth 分列 | `RuleTree.tsx` | 在位 | 是 |
| 树形 / 列表 形态切换 | `TreePane.tsx` | 在位 | 是 |
| 全部展开 | `TreePane.tsx` | 在位 | 是 |
| 全部收起 | `TreePane.tsx` | 在位 | 是 |
| 搜索 | `TreePane.tsx` | 在位 | 是 |
| 面板 · 内容页签 | `index.tsx` | 在位 | 是 |
| 面板 · 审批页签 | `index.tsx` | 在位 | 是 |
| 面板 · 投影台账页签 | `index.tsx` | 在位 | 是 |
| 规则 · 编辑内容 | `index.tsx` | 在位 | 是 |
| 规则 · 提交待审 | `index.tsx` | 在位 | 是 |
| 规则 · 对账落点 | `index.tsx` | 在位 | 是 |
| 新建规范 | `index.tsx` | 在位 | 是 |
| 面包屑跳转 | `index.tsx` | 在位 | 是 |
| 加载失败重试 | `index.tsx` | 在位 | 是 |
| skill 包 · 拉包详情 | `index.tsx` | 在位 | 是 |
| skill 包 · 包内 skill 清单 | `index.tsx` | 在位 | 是 |
| skill 包 · 挂载它的 bot 名单 | `index.tsx` | 在位 | 是 |
| bot · 真实属性（描述/状态/模型/归属） | `index.tsx` | 在位 | 是 |
| 工作区 · 项目 AGENTS.md 正文 | `Workspace.tsx` | 在位 | 是 |
| 工作区 · 进入 bot | `Workspace.tsx` | 在位 | 是 |
| bot · SKILL.md 正文 | `Agent.tsx` | 在位 | 是 |
| bot · 子代理下钻 | `Agent.tsx` | 在位 | 是 |
| bot · 轨迹 | `Agent.tsx` | 在位 | 是 |
| bot · 记忆 | `Agent.tsx` | 在位 | 是 |
| bot · 文件改动 | `Agent.tsx` | 在位 | 是 |
| bot 跳转（正文里的普通链接，不是面板头的主按钮） | `index.tsx` | 在位 | 是 |
| 搜索过滤（命中 + 到根路径，其余移除） | `TreePane.tsx` | 在位 | 是 |
| 命中节点的祖先自动展开（命中一定可见） | `RuleTree.tsx` | 在位 | 是 |
| 选中滚进视野（任何来源的选中） | `RuleTree.tsx` | 在位 | 是 |
| 投影台账随选中（按节点取数） | `index.tsx` | 在位 | 是 |
| 页脚计数可点（每个数都是一个入口） | `TreeFoot.tsx` | 在位 | 是 |
| 规则卡 · 正文直出为卡片主体 | `RuleCard.tsx` | 在位 | 是 |
| 规则卡 · 正文默认全文（打开就是全文，没有「展开全文」这一步） | `RuleBody.tsx` | 在位 | 是 |
| 规则卡 · 正文就地编辑（编辑区在卡片正文位置，不是弹窗） | `RuleCard.tsx` | 在位 | 是 |
| 规则卡 · 「同步到所有 bot」直接可见（次级按钮，不在「更多」下拉里） | `index.tsx` | 在位 | 是 |
| 规则卡 · 内部标识与投影台账默认收起 | `RuleCard.tsx` | 在位 | 是 |
| 规则卡 · 折叠行带版本与落点数（收起也不丢信息） | `RuleCard.tsx` | 在位 | 是 |
| 规则卡 · 正文不套内层滚动（在面板滚动里流） | `index.module.less` | 在位 | 否 |

**决策清单（维度 2）**


## §4 维度 3 临时入口暴露

| 类型 | 位置 | 目标 |
|---|---|---|
| route | `dashboard/src/routes/index.tsx` | `/pwa-debug` |

## §5 维度 4 生产屏蔽

| 形态 | 适用 | 状态 |
|---|---|---|
| 运行时守卫 | 是 | 0 处文件含 NODE_ENV 守卫 |
| 中间件重写 | 不适用 | dashboard 为纯 SPA，无中间件层 |
| noindex 元信息 | 是 | 未声明 |
| 动态渲染声明 | 不适用 | 与可访问性无关，不计为屏蔽 |

## §6 维度 5 设计稿与生产差异

不适用 —— 设计稿资产 0 项，无可比对基准。本仓的设计真源是 `docs/office-rules-contract.md` 的交互契约段，属文档契约而非视觉设计稿。

## §7 用户点名项（单列）

| 用户原话 | 修复前判定 | 修复后状态 | 证据 |
|---|---|---|---|
| 「点击之后不会继续展开了」 | 展开能力只挂在节点圆点的 18px chevron 上，点标签只做选中，不改变树的展开态 | 已修：点标签即选中并展开/折叠；选中时自动展开祖先链 | 维度 2：「点标签本身即展开/折叠」「选中时自动展开祖先链」由缺口转为在位，chevron 折叠保留 |
| 「点击到节点看到的内容，没有任何价值」 | skill 包面板只有 3 个计数属性，bot 面板只有 2 个属性 + 一个「进入」链接 | 已修：包面板直出包内 skill 清单 + 挂载它的 bot；bot 面板直出描述/状态/模型/归属/共享 + 适用规则 + 挂载的包 | 维度 1：裁定能力已接 1/8，裁定字段已展示 6/8 |
| 「列表切换树形，显示不正常」 | 树形按 depth 分列排布，根在左、叶子被推到远端，呈斜坡而非树；列表按 depth×14px 缩进，两种形态口径不一致 | 已修：树形改层级缩进（每层 18px），与列表同口径 | 维度 2：「树按层级缩进而非按 depth 分列」由缺口转为在位 |
| 「那个进入按钮看着很违和，也不符合语境」 | 跳转被做成面板头的**实心主按钮**「进 入」——头属于节点本身，跳转不是节点的属性；且全站两种形态（办公区页是按钮、工作区页是链接） | 已修：跳转降级为正文里的普通链接「打开这个 bot 的主页」，全站形态统一；antd 两字按钮的空格在 provider 一次性关掉（不再出现「进 入」「更 多」） | 维度 2：「bot 跳转（正文里的普通链接）」在位；门禁 no-jump-primary-action / no-two-char-button-space |
| 「其他的主要是便利度上看着不符合平时的工作习惯」 | 搜索命中看不见、计数与可见内容矛盾、选中看不见自己点了哪、台账与当前节点无关、两页「适用规则」口径不同、工作区级规则显示 0 条 | 已修：搜索=过滤+定位（计数与高亮同源）、命中祖先自动展开、选中滚进视野、台账随选中、页脚计数可点；「适用规则」由 officeTree.ts 一处判定，工作区规则按路径包含关系归属 | 维度 2：六项交互面在位；门禁新增 6 条断言（17 → 23 条） |
| 「内容区域还需要优化，突出内容本体」 | 规则卡把元数据格 + 17 行投影表排在正文前面，正文还折叠到只剩一句重复标题的摘要——读者点开规则读不到规则本身 | 已修：卡序改为「头 → 正文（默认展开、去边框、无内层滚动）→ 元数据与落点（默认收起，折叠行带版本与落点数）」——内容直出 + 减法，内部标识进折叠区 | 维度 2：五项内容区交互面在位；门禁新增 4 条断言（23 → 27 条）—— 其中第 27 条 content-not-clamped 是部署后浏览器实跑才发现的（正文被共享卡片 的 44px 两行截断槽切掉，698px 内容只剩 64px 可见） |
| 「改完正文想直接同步给所有 bot」 | 编辑正文走的是页面上的一个弹窗，弹窗里的文字与卡片上读到的正文不是同一块；「同步到所有 bot」又藏在「更多」的下拉里，一级动作被折进二级菜单 | 已修：正文在卡片正文位置就地编辑（保存为草稿 / 保存并同步到所有 bot / 取消），「同步到所有 bot」是卡片头部的次级按钮，下方一行说明同步范围（N 个 bot · 2 个全局） | 维度 2：「规则卡 · 正文就地编辑」「规则卡 · 「同步到所有 bot」直接可见」在位；门禁 edit-in-place / sync-action-visible |
| 「bot 的入口要显眼」 | 树里 bot 节点与其它节点同一套样式，扫一眼分不出哪个是人、哪个是 bot | 已修：树里的 bot 节点挂 `styles.treeLabelBot` 强调样式 | 证据：`RuleTree.tsx` 的 `styles.treeLabelBot` + `index.module.less` 的 `.treeLabelBot` |
| 「点开 skills 应当直接看到全文」 | 正文默认折叠成首段摘要，读者点开一条规则还要再点一次「展开全文」才看得到内容；正文还有自己的 320px 高度上限与内层滚动条 | 已修：正文默认全文，展开/收起只作为折回摘要的手段；正文在面板滚动里流 | 维度 2：「规则卡 · 正文默认全文」在位；门禁 body-open-by-default |

## §8 决策清单（执行状态）

| 优先级 | 决策 | 落点 | 状态 |
|---|---|---|---|
| P0 | 点标签 = 选中 + 展开/折叠；选中时自动展开祖先链 | `RuleTree.tsx` | 已修 |
| P0 | skill 包面板直出包内 skill 清单 + 挂载 bot 名单 | `index.tsx` | 已修 |
| P0 | bot 面板直出描述/状态/模型/归属/共享等真实属性 + 适用规则 | `index.tsx` | 已修 |
| P0 | 树形改层级缩进布局，与列表同口径 | `RuleTree.tsx` | 已修 |
| P1 | 上述四条各落一条断言进 `tools/check_office_ui.py`（12 → 16 条） | 门禁 | 已落 |
| P2 | 包内 skill 的文件树 / 写操作 / 导出 | — | 明确不做，不挂 P0 |
| P1 | v9：跳转型动作不进标题行 / 搜索即定位 / 选中即可见 / 面板随选中 / 「适用规则」单一 owner | RuleTree.tsx / TreePane.tsx / officeTree.ts / index.tsx / App.tsx | 已修 |
| P1 | v9.1：内容本体优先——正文直出为卡片主体，内部标识与投影台账默认收起 | RuleCard.tsx / RuleBody.tsx / index.module.less | 已修 |
| P1 | v9.2：正文就地编辑（无弹窗）/「同步到所有 bot」直接可见 / 正文默认全文 | RuleCard.tsx / index.tsx / RuleBody.tsx / index.module.less | 已修 |

## §9 脚本与报告登记

- 审计脚本（唯一版本）：`tools/audit_office_topology.py`
- 报告：`docs/office-topology-audit.md`
- 门禁：`tools/check_office_ui.py`（30 条断言，`--selftest` 证明每条都能红）

## §10 修复前后对比

| 指标 | 修复前 | 修复后 |
|---|---|---|
| 裁定能力已接 | 0/8 | 1/8 |
| 裁定字段已展示 | 1/8 | 6/8 |
| 交互面在位 | 23/29 | 42/42 |
| 交互面缺口 | 6 | 0 |
| 办公区相关 API 零引用 | 49 | 48 |
| bot 字段零展示 | 49 | 44 |
