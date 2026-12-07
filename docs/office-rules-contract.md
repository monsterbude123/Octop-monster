# 办公区规范（Office Rules）实施契约

> 本文件是**实施契约**，不是理论。理论主线见用户的层级图（容器|宿主机 → bot / 工作区目录 → 全局规则与全局 skills）。
> 契约先行：后端存储层、投影层、前端三层页面分别按本文件实现，接口不得各自发明。

## 0. 已拍板的两项参数（用户 2026-12-07 定）

| 决策 | 结论 |
| --- | --- |
| 规范真源放哪 | **Octop 内置存储**（Octop 自己的 DB），不是 GitHub 仓、不是宿主文件 |
| 审核处放哪 | **Octop UI 待审面板**（规范改动走 草稿 → 待审 → 批准 → 投影） |

推论（实施必须遵守）：
- 规范是 Octop 的一等实体 ⇒ 需要表 + repo + API。
- 「改了规则但没审 ⇒ 规则没变」是**显式状态**，不是隐式约定 ⇒ 状态机落库。
- GitHub 仓降级为导出/备份目标，不是真源。

## 1. 分层模型（理论 → 实施）

```
办公区（= 一个容器实例 / 一个 Octop 实例）
├── 全局规则 AGENTS.md        作用域=office      → 投影
├── 全局 skills               作用域=office      → 投影
├── bot                       作用域=agent
│   ├── SOUL.md（人格 / Voice）
│   ├── One job / Anti-jobs   （职责边界）
│   ├── MEMORY.md（工作经验）
│   ├── USER.md（用户档案）
│   └── 自己的 skills
├── 工作区目录                作用域=workspace
│   ├── 工作区的规则           → 投影（合段进各项目 AGENTS.md）
│   └── 多个项目               作用域=project
│       ├── 项目 AGENTS.md     → 不投影，原地读
│       └── 项目 skills        → 不投影，原地读
```

**作用域枚举**（落库用值）：

| scope | 含义 | 投影？ |
| --- | --- | --- |
| `office` | 办公区级（全局规则 / 全局 skills） | ✅ 投影到各 runner 落点 |
| `workspace` | 工作区级（工作区的规则） | ✅ 合段投影进各项目 `AGENTS.md` |
| `project` | 项目级 | ❌ 原地读 |
| `agent` | bot 级 | ❌ 原地读 |

## 2. 数据模型（迁移 030）

版本号：**030**。理由：上游 `develop` 最新是 028；本地 029 是本仓未发布的 `peer_deliveries`，
且**线上库水位已是 29**（实测 `schema_version=29`）——折进 029 会让已升级的库跳过变更 ⇒ 必须新开 030。

表 `rule_specs`（规范真源）：

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `id` | INTEGER PK | 内部整型代理键 |
| `rule_id` | TEXT UNIQUE | 对外字符串 ID（ULID 风格），API 用这个 |
| `scope` | TEXT | `office` / `workspace` / `project` / `agent` |
| `scope_key` | TEXT | 作用域内的定位键（office 用 `""`；workspace 用工作区标识；project 用项目路径；agent 用 agent_id） |
| `title` | TEXT | 规范标题（列表与待审面板显示） |
| `content` | TEXT | 规范正文（Markdown） |
| `content_sha` | TEXT | 正文 sha256（幂等与对账用） |
| `status` | TEXT | `draft` / `pending` / `approved` / `rejected` / `projected` |
| `version` | INTEGER | 版本号（每次改动 +1） |
| `author_id` | TEXT | 提交人 user_id |
| `reviewer_id` | TEXT | 审批人 user_id |
| `review_note` | TEXT | 审批意见 / 驳回理由 |
| `created_at` / `updated_at` / `reviewed_at` | INTEGER | 时间戳 |

索引：`idx_rule_specs_scope (scope, scope_key)`、`idx_rule_specs_status (status)`。

表 `rule_projections`（投影副本台账，用于对账与冲突检测）：

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `id` | INTEGER PK | |
| `rule_id` | TEXT | FK → `rule_specs.rule_id` |
| `target_kind` | TEXT | `runner_global` / `agent_workspace` / `project_agents_md` |
| `target_id` | TEXT | 目标标识（runner 名 / agent_id / 项目路径） |
| `target_path` | TEXT | 落点路径（可读） |
| `content_sha` | TEXT | 写入时的真源 sha |
| `state` | TEXT | `applied` / `conflict` / `failed` / `stale` |
| `detail` | TEXT | 冲突说明 / 失败原因 |
| `updated_at` | INTEGER | |

