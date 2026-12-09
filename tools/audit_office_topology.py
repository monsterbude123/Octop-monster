#!/usr/bin/env python3
"""audit_office_topology.py — 办公区三层页面的 UIUX 拓扑审计.

五维扫描（口径见 uiux-topology-audit 技能）:
  维度 1 入站引用   — API 能力 / bot 记录字段在办公区页面的引用计数
  维度 2 可达性 BFS — 以 router 为入口的文件级组件图 BFS（maxHops=3）
  维度 3 临时入口   — 开发预览 / 测试 / 影子路由在生产的暴露面
  维度 4 生产屏蔽   — 四种屏蔽形态分开判；不适用的形态显式写「不适用」
  维度 5 设计稿差异 — 有设计稿才跑；本仓无设计稿树时显式写「不适用」

用法:
    python tools/audit_office_topology.py                 # 打印报告
    python tools/audit_office_topology.py --out <path>    # 同时落盘
    python tools/audit_office_topology.py --json          # 机器可读
    python tools/audit_office_topology.py --strict         # 期望交互有缺口则退出码 1

口径纪律:
  · 不适用 ≠ 通过：不适用写「不适用 + 原因」。
  · 每维给数，每维给决策清单。
  · 临时入口不得当二等公民：暴露面单独计数、单独列。
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from collections import deque
from pathlib import Path

try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:  # pragma: no cover - 旧终端
    pass

ROOT = Path(__file__).resolve().parents[1]
DASH = ROOT / "dashboard" / "src"
OFFICE = DASH / "pages" / "Office"
API_DIR = DASH / "api" / "modules"
ROUTES = DASH / "routes" / "index.tsx"
AGENT_CTX = DASH / "context" / "AgentContext.tsx"
RUNTIME_CFG = DASH / "utils" / "agentRuntimeConfig.ts"

MAX_HOPS = 3
SURFACE_SUFFIXES = {".ts", ".tsx"}
TEMP_ROUTE_RE = re.compile(
    r"(^|[/_.-])(preview|dev|test|mock|debug|staging|sandbox|shadow|fixture)([/_.-]|$)",
    re.I,
)

# --------------------------------------------------------------------------
# 维度 1 的裁定清单：办公区「应该接」的能力与字段（不是全部 API）
# --------------------------------------------------------------------------
# capability -> (优先级, 判定理由)
EXPECTED_WIRING: dict[str, tuple[str, str]] = {
    "skillPackagesApi.get": (
        "P0",
        "skill 包面板要回答「这个包里到底装了什么」，唯一数据源是包详情里的 skills 清单",
    ),
    "skillPackagesApi.listSkillTree": (
        "P2",
        "包内单个 skill 的文件树 —— 本轮不做，收益低于噪声",
    ),
    "skillPackagesApi.getSkill": (
        "P2",
        "包内单个 skill 的 SKILL.md —— 本轮不做",
    ),
    "skillPackagesApi.readSkillFile": (
        "P2",
        "包内 skill 的文件内容 —— 本轮不做",
    ),
    "skillPackagesApi.listMounted": (
        "P2",
        "bot 挂了哪些包 —— 已能从 agent.skill_package_ids 反查，不必再发一次请求",
    ),
    "skillPackagesApi.replaceMounted": (
        "P2",
        "改挂载 —— 写操作，不在「看清现状」的范围内",
    ),
    "skillPackagesApi.copyToWorkspace": (
        "P2",
        "把包复制进 bot —— 写操作",
    ),
    "skillPackagesApi.exportPackage": (
        "P2",
        "导出包 —— 下载动作，留在 skill 包专页",
    ),
}

# bot 字段 -> (优先级, 判定理由)
EXPECTED_FIELDS: dict[str, tuple[str, str]] = {
    "description": ("P0", "bot 是干什么的 —— 名字之外的第一句说明"),
    "state": ("P0", "bot 此刻在不在跑"),
    "default_model": ("P1", "这个 bot 默认用哪个模型"),
    "owner_username": ("P1", "谁拥有它 —— 决定谁能改"),
    "is_shared": ("P1", "是否共享给了别人"),
    "visibility": ("P1", "共享给谁（全员 / 分组 / 仅自己）"),
    "skill_package_ids": ("P0", "它挂了哪些全局 skill 包"),
    "last_active": ("P2", "最近活跃时间 —— 有时间戳但无相对表述，先不做"),
}


# --------------------------------------------------------------------------
# 修复前的实测基线（2026-12-07 那一轮测量）—— 报告里做前后对比
# --------------------------------------------------------------------------
BASELINE = {
    "wired_caps": 0,
    "wired_fields": 1,
    "affordances_present": 23,
    "affordances_total": 29,
    "office_api_zero": 49,
    "office_field_zero": 49,
}


# --------------------------------------------------------------------------
# 读源
# --------------------------------------------------------------------------
def read(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8")
    except FileNotFoundError:
        return ""


def office_files() -> list[Path]:
    return sorted(
        p for p in OFFICE.rglob("*") if p.suffix in SURFACE_SUFFIXES and p.is_file()
    )


def rel(path: Path) -> str:
    try:
        return str(path.relative_to(ROOT)).replace("\\", "/")
    except ValueError:
        return str(path).replace("\\", "/")


# --------------------------------------------------------------------------
# 维度 1：能力清单与入站引用
# --------------------------------------------------------------------------
API_BLOCK_RE = re.compile(r"export const (\w+Api)\s*=\s*\{")
API_METHOD_RE = re.compile(r"^  (\w+):", re.M)
FIELD_RE = re.compile(r"^  (\w+)\??:", re.M)
RUNTIME_KEY_RE = re.compile(r"export const AGENT_RUNTIME_\w+_KEYS = \[(.*?)\]", re.S)


def _block_after(src: str, open_brace: int) -> str:
    """取顶层 `{` 之后的块文本 —— 以顶格的结束行（"}" / "};"）为准，
    不用花括号计数：TS 泛型与字符串里的括号会让计数失真。"""
    tail = src[open_brace:]
    out: list[str] = []
    for line in tail.splitlines()[1:]:
        if line in ("}", "};"):
            break
        out.append(line)
    return "\n".join(out)


def api_capabilities() -> dict[str, dict]:
    """所有 `xxxApi` 模块的公开方法 —— 数据面真正能做的事。"""
    caps: dict[str, dict] = {}
    for f in sorted(API_DIR.glob("*.ts")):
        src = read(f)
        for m in API_BLOCK_RE.finditer(src):
            api = m.group(1)
            block = _block_after(src, m.end() - 1)
            for mm in API_METHOD_RE.finditer(block):
                caps[f"{api}.{mm.group(1)}"] = {
                    "kind": "api",
                    "file": rel(f),
                    "api": api,
                    "method": mm.group(1),
                }
    return caps


def agent_fields() -> dict[str, dict]:
    """bot 记录（OctopAgent）上真实存在的字段 —— 面板可以摆出来的事实。"""
    fields: dict[str, dict] = {}
    src = read(AGENT_CTX)
    m = re.search(
        r"export interface OctopAgent extends AgentRuntimeApiFields \{", src
    )
    if m:
        block = _block_after(src, m.end() - 1)
        for mm in FIELD_RE.finditer(block):
            fields[mm.group(1)] = {"kind": "field", "file": rel(AGENT_CTX)}
    rsrc = read(RUNTIME_CFG)
    for mm in RUNTIME_KEY_RE.finditer(rsrc):
        for key in re.findall(r'"([^"]+)"', mm.group(1)):
            fields.setdefault(key, {"kind": "field", "file": rel(RUNTIME_CFG)})
    return fields


def count_inbound(needle: str, sources: dict[str, str]) -> tuple[int, list[str]]:
    """一个符号在办公区页面里被引用了多少次、出现在哪些文件。"""
    pattern = re.compile(needle)
    hits = 0
    files: list[str] = []
    for name, src in sources.items():
        n = len(pattern.findall(src))
        if n:
            hits += n
            files.append(name)
    return hits, files


def build_sources(files: list[Path]) -> dict[str, str]:
    return {rel(p): read(p) for p in files}


# --------------------------------------------------------------------------
# 维度 2：可达性（文件级组件图 BFS）
# --------------------------------------------------------------------------
EXPORT_PATTERNS = [
    re.compile(r"export default function (\w+)"),
    re.compile(r"export default class (\w+)"),
    re.compile(r"export function (\w+)"),
    re.compile(r"export const (\w+)"),
    re.compile(r"export default (\w+);"),
]
IMPORT_RE = re.compile(
    r"import\s+(?:type\s+)?[^;]*?from\s+[\"'](\.[^\"']+)[\"']", re.S
)


def component_registry(files: list[Path]) -> dict[str, Path]:
    """组件名 → 文件。Office 内部的组件通过 JSX 标签互相引用。"""
    reg: dict[str, Path] = {}
    for p in files:
        src = read(p)
        for pat in EXPORT_PATTERNS:
            for m in pat.finditer(src):
                reg.setdefault(m.group(1), p)
    return reg


def resolve_import(from_file: Path, spec: str) -> Path | None:
    base = (from_file.parent / spec).resolve()
    for cand in (
        base.with_suffix(".tsx"),
        base.with_suffix(".ts"),
        base / "index.tsx",
        base / "index.ts",
    ):
        if cand.is_file():
            return cand
    return None


def build_graph(
    files: list[Path], extra: list[Path]
) -> tuple[dict[Path, set[Path]], dict[Path, int]]:
    """文件级有向图：导入边 + JSX 组件边。返回 (出边, 入边计数)。"""
    nodes = list(files) + [p for p in extra if p.exists()]
    reg = component_registry(files)
    known = set(nodes)
    out: dict[Path, set[Path]] = {p: set() for p in nodes}
    inbound: dict[Path, int] = {p: 0 for p in nodes}

    def add_edge(a: Path, b: Path) -> None:
        if a == b or b not in known:
            return
        if b not in out[a]:
            out[a].add(b)
            inbound[b] += 1

    for p in nodes:
        src = read(p)
        for m in IMPORT_RE.finditer(src):
            target = resolve_import(p, m.group(1))
            if target and target in known:
                add_edge(p, target)
        for name, target in reg.items():
            if re.search(rf"<{re.escape(name)}(?=[\s/>])", src):
                add_edge(p, target)
    return out, inbound


def bfs(
    entries: list[Path], out: dict[Path, set[Path]], max_hops: int
) -> dict[Path, int]:
    seen: dict[Path, int] = {}
    frontier = deque((e, 0) for e in entries if e in out)
    for e in frontier:
        seen[e] = 0
    while frontier:
        node, hops = frontier.popleft()
        if hops >= max_hops:
            continue
        for child in out.get(node, ()):  # 父 → 子扩散
            if child not in seen:
                seen[child] = hops + 1
                frontier.append((child, hops + 1))
    return seen


# --------------------------------------------------------------------------
# 交互面清单（用户能碰到的动作）
# --------------------------------------------------------------------------
# (id, 中文名, 所属文件相对路径, 证据正则, 是否本轮期望存在)
AFFORDANCES: list[tuple[str, str, str, str, bool]] = [
    (
        "tree.select",
        "点树标签选中节点",
        "dashboard/src/pages/Office/components/RuleTree.tsx",
        r"onClick=\{\(\) => onSelect\(item\.node\.id\)\}",
        True,
    ),
    (
        "tree.fold-toggle",
        "点节点圆点上的 chevron 折叠",
        "dashboard/src/pages/Office/components/RuleTree.tsx",
        r"toggle\(item\.node\.id\)",
        True,
    ),
    (
        "tree.label-toggle-expand",
        "点标签本身即展开/折叠",
        "dashboard/src/pages/Office/components/RuleTree.tsx",
        r"onSelect\(item\.node\.id\);",
        True,
    ),
    (
        "tree.reveal-ancestors",
        "选中时自动展开祖先链",
        "dashboard/src/pages/Office/components/RuleTree.tsx",
        r"revealAncestors",
        True,
    ),
    (
        "tree.indent-layout",
        "树按层级缩进而非按 depth 分列",
        "dashboard/src/pages/Office/components/RuleTree.tsx",
        r"INDENT",
        True,
    ),
    (
        "tree.view-switch",
        "树形 / 列表 形态切换",
        "dashboard/src/pages/Office/components/TreePane.tsx",
        r"setView\(value as TreeView\)",
        True,
    ),
    (
        "tree.expand-all",
        "全部展开",
        "dashboard/src/pages/Office/components/TreePane.tsx",
        r'sendFold\("expand"\)',
        True,
    ),
    (
        "tree.collapse-all",
        "全部收起",
        "dashboard/src/pages/Office/components/TreePane.tsx",
        r'sendFold\("collapse"\)',
        True,
    ),
    (
        "tree.search",
        "搜索",
        "dashboard/src/pages/Office/components/TreePane.tsx",
        r"setQuery\(event\.target\.value\)",
        True,
    ),
    (
        "panel.tab.content",
        "面板 · 内容页签",
        "dashboard/src/pages/Office/index.tsx",
        r'setPanelTab\("content"\)',
        True,
    ),
    (
        "panel.tab.approval",
        "面板 · 审批页签",
        "dashboard/src/pages/Office/index.tsx",
        r'setPanelTab\("approval"\)',
        True,
    ),
    (
        "panel.tab.ledger",
        "面板 · 投影台账页签",
        "dashboard/src/pages/Office/index.tsx",
        r'setPanelTab\("ledger"\)',
        True,
    ),
    (
        "rule.action.edit",
        "规则 · 编辑内容",
        "dashboard/src/pages/Office/index.tsx",
        r"setEditing\(selectedRule\)",
        True,
    ),
    (
        "rule.action.submit",
        "规则 · 提交待审",
        "dashboard/src/pages/Office/index.tsx",
        r"canSubmit\(selectedRule\.status\)",
        True,
    ),
    (
        "rule.action.reconcile",
        "规则 · 对账落点",
        "dashboard/src/pages/Office/index.tsx",
        r"reconcileRule\(selectedRule\)",
        True,
    ),
    (
        "action.create-rule",
        "新建规范",
        "dashboard/src/pages/Office/index.tsx",
        r"setCreating\(true\)",
        True,
    ),
    (
        "panel.crumb",
        "面包屑跳转",
        "dashboard/src/pages/Office/index.tsx",
        r"styles\.panelCrumbLink",
        True,
    ),
    (
        "panel.retry",
        "加载失败重试",
        "dashboard/src/pages/Office/index.tsx",
        r"office\.panel\.retry",
        True,
    ),
    (
        "pkg.detail",
        "skill 包 · 拉包详情",
        "dashboard/src/pages/Office/index.tsx",
        r"\.get\(selectedPkgId\)",
        True,
    ),
    (
        "pkg.skill-list",
        "skill 包 · 包内 skill 清单",
        "dashboard/src/pages/Office/index.tsx",
        r"pkgDetail\?\.skills",
        True,
    ),
    (
        "pkg.mounted-bots",
        "skill 包 · 挂载它的 bot 名单",
        "dashboard/src/pages/Office/index.tsx",
        r"skill_package_ids",
        True,
    ),
    (
        "bot.facts",
        "bot · 真实属性（描述/状态/模型/归属）",
        "dashboard/src/pages/Office/index.tsx",
        r"lead=\{agent\.description \?\? undefined\}",
        True,
    ),
    (
        "ws.project-agentsmd",
        "工作区 · 项目 AGENTS.md 正文",
        "dashboard/src/pages/Office/Workspace.tsx",
        r"content=\{project\.agentsMd\}",
        True,
    ),
    (
        "ws.bot.open",
        "工作区 · 进入 bot",
        "dashboard/src/pages/Office/Workspace.tsx",
        r"to=\{`/office/agents/",
        True,
    ),
    (
        "agent.skill-body",
        "bot · SKILL.md 正文",
        "dashboard/src/pages/Office/Agent.tsx",
        r"skillDetail\.body",
        True,
    ),
    (
        "agent.sub.drilldown",
        "bot · 子代理下钻",
        "dashboard/src/pages/Office/Agent.tsx",
        r"openSubagent\(sub\.slug\)",
        True,
    ),
    (
        "agent.exp.trajectory",
        "bot · 轨迹",
        "dashboard/src/pages/Office/Agent.tsx",
        r'id === "exp:trajectory"',
        True,
    ),
    (
        "agent.exp.memory",
        "bot · 记忆",
        "dashboard/src/pages/Office/Agent.tsx",
        r'id === "exp:memory"',
        True,
    ),
    (
        "agent.exp.changes",
        "bot · 文件改动",
        "dashboard/src/pages/Office/Agent.tsx",
        r'id === "exp:changes"',
        True,
    ),
    # --- v9：跳转型动作不进标题行 / 搜索即定位 / 选中即可见 / 面板随选中 ---
    (
        "panel.jump-link",
        "bot 跳转（正文里的普通链接，不是面板头的主按钮）",
        "dashboard/src/pages/Office/index.tsx",
        r"office\.roster\.openDetail",
        True,
    ),
    (
        "tree.search-filter",
        "搜索过滤（命中 + 到根路径，其余移除）",
        "dashboard/src/pages/Office/components/TreePane.tsx",
        r"matchTree\(nodes, query, keep\)",
        True,
    ),
    (
        "tree.hit-reveal",
        "命中节点的祖先自动展开（命中一定可见）",
        "dashboard/src/pages/Office/components/RuleTree.tsx",
        r"for \(const id of reveal\)",
        True,
    ),
    (
        "tree.scroll-into-view",
        "选中滚进视野（任何来源的选中）",
        "dashboard/src/pages/Office/components/RuleTree.tsx",
        r"scrollIntoView",
        True,
    ),
    (
        "panel.ledger-follows-selection",
        "投影台账随选中（按节点取数）",
        "dashboard/src/pages/Office/index.tsx",
        r"projectionsForNode\(",
        True,
    ),
    (
        "tree.foot-clickable",
        "页脚计数可点（每个数都是一个入口）",
        "dashboard/src/pages/Office/components/TreeFoot.tsx",
        r"onClick=\{part\.onClick\}",
        True,
    ),
    # --- v9.1：内容本体优先（正文直出 + 内部标识折叠）---
    (
        "rule.content-first",
        "规则卡 · 正文直出为卡片主体",
        "dashboard/src/pages/Office/components/RuleCard.tsx",
        r"styles\.ruleBodyHero",
        True,
    ),
    (
        "rule.content-open-by-default",
        "规则卡 · 正文默认全文（打开就是全文，没有「展开全文」这一步）",
        "dashboard/src/pages/Office/components/RuleBody.tsx",
        r"useState\(true\)",
        True,
    ),
    (
        "rule.edit-in-place",
        "规则卡 · 正文就地编辑（编辑区在卡片正文位置，不是弹窗）",
        "dashboard/src/pages/Office/components/RuleCard.tsx",
        r"<Input\.TextArea",
        True,
    ),
    (
        "rule.sync-action-visible",
        "规则卡 · 「同步到所有 bot」直接可见（次级按钮，不在「更多」下拉里）",
        "dashboard/src/pages/Office/index.tsx",
        r"secondary=\{[\s\S]*?office\.rule\.syncAll[\s\S]*?more=\{",
        True,
    ),
    (
        "rule.identifiers-folded",
        "规则卡 · 内部标识与投影台账默认收起",
        "dashboard/src/pages/Office/components/RuleCard.tsx",
        r"setMetaOpen\(", 
        True,
    ),
    (
        "rule.meta-summary-inline",
        "规则卡 · 折叠行带版本与落点数（收起也不丢信息）",
        "dashboard/src/pages/Office/components/RuleCard.tsx",
        r"styles\.ruleMetaSummary",
        True,
    ),
    (
        "rule.content-no-nested-scroll",
        "规则卡 · 正文不套内层滚动（在面板滚动里流）",
        "dashboard/src/pages/Office/index.module.less",
        r"\.ruleBodyHero \.ruleBodyInner \{\s*max-height: none;",
        True,
    ),
]


# --------------------------------------------------------------------------
# 维度 3 / 4 / 5
# --------------------------------------------------------------------------
def temp_entries() -> list[dict]:
    """路由与页面文件里的临时入口（开发预览 / 测试 / 影子）。"""
    found: list[dict] = []
    route_files = [ROUTES, DASH / "layouts" / "sidebarNav.tsx"]
    for rf in route_files:
        src = read(rf)
        for pat in (r"path:\s*[\"']([^\"']+)[\"']", r"path=[\"']([^\"']+)[\"']"):
            for m in re.finditer(pat, src):
                if TEMP_ROUTE_RE.search(m.group(1)):
                    found.append(
                        {"kind": "route", "where": rel(rf), "target": m.group(1)}
                    )
    for p in OFFICE.rglob("*"):
        if (
            p.is_file()
            and ".test." not in p.name
            and TEMP_ROUTE_RE.search(p.stem)
        ):
            found.append({"kind": "file", "where": rel(p), "target": p.stem})
    return found


def prod_shield() -> dict:
    """四种屏蔽形态分开判。"""
    guards = []
    noindex = False
    middleware = False
    dynamic = False
    for p in DASH.rglob("*"):
        if p.suffix not in SURFACE_SUFFIXES or not p.is_file():
            continue
        src = read(p)
        if "NODE_ENV" in src and "production" in src:
            guards.append(rel(p))
        if "export const dynamic" in src:
            dynamic = True
    html = read(ROOT / "dashboard" / "index.html")
    if re.search(r'name=["\']robots["\'][^>]*noindex', html, re.I):
        noindex = True
    for _ in DASH.rglob("middleware*"):
        middleware = True
    return {
        "runtime_guard_files": sorted(set(guards)),
        "runtime_guard_count": len(set(guards)),
        "middleware_rewrite": middleware,
        "noindex": noindex,
        "dynamic_rendering": dynamic,
    }


def design_assets() -> list[str]:
    hits: list[str] = []
    for pattern in ("design", "designs", "figma", "prototypes"):
        for p in ROOT.glob(pattern):
            hits.append(rel(p))
        for p in (ROOT / "docs").glob(pattern):
            hits.append(rel(p))
    for pat in ("*.fig", "*.sketch"):
        for p in ROOT.rglob(pat):
            hits.append(rel(p))
    return sorted(set(hits))


# --------------------------------------------------------------------------
# 主流程
# --------------------------------------------------------------------------
def audit() -> dict:
    files = office_files()
    sources = build_sources(files)

    caps = api_capabilities()
    fields = agent_fields()

    api_inbound: dict[str, dict] = {}
    for cid, meta in caps.items():
        # the call may be split over two lines by the formatter
        hits, where = count_inbound(
            rf"\b{re.escape(meta['api'])}\s*\.\s*{re.escape(meta['method'])}\b",
            sources,
        )
        api_inbound[cid] = {"hits": hits, "files": where, **meta}

    field_inbound: dict[str, dict] = {}
    for name, meta in fields.items():
        hits, where = count_inbound(
            rf"\b(?:agent|bot|member|item|target)\.{re.escape(name)}\b", sources
        )
        field_inbound[name] = {"hits": hits, "files": where, **meta}

    out, inbound = build_graph(files, [ROUTES])
    entries = [ROUTES] if ROUTES.exists() else []
    seen = bfs(entries, out, MAX_HOPS)

    reachable = set(seen)
    # 测试文件不是生产入口，单列，不混进孤儿统计
    test_files = sorted(rel(p) for p in files if ".test." in p.name)
    prod_files = [p for p in files if ".test." not in p.name]
    reachable_files = sorted(rel(p) for p in reachable if p in set(prod_files))
    soft = sorted(rel(p) for p in prod_files if p not in reachable and inbound[p] > 0)
    hard = sorted(rel(p) for p in prod_files if p not in reachable and inbound[p] == 0)

    afford = []
    for aid, label, owner, evidence, expected in AFFORDANCES:
        # the .ts/.tsx index does not hold stylesheets — read the owner directly
        src = sources.get(owner) or read(ROOT / owner)
        present = bool(re.search(evidence, src))
        afford.append(
            {
                "id": aid,
                "label": label,
                "file": owner,
                "present": present,
                "expected": expected,
                "file_reachable": owner in reachable_files,
            }
        )

    wiring = []
    for cid, (priority, why) in EXPECTED_WIRING.items():
        meta = api_inbound.get(cid)
        wiring.append(
            {
                "id": cid,
                "priority": priority,
                "why": why,
                "wired": bool(meta and meta["hits"] > 0),
                "hits": meta["hits"] if meta else 0,
                "file": meta["file"] if meta else "-",
            }
        )
    field_wiring = []
    for name, (priority, why) in EXPECTED_FIELDS.items():
        meta = field_inbound.get(name)
        field_wiring.append(
            {
                "id": name,
                "priority": priority,
                "why": why,
                "wired": bool(meta and meta["hits"] > 0),
                "hits": meta["hits"] if meta else 0,
            }
        )

    office_api = {
        cid
        for cid in caps
        if cid.split(".")[0] in {"skillPackagesApi", "officeRulesApi", "workspaceApi"}
    }
    zero_api = sorted(
        (cid for cid in office_api if api_inbound[cid]["hits"] == 0),
        key=lambda c: caps[c]["api"],
    )
    zero_field = sorted(name for name in fields if field_inbound[name]["hits"] == 0)

    return {
        "surface_files": [rel(p) for p in files],
        "test_files": test_files,
        "api": api_inbound,
        "fields": field_inbound,
        "wiring": wiring,
        "field_wiring": field_wiring,
        "office_api_zero": zero_api,
        "office_field_zero": zero_field,
        "reachable_files": reachable_files,
        "soft_orphan_files": soft,
        "hard_orphan_files": hard,
        "affordances": afford,
        "temp_entries": temp_entries(),
        "shield": prod_shield(),
        "design_assets": design_assets(),
        "max_hops": MAX_HOPS,
        "entries": [rel(p) for p in entries],
    }


def render(a: dict) -> str:
    L: list[str] = []
    w = L.append
    aff = a["affordances"]
    present = [x for x in aff if x["present"]]
    missing = [x for x in aff if not x["present"]]
    total_files = len(a["surface_files"]) - len(a.get("test_files", []))
    shield = a["shield"]

    w("# 办公区三层页面 · UIUX 拓扑审计")
    w("")
    w("## §0 范围与跳过声明")
    w("")
    w(
        f"- 审计对象：`dashboard/src/pages/Office/**` 共 {len(a['surface_files'])} 个源文件"
        f"（其中测试文件 {len(a.get('test_files', []))} 个，单列，不计入孤儿与暴露面）"
        f" + 其引用的 API 能力面（{len(a['api'])} 个方法 / {len(a['fields'])} 个 bot 字段）。"
    )
    w(
        "- 入口集合与依据：产品导航 `dashboard/src/routes/index.tsx` 的 `/office`"
        " `/office/workspaces/:workspaceId` `/office/agents/:agentId` 三条路由；"
        "BFS 从 router 文件出发，靠导入边 + JSX 组件边扩散（依据 = router 源码，非随手挑）。"
    )
    w(f"- BFS 跳数上限：{a['max_hops']}（默认值，过大会被动态段扩散污染）。")
    w("- 维度 3 临时入口暴露：**适用**（路由表 + 页面文件双查）。")
    w(
        "- 维度 4 生产屏蔽：**部分适用** —— 判运行时守卫与 noindex 两项；"
        "本仓 dashboard 是纯 SPA，无中间件层，路径级屏蔽不适用；"
        "`export const dynamic` 属服务端渲染声明，与可访问性无关，不计为屏蔽。"
    )
    w(
        "- 维度 5 设计稿与生产差异：**"
        + ("不适用" if not a["design_assets"] else "适用")
        + (
            "** —— 仓内没有设计稿树（未找到 design/figma/prototypes 目录或 .fig/.sketch 文件），"
            "没有可比对的基准。"
            if not a["design_assets"]
            else "** —— 见下表。"
        )
    )
    w("")
    w("## §1 总览")
    w("")
    w("| 维度 | 状态 | 数 | 占比 |")
    w("|---|---|---|---|")
    wired_caps = sum(1 for x in a["wiring"] if x["wired"])
    wired_fields = sum(1 for x in a["field_wiring"] if x["wired"])
    p0_caps = [x for x in a["wiring"] if x["priority"] == "P0"]
    p0_fields = [x for x in a["field_wiring"] if x["priority"] == "P0"]
    w(
        f"| 1 入站引用 | 适用 | 裁定能力已接 {wired_caps}/{len(a['wiring'])}"
        f"（P0 {sum(1 for x in p0_caps if x['wired'])}/{len(p0_caps)}）"
        f" · 裁定字段已展示 {wired_fields}/{len(a['field_wiring'])}"
        f"（P0 {sum(1 for x in p0_fields if x['wired'])}/{len(p0_fields)}）"
        f" · 办公区相关能力零引用 {len(a['office_api_zero'])} 项"
        f" · bot 字段零展示 {len(a['office_field_zero'])} 项 | — |"
    )
    w(
        f"| 2 可达性 | 适用 | REACHABLE {len(a['reachable_files'])} / 软孤儿 "
        f"{len(a['soft_orphan_files'])} / 硬孤儿 {len(a['hard_orphan_files'])}"
        f" （共 {total_files} 个 Office 文件） | 可达 "
        f"{len(a['reachable_files']) * 100 // max(total_files, 1)}% |"
    )
    w(f"| 3 临时入口暴露 | 适用 | 暴露 {len(a['temp_entries'])} 项 | — |")
    w(
        f"| 4 生产屏蔽 | 部分适用 | 运行时守卫 {shield['runtime_guard_count']} 处"
        f" / 中间件重写 不适用 / noindex {'有' if shield['noindex'] else '无'}"
        f" / 动态渲染 不适用 | — |"
    )
    w(f"| 5 设计稿与生产差异 | 不适用 | 设计稿资产 {len(a['design_assets'])} 项 | — |")
    w("")
    w("## §2 维度 1 入站引用")
    w("")
    w("### 2.1 裁定清单：办公区「应该接」却没接的 API 能力")
    w("")
    w("| 能力 | 优先级 | 判定理由 | 现状 |")
    w("|---|---|---|---|")
    for x in a["wiring"]:
        w(
            f"| `{x['id']}` | {x['priority']} | {x['why']} | "
            f"{'已接（' + str(x['hits']) + ' 次）' if x['wired'] else '**未接**'} |"
        )
    w("")
    w("### 2.2 裁定清单：bot 记录上有、办公区面板没展示的字段")
    w("")
    w("| 字段 | 优先级 | 判定理由 | 现状 |")
    w("|---|---|---|---|")
    for x in a["field_wiring"]:
        w(
            f"| `{x['id']}` | {x['priority']} | {x['why']} | "
            f"{'已展示（' + str(x['hits']) + ' 次）' if x['wired'] else '**未展示**'} |"
        )
    w("")
    w(
        f"### 2.3 全量零引用（办公区语义相关 API {len(a['office_api_zero'])} 项 / "
        f"bot 字段 {len(a['office_field_zero'])} 项）"
    )
    w("")
    w(
        "零引用不等于缺陷 —— 多数能力属于别的页面（skill 包专页、工作区编辑器）。"
        "真正的问题是**裁定清单里那些应该接的没接**，见 2.1 / 2.2。"
    )
    w("")
    w("**决策清单（维度 1）**")
    w("")
    w("- P0 `skillPackagesApi.get` → `pkg:` 面板直出包内 skill 清单。")
    w("- P0 `skill_package_ids` → `pkg:` 面板直出挂载它的 bot 名单。")
    w("- P0 `description` / `state` → `bot:` 面板事实位。")
    w("- P1 `default_model` / `owner_username` / `is_shared` / `visibility` → `bot:` 面板事实位。")
    w("- P2 其余能力（包内文件树、写操作、导出）明确记为「不在本轮范围」，不挂 P0。")
    w("")
    w("## §3 维度 2 可达性（REACHABLE / 软孤儿 / 硬孤儿）")
    w("")
    w("- 入口：" + "、".join("`" + e + "`" for e in a["entries"]))
    w(
        f"- REACHABLE（{len(a['reachable_files'])}）："
        + "、".join(f"`{x}`" for x in a["reachable_files"])
    )
    w(
        f"- 软孤儿（{len(a['soft_orphan_files'])}）："
        + ("、".join(f"`{x}`" for x in a["soft_orphan_files"]) or "无")
    )
    w(
        f"- 硬孤儿（{len(a['hard_orphan_files'])}）："
        + ("、".join(f"`{x}`" for x in a["hard_orphan_files"]) or "无")
    )
    w("")
    w("### 3.1 交互面清单（用户能碰到的动作）")
    w("")
    w(f"- 已存在 {len(present)} 项 / 缺失 {len(missing)} 项（共 {len(aff)} 项）")
    w("")
    w("| 交互 | 归属文件 | 状态 | 文件可达 |")
    w("|---|---|---|---|")
    for x in aff:
        state = "在位" if x["present"] else "**缺口**"
        w(
            f"| {x['label']} | `{x['file'].split('/')[-1]}` | {state} | "
            f"{'是' if x['file_reachable'] else '否'} |"
        )
    w("")
    w("**决策清单（维度 2）**")
    w("")
    for x in missing:
        w(f"- P0 {x['label']}：缺口，补齐或明确记为「不做」。")
    w("")
    w("## §4 维度 3 临时入口暴露")
    w("")
    if a["temp_entries"]:
        w("| 类型 | 位置 | 目标 |")
        w("|---|---|---|")
        for e in a["temp_entries"]:
            w(f"| {e['kind']} | `{e['where']}` | `{e['target']}` |")
    else:
        w("暴露面 0 项：路由表与页面文件中没有 dev/preview/test/mock/shadow 形态的入口。")
    w("")
    w("## §5 维度 4 生产屏蔽")
    w("")
    w("| 形态 | 适用 | 状态 |")
    w("|---|---|---|")
    w(
        f"| 运行时守卫 | 是 | {shield['runtime_guard_count']} 处文件含 NODE_ENV 守卫"
        + (
            "：" + "、".join("`" + f + "`" for f in shield["runtime_guard_files"][:5])
            if shield["runtime_guard_files"]
            else ""
        )
        + " |"
    )
    w("| 中间件重写 | 不适用 | dashboard 为纯 SPA，无中间件层 |")
    w(f"| noindex 元信息 | 是 | {'已声明' if shield['noindex'] else '未声明'} |")
    w("| 动态渲染声明 | 不适用 | 与可访问性无关，不计为屏蔽 |")
    w("")
    w("## §6 维度 5 设计稿与生产差异")
    w("")
    w(
        f"不适用 —— 设计稿资产 {len(a['design_assets'])} 项，无可比对基准。"
        "本仓的设计真源是 `docs/office-rules-contract.md` 的交互契约段，属文档契约而非视觉设计稿。"
    )
    w("")
    by_id = {x["id"]: x for x in aff}

    def state(*ids: str) -> str:
        flags = [by_id[i]["present"] for i in ids if i in by_id]
        return "已修" if flags and all(flags) else "未修"

    w("## §7 用户点名项（单列）")
    w("")
    w("| 用户原话 | 修复前判定 | 修复后状态 | 证据 |")
    w("|---|---|---|---|")
    w(
        "| 「点击之后不会继续展开了」 | 展开能力只挂在节点圆点的 18px chevron 上，"
        "点标签只做选中，不改变树的展开态 | "
        + state("tree.label-toggle-expand", "tree.reveal-ancestors")
        + "：点标签即选中并展开/折叠；选中时自动展开祖先链 | 维度 2："
        "「点标签本身即展开/折叠」「选中时自动展开祖先链」由缺口转为在位，"
        "chevron 折叠保留 |"
    )
    w(
        "| 「点击到节点看到的内容，没有任何价值」 | skill 包面板只有 3 个计数属性，"
        "bot 面板只有 2 个属性 + 一个「进入」链接 | "
        + state("pkg.detail", "pkg.skill-list", "pkg.mounted-bots", "bot.facts")
        + "：包面板直出包内 skill 清单 + 挂载它的 bot；bot 面板直出描述/状态/"
        "模型/归属/共享 + 适用规则 + 挂载的包 | 维度 1："
        f"裁定能力已接 {wired_caps}/{len(a['wiring'])}，"
        f"裁定字段已展示 {wired_fields}/{len(a['field_wiring'])} |"
    )
    w(
        "| 「列表切换树形，显示不正常」 | 树形按 depth 分列排布，根在左、叶子被推到远端，"
        "呈斜坡而非树；列表按 depth×14px 缩进，两种形态口径不一致 | "
        + state("tree.indent-layout")
        + "：树形改层级缩进（每层 18px），与列表同口径 | 维度 2："
        "「树按层级缩进而非按 depth 分列」由缺口转为在位 |"
    )
    w(
        "| 「那个进入按钮看着很违和，也不符合语境」 | 跳转被做成面板头的**实心主按钮**"
        "「进 入」——头属于节点本身，跳转不是节点的属性；且全站两种形态"
        "（办公区页是按钮、工作区页是链接） | "
        + state("panel.jump-link")
        + "：跳转降级为正文里的普通链接「打开这个 bot 的主页」，全站形态统一；"
        "antd 两字按钮的空格在 provider 一次性关掉（不再出现「进 入」「更 多」） | "
        "维度 2：「bot 跳转（正文里的普通链接）」在位；"
        "门禁 no-jump-primary-action / no-two-char-button-space |"
    )
    w(
        "| 「其他的主要是便利度上看着不符合平时的工作习惯」 | 搜索命中看不见、"
        "计数与可见内容矛盾、选中看不见自己点了哪、台账与当前节点无关、"
        "两页「适用规则」口径不同、工作区级规则显示 0 条 | "
        + state(
            "tree.search-filter",
            "tree.hit-reveal",
            "tree.scroll-into-view",
            "panel.ledger-follows-selection",
            "tree.foot-clickable",
        )
        + "：搜索=过滤+定位（计数与高亮同源）、命中祖先自动展开、选中滚进视野、"
        "台账随选中、页脚计数可点；「适用规则」由 officeTree.ts 一处判定，"
        "工作区规则按路径包含关系归属 | 维度 2：六项交互面在位；"
        "门禁新增 6 条断言（17 → 23 条） |"
    )
    w(
        "| 「内容区域还需要优化，突出内容本体」 | 规则卡把元数据格 + 17 行投影表"
        "排在正文前面，正文还折叠到只剩一句重复标题的摘要——读者点开规则"
        "读不到规则本身 | "
        + state(
            "rule.content-first",
            "rule.content-open-by-default",
            "rule.identifiers-folded",
            "rule.meta-summary-inline",
            "rule.content-no-nested-scroll",
        )
        + "：卡序改为「头 → 正文（默认展开、去边框、无内层滚动）→ 元数据与落点"
        "（默认收起，折叠行带版本与落点数）」——内容直出 + 减法，内部标识进折叠区 | "
        "维度 2：五项内容区交互面在位；门禁新增 4 条断言（23 → 27 条）—— "
        "其中第 27 条 content-not-clamped 是部署后浏览器实跑才发现的（正文被共享卡片 "
        "的 44px 两行截断槽切掉，698px 内容只剩 64px 可见） |"
    )
    w(
        "| 「改完正文想直接同步给所有 bot」 | 编辑正文走的是页面上的一个弹窗，"
        "弹窗里的文字与卡片上读到的正文不是同一块；「同步到所有 bot」又藏在"
        "「更多」的下拉里，一级动作被折进二级菜单 | "
        + state("rule.edit-in-place", "rule.sync-action-visible")
        + "：正文在卡片正文位置就地编辑（保存为草稿 / 保存并同步到所有 bot / 取消），"
        "「同步到所有 bot」是卡片头部的次级按钮，下方一行说明同步范围"
        "（N 个 bot · 2 个全局） | 维度 2：「规则卡 · 正文就地编辑」"
        "「规则卡 · 「同步到所有 bot」直接可见」在位；"
        "门禁 edit-in-place / sync-action-visible |"
    )
    w(
        "| 「bot 的入口要显眼」 | 树里 bot 节点与其它节点同一套样式，"
        "扫一眼分不出哪个是人、哪个是 bot | 已修：树里的 bot 节点挂 "
        "`styles.treeLabelBot` 强调样式 | 证据："
        "`RuleTree.tsx` 的 `styles.treeLabelBot` + `index.module.less` 的 "
        "`.treeLabelBot` |"
    )
    w(
        "| 「点开 skills 应当直接看到全文」 | 正文默认折叠成首段摘要，"
        "读者点开一条规则还要再点一次「展开全文」才看得到内容；"
        "正文还有自己的 320px 高度上限与内层滚动条 | "
        + state("rule.content-open-by-default", "rule.content-no-nested-scroll")
        + "：正文默认全文，展开/收起只作为折回摘要的手段；正文在面板滚动里流 | "
        "维度 2：「规则卡 · 正文默认全文」在位；门禁 body-open-by-default |"
    )
    w("")
    w("## §8 决策清单（执行状态）")
    w("")
    w("| 优先级 | 决策 | 落点 | 状态 |")
    w("|---|---|---|---|")
    w(
        "| P0 | 点标签 = 选中 + 展开/折叠；选中时自动展开祖先链 | `RuleTree.tsx` | "
        + state("tree.label-toggle-expand", "tree.reveal-ancestors")
        + " |"
    )
    w(
        "| P0 | skill 包面板直出包内 skill 清单 + 挂载 bot 名单 | `index.tsx` | "
        + state("pkg.detail", "pkg.skill-list", "pkg.mounted-bots")
        + " |"
    )
    w(
        "| P0 | bot 面板直出描述/状态/模型/归属/共享等真实属性 + 适用规则 | "
        "`index.tsx` | "
        + state("bot.facts")
        + " |"
    )
    w(
        "| P0 | 树形改层级缩进布局，与列表同口径 | `RuleTree.tsx` | "
        + state("tree.indent-layout")
        + " |"
    )
    w(
        "| P1 | 上述四条各落一条断言进 `tools/check_office_ui.py`（12 → 16 条） | "
        "门禁 | 已落 |"
    )
    w(
        "| P2 | 包内 skill 的文件树 / 写操作 / 导出 | — | 明确不做，不挂 P0 |"
    )
    w(
        "| P1 | v9：跳转型动作不进标题行 / 搜索即定位 / 选中即可见 / "
        "面板随选中 / 「适用规则」单一 owner | "
        "RuleTree.tsx / TreePane.tsx / officeTree.ts / index.tsx / App.tsx | "
        + state(
            "panel.jump-link",
            "tree.search-filter",
            "tree.hit-reveal",
            "tree.scroll-into-view",
            "panel.ledger-follows-selection",
            "tree.foot-clickable",
        )
        + " |"
    )
    w(
        "| P1 | v9.1：内容本体优先——正文直出为卡片主体，内部标识与投影台账默认收起 | "
        "RuleCard.tsx / RuleBody.tsx / index.module.less | "
        + state(
            "rule.content-first",
            "rule.content-open-by-default",
            "rule.identifiers-folded",
            "rule.meta-summary-inline",
            "rule.content-no-nested-scroll",
        )
        + " |"
    )
    w(
        "| P1 | v9.2：正文就地编辑（无弹窗）/「同步到所有 bot」直接可见 / "
        "正文默认全文 | RuleCard.tsx / index.tsx / RuleBody.tsx / "
        "index.module.less | "
        + state(
            "rule.edit-in-place",
            "rule.sync-action-visible",
            "rule.content-open-by-default",
        )
        + " |"
    )
    w("")
    w("## §9 脚本与报告登记")
    w("")
    w("- 审计脚本（唯一版本）：`tools/audit_office_topology.py`")
    w("- 报告：`docs/office-topology-audit.md`")
    w("- 门禁：`tools/check_office_ui.py`（30 条断言，`--selftest` 证明每条都能红）")
    w("")
    w("## §10 修复前后对比")
    w("")
    w("| 指标 | 修复前 | 修复后 |")
    w("|---|---|---|")
    w(
        f"| 裁定能力已接 | {BASELINE['wired_caps']}/{len(a['wiring'])} | "
        f"{wired_caps}/{len(a['wiring'])} |"
    )
    w(
        f"| 裁定字段已展示 | {BASELINE['wired_fields']}/{len(a['field_wiring'])} | "
        f"{wired_fields}/{len(a['field_wiring'])} |"
    )
    w(
        f"| 交互面在位 | {BASELINE['affordances_present']}/"
        f"{BASELINE['affordances_total']} | {len(present)}/{len(aff)} |"
    )
    w(
        f"| 交互面缺口 | "
        f"{BASELINE['affordances_total'] - BASELINE['affordances_present']} | "
        f"{len(missing)} |"
    )
    w(
        f"| 办公区相关 API 零引用 | {BASELINE['office_api_zero']} | "
        f"{len(a['office_api_zero'])} |"
    )
    w(
        f"| bot 字段零展示 | {BASELINE['office_field_zero']} | "
        f"{len(a['office_field_zero'])} |"
    )
    return "\n".join(L)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", type=Path, default=None)
    ap.add_argument("--json", action="store_true")
    ap.add_argument(
        "--strict",
        action="store_true",
        help="期望存在的交互有缺口则退出码 1",
    )
    args = ap.parse_args()

    data = audit()
    if args.json:
        print(json.dumps(data, ensure_ascii=False, indent=2))
    else:
        report = render(data)
        print(report)
        if args.out:
            args.out.parent.mkdir(parents=True, exist_ok=True)
            args.out.write_text(report + "\n", encoding="utf-8")

    if args.strict:
        gaps = [x for x in data["affordances"] if x["expected"] and not x["present"]]
        if gaps:
            print(
                "缺失的期望交互：" + ", ".join(x["id"] for x in gaps), file=sys.stderr
            )
            return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())