索引：`idx_rule_projections_rule (rule_id)`、`idx_rule_projections_state (state)`。

**不写 trigger**（本仓迁移惯例，grep 零命中）。时间列 SQLite 用 `INTEGER`、PG 用 `BIGINT`。

## 3. 状态机（待审面板的核心）

```
draft ──submit──▶ pending ──approve──▶ approved ──project──▶ projected
                    │
                    └──reject──▶ rejected ──edit──▶ draft
```

- **投影只在 approved 之后发生**。
- 改动生成**新版本**（`version` +1），旧版本继续生效，直到新版本被批准并投影。
- `projected` 是 `approved` 之后的投影完成态；若投影失败，`approved` 保留、投影台账记 `failed`，
  面板显示「已批准但投影失败」并可重试（**不阻塞批准**）。
- `rejected` 带 `review_note`。

## 4. 投影落点表

| 规范 scope | 落点 | runner | 备注 |
| --- | --- | --- | --- |
| `office` | 宿主 `~/.minimax/AGENTS.md` | mcode | 宿主 profile 原生可见，零同步成本 |
| `office` | `/data/.codex/AGENTS.md` | codex | 需投影（`CODEX_HOME=/data/.codex`） |
| `office` | 内建 bot 工位 `AGENTS.md` | Octop 内建 | 需投影 |
| `workspace` | 各项目 `AGENTS.md` 合段 | 全部 | 方案 A：带来源标记合段 |
| `project` | — | 全部 | 不投影，原地读 |
| `agent` | — | 全部 | 不投影，原地读 |

**方案 A 的落地形态**（实测约束：codex 不读 git root 之上的目录）：

```
<!-- octop:workspace-rules:<scope_key> sha=<content_sha> rule=<rule_id> -->
（工作区规则正文）
<!-- /octop:workspace-rules:<scope_key> rule=<rule_id> -->
```

写在项目 `AGENTS.md` 的**末尾**；重投影时按标记整段替换，**保留项目原有内容**。

> **实现补充（2026-12-07 落地时确定）**：标记块追加了 `rule=<rule_id>`。
> 原因：原契约形状只带 `scope_key`，同一 scope 下两条规则会互相覆盖。
> 解析时**必须**同时匹配 `sha` 与 `rule` 两个属性，缺一即视为「该规则尚未投影」。

**office 级同样用标记块**（原契约只规定 workspace 级合段）：
office 落点本身带用户/项目自有内容，整文件覆盖会毁掉它们 ⇒ office 落点也走标记块，
标记名为 `octop:office-rules:office`（契约原文未定义 office 标记，取此名并在此登记为真源）。

**冲突判定细则**：只有「落点**存在**该规则的块」时才可能判为冲突；块缺失按「尚未投影」处理，
否则首次投影会被自己的空台账判成冲突。

**幂等与对账契约**：
- 写前比 sha：落点内容 sha == 真源 sha ⇒ 跳过写入（不产生无谓 diff）。
- 对账：投影台账 `content_sha` vs 真源 `content_sha`；落点实际内容 sha 与台账不符 ⇒ `stale`（被人手改过）。
- **冲突**：落点内容既不等于旧投影 sha、也不等于新真源 sha ⇒ **不覆盖**，记 `conflict` + 写 issue + 面板显示。
- **生效判据必须是行为**（bot 真按新规范做），不是文件存在。

## 5. API（`/api/office/rules`，tag `office`）

全部走 `server.services` DI；router 只做校验与映射，逻辑在 `infra/`。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/office/rules` | 列规范（可按 `scope` / `status` 过滤） |
| POST | `/api/office/rules` | 建草稿（`scope`, `scope_key`, `title`, `content`） |
| GET | `/api/office/rules/{rule_id}` | 单条详情（含投影状态） |
| PUT | `/api/office/rules/{rule_id}` | 改草稿正文（`version` +1，回 `draft`） |
| POST | `/api/office/rules/{rule_id}/submit` | 提交待审 |
| POST | `/api/office/rules/{rule_id}/approve` | 批准 ⇒ 触发投影 |
| POST | `/api/office/rules/{rule_id}/reject` | 驳回（带 `review_note`） |
| GET | `/api/office/rules/pending` | **待审队列**（待审面板数据源） |
| GET | `/api/office/rules/projections` | 投影台账（含冲突 / 漂移） |
| POST | `/api/office/rules/reconcile` | 对账：重新比对落点与真源，更新台账 |

权限：新增权限键 `office_rules`（登记进 `infra/users/permissions.py` 的 `PERMISSIONS`）。
审批动作要求 `office_rules` 权限；审批与投影都写 `audit_log`。

## 6. audit_log 补齐（现有缺口）

现状：`api/routers/workspace.py` 与 `api/routers/agents.py` 里 grep `audit` 零命中 ⇒ 改规则、改配置不留痕。
本次要补的写入点：

| 动作 | action 名 | target |
| --- | --- | --- |
| 改 workspace 文件（含规则文本） | `workspace.file.write` | agent_id + path |
| 改 agent 配置 | `agent.config.update` | agent_id |
| 规范建/改/提交/批准/驳回 | `office.rule.{create,update,submit,approve,reject}` | rule_id |
| 投影成功/冲突/失败 | `office.rule.project.{ok,conflict,failed}` | rule_id |

`AuditRepo.write(actor=..., action=..., target=..., payload=...)` 的 `payload` 是**字符串**，调用方自己 JSON 序列化。

## 7. 前端三层页面（对齐层级图）

路由（在 `/workspace` 被占用为旧别名 `/experts` 重定向的前提下，新页面用新路径）：

| 路径 | 页面 | 对齐层级图哪一层 |
| --- | --- | --- |
| `/office` | 办公区页 | 容器\|宿主机：实例身份 / 全局规则全文+来源 / 全局 skills 清单含挂载状态 / 共享资产 / bot 名册含「在哪些工作区办公」 |
| `/office/workspaces/:workspaceId` | 工作区页 | 工作区目录：工作区规则 / 多个项目及其 AGENTS.md+skills+进度 |
| `/office/agents/:agentId` | bot 页 | bot：SOUL+One job/Anti-jobs / 自己的 skills / 代理 Agent 树可再下钻 / **工作经验**（轨迹+记忆+文件改动聚合）/ **工作内容**（在办项目与回合） |

**待审面板**：挂在办公区页（`/office`）内的 tab（`待审`），数据源 `GET /api/office/rules/pending`。
差异展示复用 `pages/Agent/Workspace/components/GitDiffView.tsx`（吃 unified diff 文本）。

**贯穿要求**：每条规则显示**来自哪一层、来源文件、是否已投影生效**。
新增权限键 ⇒ `dashboard/src/utils/permissions.ts` 的 `PERM` + `NAV_PERMISSIONS` + `pathPermissionKeys()` 三处联动。

> **实现补充**：新增侧栏项 `office` 必须同时登记进
> `src/octop/infra/users/preferences.py` 的 `SIDEBAR_NAV_KEYS`（后端白名单），
> 否则用户保存侧栏布局时会被判 `unknown sidebar nav item`。

## 8. 交付与验收

**交付形态**：本仓是**补丁层**（预构建上游镜像 + 文件覆盖），不是 fork 重建。
- 后端改动 ⇒ 新增/覆盖 `src/octop/...` 文件，进 `Local/octop/patches/<新补丁目录>/`（压平命名）。
- 前端改动 ⇒ **必须重建 SPA**（镜像里的 dashboard 是预构建产物，80MB / 483 文件），
  重建产物进 `src/octop/dashboard/`，进补丁目录覆盖。重建后需核对产物与镜像内既有产物的差异只包含本次改动。
- Dockerfile 覆盖前后各有 sha256 断言（沿用现有补丁层做法）。

**验收判据（用户层，不是机器层）**：
1. 改一条 `office` 级规范 → 提交 → 在待审面板批准 ⇒ 起真实回合 ⇒ **bot 真按新规范回答**。
2. 改一条 `workspace` 级规范 ⇒ 批准 ⇒ 各项目 `AGENTS.md` 出现带标记的合段 ⇒ bot 能说清「哪条来自工作区、哪条来自本项目」。
3. 面板能看到：规范全文 + 来源层 + 投影状态 + 冲突/漂移。
4. 改规则与改配置在 `audit_log` 里能查到。

**只验到机器层**（文件写进去了 / 哈希对上了 / 测试全绿）**不算验收通过**。
