"""Check the office pages against the office visual contract."

The office pages are the only self-built interface family of this product,
so their rules are machine checked instead of being written down and hoped
for. Every assertion is about a defect that really happened:

1.  no hard coded token fallback    — a hard coded colour survives a theme switch
2.  no antd Empty                   — the empty state has one owner (EmptyState)
3.  no raw pre element              — rule text goes through the Markdown owner
4.  one status marker with icon+text — no antd preset capsules for a status
5.  no ellipsis truncation          — a long reason must be readable to the end
6.  no antd Skeleton                — the skeleton has one owner (components/Skeleton)
7.  no hard coded label width       — the tree label width comes from the layout
8.  no silent load failure          — a failed load must be reported, not read as empty
9.  no midpoint tree order          — the rows of the tree are in document order
10. approval single owner           — the review action has one owner
11. panel facts first               — the panel starts with the node, not buttons
12. review state machine            — the review buttons follow the backend states
13. tree label opens the folder     — clicking a name opens it, not only the chevron
14. tree indents by level           — the rows sit under their parent, not in a column
15. package panel shows its content  — the panel answers "what is in this package"
16. bot panel shows its attributes   — the panel answers "what is this bot"
17. the rows do not squeeze        — a long text must not squeeze the name
18. no jump as the primary action  — a jump is a link in the body, not the head
19. the search has one owner       — the tree, the counter and the branch read one result
20. the applicable rules have one owner — the pages do not decide it themselves
21. the panel follows the selection — the ledger shows the rows of the node
22. no space between two characters — antd would print "进 入"
23. the locale keys are unique      — a repeated key silently loses the first value
24. the content comes first        — the text of a rule is the body, not the last row
25. the identifiers are folded     — internal ids and the ledger are a detail
26. no nested scroll in the content — the body flows in the panel, not in a scroller
27. the content is not clamped     — the text is not cut to two lines
28. the text is edited in place    — the editor lives in the card and the page hands it over
29. the sync action is visible     — it must not hide behind 更多, and it must be a button
30. the body is open by default    — no 展开全文 step before the text

Usage:
    python tools/check_office_ui.py [--root <office dir>] [--json]
    python tools/check_office_ui.py --selftest

Exit code 0 when every assertion holds, 1 when at least one is violated.
`--selftest` proves that every assertion can actually fail: it mutates a
copy of the office sources into a known-bad shape and asserts that the
matching assertion goes red. An assertion that cannot fail proves nothing.
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import sys
import tempfile
from dataclasses import asdict, dataclass
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_ROOT = REPO_ROOT / "dashboard" / "src" / "pages" / "Office"
# a mutation may point at a file next to the office dir (the app provider,
# the locale files) — it is copied next to the copy of the office dir
APP_SCOPE = "app:"


@dataclass
class Violation:
    check: str
    file: str
    line: int
    message: str


def _source_files(root: Path) -> list[Path]:
    files: list[Path] = []
    for path in sorted(root.rglob("*")):
        if not path.is_file():
            continue
        if path.suffix in {".tsx", ".ts", ".less", ".css"}:
            files.append(path)
    return files


def _rel(root: Path, path: Path) -> str:
    try:
        return path.relative_to(root).as_posix()
    except ValueError:
        return path.as_posix()


def _scan(
    root: Path,
    pattern: re.Pattern[str],
    check: str,
    message: str,
    suffixes: set[str] | None = None,
) -> list[Violation]:
    out: list[Violation] = []
    for path in _source_files(root):
        if suffixes and path.suffix not in suffixes:
            continue
        text = path.read_text(encoding="utf-8", errors="replace")
        for index, line in enumerate(text.splitlines(), start=1):
            if pattern.search(line):
                out.append(
                    Violation(check, _rel(root, path), index, message)
                )
    return out


# --- the assertions ---------------------------------------------------------


def check_no_hardcoded_token_fallback(root: Path) -> list[Violation]:
    """A hard coded fallback colour silently survives a theme switch."""
    return _scan(
        root,
        re.compile(r"var\(\s*--fn-[a-z0-9-]+\s*,\s*#[0-9a-fA-F]{3,8}\s*\)"),
        "no-hardcoded-token-fallback",
        "hard coded token fallback — the token alone decides the colour",
        {".less", ".css"},
    )


def check_no_antd_empty(root: Path) -> list[Violation]:
    """The empty state has a brand owner; antd's Empty is a second one."""
    return _scan(
        root,
        re.compile(r"\bEmpty\b"),
        "no-antd-empty",
        "antd Empty used — use components/EmptyState instead",
        {".tsx", ".ts"},
    )


def check_no_raw_pre(root: Path) -> list[Violation]:
    """Rule text is Markdown — a bare pre element loses the structure."""
    return _scan(
        root,
        re.compile(r"<\s*pre[\s>]"),
        "no-raw-pre",
        "bare pre element — render the text with components/Markdown",
        {".tsx"},
    )


def check_status_marker(root: Path) -> list[Violation]:
    """One marker per card, icon + text, no antd preset capsule."""
    out: list[Violation] = []
    chip = root / "components" / "StatusChip.tsx"
    if not chip.exists():
        out.append(
            Violation(
                "status-marker",
                "components/StatusChip.tsx",
                0,
                "the status marker owner is missing",
            )
        )
        return out
    text = chip.read_text(encoding="utf-8", errors="replace")
    if "lucide-react" not in text:
        out.append(
            Violation(
                "status-marker",
                "components/StatusChip.tsx",
                0,
                "the status marker has no icon — colour alone is not a state",
            )
        )
    if "statusChipText" not in text:
        out.append(
            Violation(
                "status-marker",
                "components/StatusChip.tsx",
                0,
                "the status marker has no text — the state must be readable",
            )
        )
    for path in _source_files(root):
        if path.suffix not in {".tsx", ".ts"}:
            continue
        for index, line in enumerate(
            path.read_text(encoding="utf-8", errors="replace").splitlines(),
            start=1,
        ):
            match = re.search(r"import\s*\{([^}]*)\}\s*from\s*['\"]antd['\"]", line)
            if match and re.search(r"\bTag\b", match.group(1)):
                out.append(
                    Violation(
                        "status-marker",
                        _rel(root, path),
                        index,
                        "antd Tag used for a status — use the StatusChip owner",
                    )
                )
    return out


def check_no_ellipsis_truncation(root: Path) -> list[Violation]:
    """A truncated reason cannot be read — it must wrap or be expandable."""
    return _scan(
        root,
        re.compile(r"text-overflow\s*:\s*ellipsis"),
        "no-ellipsis-truncation",
        "ellipsis truncation — long text must wrap or offer an expand",
        {".less", ".css"},
    )


def check_no_antd_skeleton(root: Path) -> list[Violation]:
    """The skeleton has one owner (components/Skeleton)."""
    out: list[Violation] = []
    for path in _source_files(root):
        if path.suffix not in {".tsx", ".ts"}:
            continue
        for index, line in enumerate(
            path.read_text(encoding="utf-8", errors="replace").splitlines(),
            start=1,
        ):
            match = re.search(r"import\s*\{([^}]*)\}\s*from\s*['\"]antd['\"]", line)
            if match and re.search(r"\bSkeleton\b", match.group(1)):
                out.append(
                    Violation(
                        "no-antd-skeleton",
                        _rel(root, path),
                        index,
                        "antd Skeleton used — use components/Skeleton instead",
                    )
                )
    return out


def check_no_silent_load_failure(root: Path) -> list[Violation]:
    """
    A load that failed silently reads as an empty list — the reader cannot
    tell "there is nothing here" from "the server did not answer". Every
    failure has to be recorded and offered as a retry.
    """
    return _scan(
        root,
        re.compile(r"\.catch\(\s*\(\s*\)\s*=>"),
        "no-silent-load-failure",
        "a failed load is swallowed — record the error and offer a retry",
        {".tsx", ".ts"},
    )


def check_no_midpoint_tree_order(root: Path) -> list[Violation]:
    """
    A parent placed at the midpoint of its children puts the root in the
    middle of the pane and leaves the top half empty — the tree stops
    reading like a file tree. The rows have to be in document order.
    """
    return _scan(
        root,
        re.compile(r"\(\s*\w+\.y\s*\+\s*\w+\.y\s*\)\s*/\s*2"),
        "no-midpoint-tree-order",
        "the tree puts a parent between its children — the rows are in document order",
        {".tsx"},
    )


def check_no_hardcoded_label_width(root: Path) -> list[Violation]:
    """
    A fixed pixel width for the tree label is the bug that made two columns
    of the tree write over each other in a narrow pane. The width has to be
    measured from the text, so it cannot live in the stylesheet.
    """
    out: list[Violation] = []
    for path in _source_files(root):
        if path.suffix not in {".less", ".css"}:
            continue
        lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
        inside = False
        for index, line in enumerate(lines, start=1):
            if not inside and re.search(
                r"^\s*\.treeLabel[A-Za-z0-9_-]*\s*[,{]", line
            ):
                inside = True
            if not inside:
                continue
            if re.search(r"max-width\s*:\s*\d+(?:\.\d+)?px", line):
                out.append(
                    Violation(
                        "no-hardcoded-label-width",
                        _rel(root, path),
                        index,
                        "the tree label width is a fixed pixel value — the layout "
                        "must measure the label",
                    )
                )
            if "}" in line:
                inside = False
    tree = root / "components" / "RuleTree.tsx"
    if not tree.exists():
        out.append(
            Violation(
                "no-hardcoded-label-width",
                "components/RuleTree.tsx",
                0,
                "the tree layout owner is missing",
            )
        )
    else:
        text = tree.read_text(encoding="utf-8", errors="replace")
        if "LABEL_NAME_MAX" not in text or "maxWidth" not in text:
            out.append(
                Violation(
                    "no-hardcoded-label-width",
                    "components/RuleTree.tsx",
                    0,
                    "the tree label width is not measured by the layout",
                )
            )
    return out



def check_approval_has_one_owner(root: Path) -> list[Violation]:
    """
    The review action had two owners: the page and the pending panel. Two
    owners mean two places where the words after an approval can drift, and
    the reader cannot tell which one is the truth. The calls belong to
    components/approval.ts and to nobody else.
    """
    out: list[Violation] = []
    owner = root / "components" / "approval.ts"
    if not owner.exists():
        out.append(
            Violation(
                "approval-single-owner",
                "components/approval.ts",
                0,
                "the owner of the review actions is missing",
            )
        )
        return out
    for path in _source_files(root):
        if path.suffix not in {".tsx", ".ts"}:
            continue
        if path.name == "approval.ts":
            continue
        for index, line in enumerate(
            path.read_text(encoding="utf-8", errors="replace").splitlines(),
            start=1,
        ):
            if re.search(r"officeRulesApi\.(approve|reject)\b", line):
                out.append(
                    Violation(
                        "approval-single-owner",
                        _rel(root, path),
                        index,
                        "the review action is called here — it belongs to "
                        "components/approval.ts",
                    )
                )
    return out


def check_panel_shows_facts_first(root: Path) -> list[Violation]:
    """
    The first thing on the panel has to be the node itself: its name, one
    status marker and its main attributes. A panel that starts with a row of
    buttons tells the reader what he can do before he knows what he is
    looking at.
    """
    out: list[Violation] = []
    shell = root / "components" / "PanelShell.tsx"
    if not shell.exists():
        out.append(
            Violation(
                "panel-facts-first",
                "components/PanelShell.tsx",
                0,
                "the panel skeleton owner is missing",
            )
        )
        return out
    text = shell.read_text(encoding="utf-8", errors="replace")
    if "facts" not in text:
        out.append(
            Violation(
                "panel-facts-first",
                "components/PanelShell.tsx",
                0,
                "the panel has no facts slot — the attributes must come "
                "before the content",
            )
        )
    # the old band of buttons above the panel is gone
    for path in _source_files(root):
        if path.suffix not in {".less", ".css"}:
            continue
        if re.search(r"^\s*\.panelActions\s*[,{]", path.read_text(encoding="utf-8", errors="replace"), re.M):
            out.append(
                Violation(
                    "panel-facts-first",
                    _rel(root, path),
                    0,
                    "a band of buttons above the panel is back — the actions "
                    "belong to the head of the node",
                )
            )
    return out


def check_review_state_machine(root: Path) -> list[Violation]:
    """
    The backend only accepts a **draft** for submit and a **pending** rule
    for approve / reject (src/octop/infra/agents/office/rules.py). A button
    that is visible but always fails with a 400 is worse than no button, so
    the states come from one owner: components/approval.ts.
    """
    out: list[Violation] = []
    owner = root / "components" / "approval.ts"
    if not owner.exists():
        out.append(
            Violation(
                "review-state-machine",
                "components/approval.ts",
                0,
                "the owner of the review states is missing",
            )
        )
        return out
    text = owner.read_text(encoding="utf-8", errors="replace")
    for name in ("canSubmit", "canApprove", "canReject"):
        if name not in text:
            out.append(
                Violation(
                    "review-state-machine",
                    "components/approval.ts",
                    0,
                    f"{name} is missing — the buttons must follow the backend "
                    "state machine",
                )
            )
    for path in _source_files(root):
        if path.suffix not in {".tsx", ".ts"}:
            continue
        if path.name in {"approval.ts", "approval.tsx"}:
            continue
        for index, line in enumerate(
            path.read_text(encoding="utf-8", errors="replace").splitlines(),
            start=1,
        ):
            if re.search(r'\.status\s*===\s*"pending"', line) and re.search(
                r"approve|reject", line, re.IGNORECASE
            ):
                out.append(
                    Violation(
                        "review-state-machine",
                        _rel(root, path),
                        index,
                        "the review button decides the state here — use the "
                        "canApprove / canReject owners",
                    )
                )
    return out


def check_tree_label_opens_folder(root: Path) -> list[Violation]:
    """
    The fold toggle lives on an 18px dot beside the node. A reader who
    clicks the name of a folder expects the folder to open — before this
    the label only selected the node, so the tree looked frozen.
    """
    out: list[Violation] = []
    tree = root / "components" / "RuleTree.tsx"
    if not tree.exists():
        return [
            Violation(
                "tree-label-opens-folder",
                "components/RuleTree.tsx",
                0,
                "the tree owner is missing",
            )
        ]
    text = tree.read_text(encoding="utf-8", errors="replace")
    if "handleLabelClick" not in text:
        out.append(
            Violation(
                "tree-label-opens-folder",
                "components/RuleTree.tsx",
                0,
                "the label of a folder does not open it — only the 18px "
                "chevron does",
            )
        )
    direct = len(
        re.findall(r"onClick=\{\(\) => onSelect\(item\.node\.id\)\}", text)
    )
    if direct != 1:
        out.append(
            Violation(
                "tree-label-opens-folder",
                "components/RuleTree.tsx",
                0,
                "a label selects without opening the folder — the tree view "
                "must go through handleLabelClick (the list row may select)",
            )
        )
    return out


def check_tree_indent_layout(root: Path) -> list[Violation]:
    """
    The tree used to give every depth its own column, so the root sat at
    the left edge and the leaves were pushed 800px away — a slope, not a
    tree. A file tree indents its children by one step per level.
    """
    out: list[Violation] = []
    tree = root / "components" / "RuleTree.tsx"
    if not tree.exists():
        return [
            Violation(
                "tree-indent-layout",
                "components/RuleTree.tsx",
                0,
                "the tree owner is missing",
            )
        ]
    text = tree.read_text(encoding="utf-8", errors="replace")
    if "depth * INDENT" not in text:
        out.append(
            Violation(
                "tree-indent-layout",
                "components/RuleTree.tsx",
                0,
                "the tree does not indent by level — a row must sit under "
                "its parent",
            )
        )
    if re.search(r"\bcolumns\[", text):
        out.append(
            Violation(
                "tree-indent-layout",
                "components/RuleTree.tsx",
                0,
                "the tree gives every depth its own column again — the leaves "
                "fly to the far edge",
            )
        )
    return out


def check_package_panel_shows_content(root: Path) -> list[Violation]:
    """
    A skill package that shows "skill 数 6 / 挂载状态 / 共享" tells the
    reader nothing about what the package holds. The detail endpoint is the
    only place that knows which skills are inside — the panel has to ask.
    """
    out: list[Violation] = []
    page = root / "index.tsx"
    if not page.exists():
        return [
            Violation(
                "package-panel-shows-content",
                "index.tsx",
                0,
                "the office page is missing",
            )
        ]
    text = page.read_text(encoding="utf-8", errors="replace")
    for needle, message in (
        (
            ".get(selectedPkgId)",
            "the package panel never loads the package detail",
        ),
        (
            "pkgDetail?.skills",
            "the package panel does not show the skills inside the package",
        ),
    ):
        if needle not in text:
            out.append(
                Violation(
                    "package-panel-shows-content",
                    "index.tsx",
                    0,
                    message,
                )
            )
    return out


def check_bot_panel_shows_attributes(root: Path) -> list[Violation]:
    """
    The bot panel showed the workspace and a rule count — the record holds
    the description, the state, the model and the owner. A panel that only
    counts things gives the reader nothing to act on.
    """
    out: list[Violation] = []
    page = root / "index.tsx"
    if not page.exists():
        return [
            Violation(
                "bot-panel-shows-attributes",
                "index.tsx",
                0,
                "the office page is missing",
            )
        ]
    text = page.read_text(encoding="utf-8", errors="replace")
    for needle, message in (
        (
            "lead={agent.description ?? undefined}",
            "the bot panel does not show what the bot is for",
        ),
        (
            "value: agent.state",
            "the bot panel does not show whether the bot runs",
        ),
        (
            "value: agent.default_model",
            "the bot panel does not show the model it uses",
        ),
        (
            "value: agent.owner_username",
            "the bot panel does not show who owns it",
        ),
    ):
        if needle not in text:
            out.append(
                Violation(
                    "bot-panel-shows-attributes",
                    "index.tsx",
                    0,
                    message,
                )
            )
    return out



def check_panel_rows_do_not_squeeze(root: Path) -> list[Violation]:
    """
    A long description next to a name squeezes the name into one character
    per line — flex gives the text item a min-width floor, so the *name*
    loses the space and the row reads as a broken page. The rows stack
    instead, and the secondary text is allowed to shrink and wrap.
    """
    out: list[Violation] = []
    less = root / "index.module.less"
    if not less.exists():
        return [
            Violation(
                "panel-rows-do-not-squeeze",
                "index.module.less",
                0,
                "the office stylesheet is missing",
            )
        ]
    text = less.read_text(encoding="utf-8", errors="replace")
    blocks = _css_blocks(text, ".panelRow")
    if not blocks:
        out.append(
            Violation(
                "panel-rows-do-not-squeeze",
                "index.module.less",
                0,
                "the content row style is missing — the panel has to show "
                "what is inside a package",
            )
        )
    for block in blocks:
        if "flex-direction: column" not in block:
            out.append(
                Violation(
                    "panel-rows-do-not-squeeze",
                    "index.module.less",
                    0,
                    "the content row is a flex row — a long description then "
                    "squeezes the name into one character per line",
                )
            )
            break
    meta = _css_blocks(text, ".panelLinkMeta")
    if not any("min-width: 0" in block for block in meta):
        out.append(
            Violation(
                "panel-rows-do-not-squeeze",
                "index.module.less",
                0,
                "the secondary text of a row cannot shrink — it squeezes the "
                "name instead of wrapping itself",
            )
        )
    return out


def _css_blocks(text: str, selector: str) -> list[str]:
    """The bodies of every block of a css selector."""
    blocks: list[str] = []
    # the exact selector: ".panelRow" must not match ".panelRowTitle"
    pattern = re.compile(
        r"^\s*" + re.escape(selector) + r"\s*\{", re.M
    )
    for match in pattern.finditer(text):
        depth = 0
        start = match.end() - 1
        index = start
        while index < len(text):
            if text[index] == "{":
                depth += 1
            elif text[index] == "}":
                depth -= 1
                if depth == 0:
                    break
            index += 1
        blocks.append(text[start : index + 1])
    return blocks


def check_no_jump_primary_action(root: Path) -> list[Violation]:
    """
    A jump is not an attribute of a node.

    The bot panel carried a solid primary button "进 入" in its head. The
    head of a panel belongs to the node itself, and a solid button there
    says "this is the main thing" while the panel still had nothing to
    show. The jump is a link in the body now.
    """
    return _scan(
        root,
        re.compile(r"primary=\{\{[^}]*?(navigate\(|office\.roster\.open)", re.S),
        "no-jump-primary-action",
        "a navigation is the primary action of the panel — the head belongs "
        "to the node, a jump is a link in the body",
        {".tsx"},
    )


def check_search_single_source(root: Path) -> list[Violation]:
    """
    The tree, the counter and the branch that has to open read one
    computation.

    The counter used to count on the **original** tree while the tree dimmed
    the **visible** one, so it could say "1 match" while the match was not
    on the screen. A counter that cannot be checked against the tree in
    front of the reader is a lie.
    """
    out: list[Violation] = []
    pane = root / "components" / "TreePane.tsx"
    tree = root / "components" / "RuleTree.tsx"
    if not pane.exists() or not tree.exists():
        return [
            Violation(
                "search-single-source",
                "components/TreePane.tsx",
                0,
                "the tree owners are missing",
            )
        ]
    pane_text = pane.read_text(encoding="utf-8", errors="replace")
    if "matchTree(" not in pane_text:
        out.append(
            Violation(
                "search-single-source",
                "components/TreePane.tsx",
                0,
                "the search is not computed by matchTree — the tree and the "
                "counter have to read one result",
            )
        )
    tree_text = tree.read_text(encoding="utf-8", errors="replace")
    if "matchingIds" in tree_text:
        out.append(
            Violation(
                "search-single-source",
                "components/RuleTree.tsx",
                0,
                "the tree counts the hits itself — the search has one owner",
            )
        )
    return out


def check_applicable_rules_one_owner(root: Path) -> list[Violation]:
    """
    "适用规则" had three answers: the office page counted the bot level
    rules, the bot page counted the office and the bot level ones, the
    workspace page counted the rules with an equal scope key. The same bot
    therefore showed two different lists depending on the page it stood
    on. The pages ask the owner (components/officeTree.ts).
    """
    out: list[Violation] = []
    for path in _source_files(root):
        if path.suffix != ".tsx":
            continue
        if path.name == "officeTree.ts":
            continue
        for index, line in enumerate(
            path.read_text(encoding="utf-8", errors="replace").splitlines(),
            start=1,
        ):
            if re.search(r"rule\.(scope|scope_key)\s*==", line):
                out.append(
                    Violation(
                        "applicable-rules-one-owner",
                        _rel(root, path),
                        index,
                        "the page decides which rules apply — use the owner "
                        "in components/officeTree.ts",
                    )
                )
    return out


def check_panel_follows_selection(root: Path) -> list[Violation]:
    """
    The ledger showed the same global list for every node, so the reader
    could not tell what a bot had of its own. It follows the selection.
    """
    out: list[Violation] = []
    page = root / "index.tsx"
    if not page.exists():
        return [
            Violation(
                "panel-follows-selection",
                "index.tsx",
                0,
                "the office page is missing",
            )
        ]
    text = page.read_text(encoding="utf-8", errors="replace")
    if "projectionsForNode(" not in text:
        out.append(
            Violation(
                "panel-follows-selection",
                "index.tsx",
                0,
                "the ledger does not follow the selection — it shows the "
                "same rows for every node",
            )
        )
    return out


def check_no_two_char_button_space(root: Path) -> list[Violation]:
    """
    antd puts a space between two Chinese characters in a button: "进 入",
    "更 多", "批 准". It reads as a typo, and it is on every button of the
    product — so it is switched off once, at the provider.
    """
    out: list[Violation] = []
    app = root.parents[1] / "App.tsx"
    if not app.exists():
        return [
            Violation(
                "no-two-char-button-space",
                "App.tsx",
                0,
                "the app provider is missing",
            )
        ]
    text = app.read_text(encoding="utf-8", errors="replace")
    if "autoInsertSpace: false" not in text:
        out.append(
            Violation(
                "no-two-char-button-space",
                "App.tsx",
                0,
                "antd would print '进 入' — the space between two Chinese "
                "characters is not switched off",
            )
        )
    return out


def check_locale_keys_are_unique(root: Path) -> list[Violation]:
    """
    A locale file with the same key twice keeps the **last** value — the
    first one is silently gone. The office scope label was both a string
    ("层级") and an object (the four layers), so the dialog printed the
    i18next error instead of the label.
    """
    out: list[Violation] = []
    for name in ("zh.json", "en.json"):
        path = root.parents[1] / "locales" / name
        if not path.exists():
            out.append(
                Violation(
                    "locale-keys-are-unique",
                    f"locales/{name}",
                    0,
                    "the locale file is missing",
                )
            )
            continue
        for key in _duplicate_keys(path):
            out.append(
                Violation(
                    "locale-keys-are-unique",
                    f"locales/{name}",
                    0,
                    f"the key '{key}' is written twice — the first value is "
                    "silently lost",
                )
            )
    return out


def _duplicate_keys(path: Path) -> list[str]:
    """The keys a json file carries twice."""
    import json

    found: list[str] = []

    def hook(pairs):
        seen: set[str] = set()
        for key, _ in pairs:
            if key in seen and key not in found:
                found.append(key)
            seen.add(key)
        return dict(pairs)

    json.loads(path.read_text(encoding="utf-8", errors="replace"), object_pairs_hook=hook)
    return found


def check_content_comes_first(root: Path) -> list[Violation]:
    """
    The content of a node is what the reader came for.

    The rule card put the metadata grid and a 17-row projection table
    between the reader and the text: the content was the last thing on the
    card, and collapsed to a first paragraph that repeated the title.
    The content block therefore has to come before the metadata block.
    """
    out: list[Violation] = []
    card = root / "components" / "RuleCard.tsx"
    if not card.exists():
        return [
            Violation(
                "content-comes-first",
                "components/RuleCard.tsx",
                0,
                "the rule card is missing",
            )
        ]
    text = card.read_text(encoding="utf-8", errors="replace")
    content = "styles.ruleBodyHero"
    meta = "styles.ruleMeta"
    if content not in text or meta not in text:
        out.append(
            Violation(
                "content-comes-first",
                "components/RuleCard.tsx",
                0,
                "the card has no content block / no metadata block — the text "
                "and the identifiers must be two separate places",
            )
        )
    elif text.index(content) > text.index(meta):
        out.append(
            Violation(
                "content-comes-first",
                "components/RuleCard.tsx",
                0,
                "the metadata comes before the content — the reader has to "
                "walk past the identifiers to reach the text",
            )
        )
    return out


def check_identifiers_folded(root: Path) -> list[Violation]:
    """
    The internal identifiers (rule id, source file, version) and the
    projection ledger are a detail — they belong in a folded section.

    The taste ledger says it plainly: 内部标识进折叠区. A section that
    starts open puts the details back on the critical path.
    """
    out: list[Violation] = []
    card = root / "components" / "RuleCard.tsx"
    if not card.exists():
        return [
            Violation(
                "identifiers-folded",
                "components/RuleCard.tsx",
                0,
                "the rule card is missing",
            )
        ]
    text = card.read_text(encoding="utf-8", errors="replace")
    if "useState(false)" not in text:
        out.append(
            Violation(
                "identifiers-folded",
                "components/RuleCard.tsx",
                0,
                "the detail section does not start folded — it must open"
                "with useState(false)",
            )
        )
    if "aria-expanded" not in text:
        out.append(
            Violation(
                "identifiers-folded",
                "components/RuleCard.tsx",
                0,
                "the folded section has no state for a screen reader",
            )
        )
    return out


def check_content_not_clamped(root: Path) -> list[Violation]:
    """
    The rule text must not sit in a clamped slot.

    The shared card's `OctopCardDesc` is a fixed 44px, two-line clamp with
    `overflow: hidden`. A rule body placed there renders 698px of text into
    64px of visible box: the reader sees two lines and the rest is gone.
    The content block therefore must not be wrapped in that slot.
    """
    out: list[Violation] = []
    card = root / "components" / "RuleCard.tsx"
    if not card.exists():
        return [
            Violation(
                "content-not-clamped",
                "components/RuleCard.tsx",
                0,
                "the rule card is missing",
            )
        ]
    text = card.read_text(encoding="utf-8", errors="replace")
    # only the JSX usage counts — a comment may name the slot to warn about it
    if "<OctopCardDesc" in text:
        out.append(
            Violation(
                "content-not-clamped",
                "components/RuleCard.tsx",
                0,
                "the rule body sits in the clamped desc slot (44px, two "
                "lines) — the text is cut off",
            )
        )
    return out


def check_no_nested_scroll(root: Path) -> list[Violation]:
    """
    The content flows in the panel scroll, not in a scroller of its own.

    A scroller inside a scroller is the classic nested-scroll trap: the
    reader scrolls the text and the panel does not move, so they lose
    track of where they are.
    """
    out: list[Violation] = []
    less = root / "index.module.less"
    if not less.exists():
        return [
            Violation(
                "no-nested-scroll",
                "index.module.less",
                0,
                "the office stylesheet is missing",
            )
        ]
    text = less.read_text(encoding="utf-8", errors="replace")
    for block in _css_blocks(text, ".ruleBodyHero .ruleBodyInner"):
        if re.search(r"max-height\s*:\s*(?!\s*none\b)", block):
            out.append(
                Violation(
                    "no-nested-scroll",
                    "index.module.less",
                    0,
                    "the content has its own height cap — it must flow in"
                    "the panel scroll",
                )
            )
            break
    return out


def _brace_block(text: str, open_index: int) -> str | None:
    """The {...} block that starts at open_index — skips string literals."""
    depth = 0
    quote = ""
    index = open_index
    while index < len(text):
        char = text[index]
        if quote:
            if char == "\\":
                index += 2
                continue
            if char == quote:
                quote = ""
        elif char in "\"'`":
            quote = char
        elif char == "{":
            depth += 1
        elif char == "}":
            depth -= 1
            if depth == 0:
                return text[open_index : index + 1]
        index += 1
    return None


def _jsx_prop_block(text: str, name: str) -> str | None:
    """The {...} of a JSX prop — brace counting that skips string literals."""
    marker = name + "={"
    start = text.find(marker)
    if start < 0:
        return None
    return _brace_block(text, start + len(marker) - 1)


def _jsx_elements(text: str, tag: str) -> list[tuple[int, int]]:
    """The spans of the <tag ... /> elements — the elements, not the prose."""
    spans: list[tuple[int, int]] = []
    for match in re.finditer(r"<" + re.escape(tag) + r"(?=[\s/>])", text):
        index = match.end()
        depth = 0
        quote = ""
        while index < len(text):
            char = text[index]
            if quote:
                if char == "\\":
                    index += 2
                    continue
                if char == quote:
                    quote = ""
            elif char in "\"'`":
                quote = char
            elif char == "{":
                depth += 1
            elif char == "}":
                depth -= 1
            elif char == "/" and depth == 0 and text[index + 1 : index + 2] == ">":
                spans.append((match.start(), index + 2))
                break
            index += 1
    return spans

def check_edit_in_place(root: Path) -> list[Violation]:
    """
    规则正文必须就地编辑，不能再走弹窗。

    真实缺陷：编辑正文原来开的是 antd Modal —— 读者要在一层浮层里改字，
    浮层里的文字和卡片上读到的正文不是同一块，保存/取消的语义容易被误读，
    改完还要滚回去确认自己改了什么。现在编辑区就在卡片正文的位置
    （保存为草稿 / 保存并同步到所有 bot / 取消），所以页面里不允许再出现
    「编辑规范正文」这个弹窗标题；编辑区必须由卡片自己提供。
    真实缺陷（接线）：页面把 editor 这一整块删掉了 —— 卡片里还留着
    Input.TextArea 和 editor?: prop，但页面不再把编辑区传下去，编辑区
    永远不出现，而门禁和单测全绿。所以接线本身也要查。
    """
    out: list[Violation] = []
    page = root / "index.tsx"
    if not page.exists():
        return [
            Violation(
                "edit-in-place",
                "index.tsx",
                0,
                "the office page is missing",
            )
        ]
    text = page.read_text(encoding="utf-8", errors="replace")
    for index, line in enumerate(text.splitlines(), start=1):
        if re.search(r"title=\{[^}]*office\.rule\.editTitle", line):
            out.append(
                Violation(
                    "edit-in-place",
                    "index.tsx",
                    index,
                    "the rule text is edited in a modal again — the editor "
                    "lives in the card",
                )
            )
            break
    card = root / "components" / "RuleCard.tsx"
    if not card.exists():
        out.append(
            Violation(
                "edit-in-place",
                "components/RuleCard.tsx",
                0,
                "the rule card is missing",
            )
        )
        return out
    card_text = card.read_text(encoding="utf-8", errors="replace")
    if "<Input.TextArea" not in card_text:
        out.append(
            Violation(
                "edit-in-place",
                "components/RuleCard.tsx",
                0,
                "the card has no editor field — the edit area must be in "
                "the card",
            )
        )
    if not re.search(r"\beditor\??\s*:", card_text):
        out.append(
            Violation(
                "edit-in-place",
                "components/RuleCard.tsx",
                0,
                "the card takes no editor prop — the edit area must be in "
                "the card",
            )
        )
    # the card may declare an editor and the page may not pass one — the
    # edit area then never appears and every other assertion stays green
    wired = False
    for start, end in _jsx_elements(text, "RuleCard"):
        value = _jsx_prop_block(text[start:end], "editor")
        if value is None:
            continue
        handed = value.strip().strip("{}").strip()
        if handed and handed not in {"undefined", "null"}:
            wired = True
            break
    if not wired:
        out.append(
            Violation(
                "edit-in-place",
                "index.tsx",
                0,
                "the page does not hand the editor to the rule card — the "
                "edit area never reaches the reader",
            )
        )
    return out


def check_sync_action_visible(root: Path) -> list[Violation]:
    """
    「同步给所有 bot」必须直接看得见，不能藏进「更多」下拉。

    真实缺陷：这个动作是读者改完正文想做的事，却被塞进了「更多」的下拉里
    —— 一级动作藏在二级菜单后面，等于没有。同步动作现在挂在卡片头部的
    次级按钮上，下方还有一行同步范围的说明；而审批/投影这个动作本身只有
    一个 owner（components/approval.ts）。
    真实缺陷（渲染）：ActionMenu 收下 secondary 却不渲染它 —— 页面写了
    这段 JSX，按钮却不在屏幕上，读者看不见这个动作。
    """
    out: list[Violation] = []
    page = root / "index.tsx"
    if not page.exists():
        return [
            Violation(
                "sync-action-visible",
                "index.tsx",
                0,
                "the office page is missing",
            )
        ]
    text = page.read_text(encoding="utf-8", errors="replace")
    secondary = _jsx_prop_block(text, "secondary")
    if secondary is None or "office.rule.syncAll" not in secondary:
        out.append(
            Violation(
                "sync-action-visible",
                "index.tsx",
                0,
                "the sync action is not on a visible secondary button",
            )
        )
    more = _jsx_prop_block(text, "more")
    if more is not None and re.search(
        r"office\.rule\.syncAll|syncRuleToAllBots", more
    ):
        out.append(
            Violation(
                "sync-action-visible",
                "index.tsx",
                0,
                "the sync action hides in the 更多 dropdown — it has to be "
                "directly visible",
            )
        )
    # a prop that is never rendered is not an action — the page may hand a
    # secondary button to the menu and the menu may quietly drop it
    shell = root / "components" / "PanelShell.tsx"
    if not shell.exists():
        out.append(
            Violation(
                "sync-action-visible",
                "components/PanelShell.tsx",
                0,
                "the action menu owner is missing",
            )
        )
        return out
    shell_text = shell.read_text(encoding="utf-8", errors="replace")
    rendered = False
    for match in re.finditer(r"\{secondary\b", shell_text):
        block = _brace_block(shell_text, match.start())
        if block and re.search(r"<\s*[A-Za-z][\w.]*[\s/>]", block):
            rendered = True
            break
    if not rendered:
        out.append(
            Violation(
                "sync-action-visible",
                "components/PanelShell.tsx",
                0,
                "the secondary action is declared but never rendered — a "
                "prop is not a button",
            )
        )
    owner = root / "components" / "approval.ts"
    if not owner.exists():
        out.append(
            Violation(
                "sync-action-visible",
                "components/approval.ts",
                0,
                "the owner of the sync action is missing",
            )
        )
        return out
    owner_text = owner.read_text(encoding="utf-8", errors="replace")
    if "syncRuleToAllBots" not in owner_text:
        out.append(
            Violation(
                "sync-action-visible",
                "components/approval.ts",
                0,
                "the sync action has no single owner — it belongs to "
                "components/approval.ts",
            )
        )
    return out


def check_body_open_by_default(root: Path) -> list[Violation]:
    """
    正文默认就是全文，不要有「展开全文」这一步。

    真实缺陷：正文一开始折叠成首段摘要，读者点开一条规则还要再点一次
    「展开全文」才看得到内容，等于把「这条规则写了什么」推迟了一步。
    现在正文默认展开，而且没有自己的高度上限 —— 它在面板的滚动里流，
    不另起一个内层滚动条。
    """
    out: list[Violation] = []
    body = root / "components" / "RuleBody.tsx"
    if not body.exists():
        return [
            Violation(
                "body-open-by-default",
                "components/RuleBody.tsx",
                0,
                "the rule body is missing",
            )
        ]
    text = body.read_text(encoding="utf-8", errors="replace")
    if "defaultExpanded" in text:
        out.append(
            Violation(
                "body-open-by-default",
                "components/RuleBody.tsx",
                0,
                "the body takes a defaultExpanded prop — the text must be "
                "open by default",
            )
        )
    if "useState(true)" not in text:
        out.append(
            Violation(
                "body-open-by-default",
                "components/RuleBody.tsx",
                0,
                "the body does not start expanded — the reader has to "
                "read the whole text",
            )
        )
    less = root / "index.module.less"
    if not less.exists():
        out.append(
            Violation(
                "body-open-by-default",
                "index.module.less",
                0,
                "the office stylesheet is missing",
            )
        )
        return out
    less_text = less.read_text(encoding="utf-8", errors="replace")
    blocks = _css_blocks(less_text, ".ruleBodyInner") + _css_blocks(
        less_text, ".ruleBodyHero .ruleBodyInner"
    )
    for block in blocks:
        if re.search(r"max-height\s*:\s*(?!\s*none\b)\S", block):
            out.append(
                Violation(
                    "body-open-by-default",
                    "index.module.less",
                    0,
                    "the body has its own height cap — it must flow in the "
                    "panel scroll",
                )
            )
            break
    return out


CHECKS = (
    ("no-hardcoded-token-fallback", check_no_hardcoded_token_fallback),
    ("no-antd-empty", check_no_antd_empty),
    ("no-raw-pre", check_no_raw_pre),
    ("status-marker", check_status_marker),
    ("no-ellipsis-truncation", check_no_ellipsis_truncation),
    ("no-antd-skeleton", check_no_antd_skeleton),
    ("no-hardcoded-label-width", check_no_hardcoded_label_width),
    ("no-silent-load-failure", check_no_silent_load_failure),
    ("no-midpoint-tree-order", check_no_midpoint_tree_order),
    ("approval-single-owner", check_approval_has_one_owner),
    ("panel-facts-first", check_panel_shows_facts_first),
    ("review-state-machine", check_review_state_machine),
    ("tree-label-opens-folder", check_tree_label_opens_folder),
    ("tree-indent-layout", check_tree_indent_layout),
    ("package-panel-shows-content", check_package_panel_shows_content),
    ("bot-panel-shows-attributes", check_bot_panel_shows_attributes),
    ("panel-rows-do-not-squeeze", check_panel_rows_do_not_squeeze),
    ("no-jump-primary-action", check_no_jump_primary_action),
    ("search-single-source", check_search_single_source),
    ("applicable-rules-one-owner", check_applicable_rules_one_owner),
    ("panel-follows-selection", check_panel_follows_selection),
    ("no-two-char-button-space", check_no_two_char_button_space),
    ("locale-keys-are-unique", check_locale_keys_are_unique),
    ("content-comes-first", check_content_comes_first),
    ("identifiers-folded", check_identifiers_folded),
    ("no-nested-scroll", check_no_nested_scroll),
    ("content-not-clamped", check_content_not_clamped),
    ("edit-in-place", check_edit_in_place),
    ("sync-action-visible", check_sync_action_visible),
    ("body-open-by-default", check_body_open_by_default),
)


def run_checks(root: Path) -> list[Violation]:
    violations: list[Violation] = []
    for _, check in CHECKS:
        violations.extend(check(root))
    return violations


# --- self test --------------------------------------------------------------

MUTATIONS: tuple[tuple, ...] = (
    (
        "no-hardcoded-token-fallback",
        "index.module.less",
        ".injected { color: var(--fn-color-primary, #0969da); }\n",
    ),
    (
        "no-antd-empty",
        "index.tsx",
        'import { Empty } from "antd";\n',
    ),
    (
        "no-raw-pre",
        "index.tsx",
        "export const Injected = () => <pre>injected</pre>;\n",
    ),
    (
        "status-marker",
        "index.tsx",
        'import { Tag } from "antd";\n',
    ),
    (
        "no-ellipsis-truncation",
        "index.module.less",
        ".injected { text-overflow: ellipsis; }\n",
    ),
    (
        "no-antd-skeleton",
        "index.tsx",
        'import { Skeleton } from "antd";\n',
    ),
    (
        "no-hardcoded-label-width",
        "index.module.less",
        ".treeLabel { max-width: 260px; }\n",
    ),
    (
        "no-silent-load-failure",
        "index.tsx",
        "export const Injected = Promise.resolve(1).catch(() => null);\n",
    ),
    (
        "no-midpoint-tree-order",
        "components/RuleTree.tsx",
        "const injected = (a.y + b.y) / 2;\n",
    ),
    (
        "approval-single-owner",
        "index.tsx",
        "export const Injected = officeRulesApi.approve('rule-1');\n",
    ),
    (
        "panel-facts-first",
        "index.module.less",
        ".panelActions { display: flex; }\n",
    ),
    (
        "review-state-machine",
        "index.tsx",
        "export const Injected = rule.status === \"pending\" ? approveRule : rejectRule;\n",
    ),
    (
        "tree-label-opens-folder",
        "components/RuleTree.tsx",
        "onClick={() => handleLabelClick(item)}",
        "onClick={() => onSelect(item.node.id)}",
    ),
    (
        "tree-indent-layout",
        "components/RuleTree.tsx",
        "item.depth * INDENT",
        "columns[item.depth] ?? PAD_X",
    ),
    (
        "package-panel-shows-content",
        "index.tsx",
        ".get(selectedPkgId)",
        ".list()",
    ),
    (
        "bot-panel-shows-attributes",
        "index.tsx",
        "lead={agent.description ?? undefined}",
        "lead={undefined}",
    ),
    (
        "panel-rows-do-not-squeeze",
        "index.module.less",
        ".panelRow {\n  display: flex;\n  flex-direction: column;",
        ".panelRow {\n  display: flex;\n  flex-direction: row;",
    ),
    (
        "no-jump-primary-action",
        "index.tsx",
        'export const Injected = <PanelShell title="x" primary={{ label: t("office.roster.open", "进入"), onClick: () => navigate("/x") }} />;\n',
    ),
    (
        "search-single-source",
        "components/RuleTree.tsx",
        "const matchingIds = (placed: unknown, query: unknown) => placed;\n",
    ),
    (
        "applicable-rules-one-owner",
        "index.tsx",
        'export const Injected = rules.filter((rule) => rule.scope === "agent");\n',
    ),
    (
        "panel-follows-selection",
        "index.tsx",
        "projectionsForNode(selectedNode, projections, rules, agents)",
        "projections",
    ),
    (
        "no-two-char-button-space",
        "app:App.tsx",
        "autoInsertSpace: false",
        "autoInsertSpace: true",
    ),
    (
        "locale-keys-are-unique",
        "app:locales/zh.json",
        '      "scopeLabel": "层级",',
        '      "scopeLabel": "层级",\n      "scopeLabel": "层级",',
    ),
    (
        "content-comes-first",
        "components/RuleCard.tsx",
        "styles.ruleBodyHero",
        "styles.ruleMeta",
    ),
    (
        "identifiers-folded",
        "components/RuleCard.tsx",
        "useState(false)",
        "useState(true)",
    ),
    (
        "no-nested-scroll",
        "index.module.less",
        ".ruleBodyHero .ruleBodyInner {\n  max-height: none;",
        ".ruleBodyHero .ruleBodyInner {\n  max-height: 320px;",
    ),
    (
        "content-not-clamped",
        "components/RuleCard.tsx",
        "<RuleBody",
        "<OctopCardDesc><RuleBody</OctopCardDesc>",
    ),
    (
        "edit-in-place",
        "index.tsx",
        "export const Injected = <Modal title={t(\"office.rule.editTitle\", \"x\")} />;\n",
    ),
    (
        # the page stops handing the editor to the card — the edit area
        # disappears and every other assertion stays green
        "edit-in-place",
        "index.tsx",
        "            editor={\n"
        "              editingThisRule\n"
        "                ? {\n"
        "                    value: editText,\n"
        "                    onChange: setEditText,\n"
        "                    onSave: () => void saveEdit(false),\n"
        "                    onSaveAndSync: () => void saveEdit(true),\n"
        "                    onCancel: () => setEditing(null),\n"
        "                    busy,\n"
        "                  }\n"
        "                : undefined\n"
        "            }",
        "",
    ),
    (
        "sync-action-visible",
        "index.tsx",
        "        more={[\n          ...(canSubmit(selectedRule.status)",
        "        more={[\n          { key: \"sync\", label: t(\"office.rule.syncAll\", \"x\") },\n          ...(canSubmit(selectedRule.status)",
    ),
    (
        # the menu takes the secondary action and drops it — the button
        # never reaches the screen
        "sync-action-visible",
        "components/PanelShell.tsx",
        "      {secondary ? (\n"
        "        <Button\n"
        "          size=\"small\"\n"
        "          loading={secondary.loading}\n"
        "          disabled={secondary.disabled}\n"
        "          onClick={secondary.onClick}\n"
        "        >\n"
        "          {secondary.label}\n"
        "        </Button>\n"
        "      ) : null}",
        "      {secondary ? null : null}",
    ),
    (
        "body-open-by-default",
        "components/RuleBody.tsx",
        "useState(true)",
        "useState(false)",
    ),
)


def selftest(root: Path) -> int:
    """Prove that every assertion can go red on a known-bad sample."""
    failures: list[str] = []
    for mutation in MUTATIONS:
        check_name, relative = mutation[0], mutation[1]
        # three items = append, four items = replace
        old, new = ("", mutation[2]) if len(mutation) == 3 else (mutation[2], mutation[3])
        with tempfile.TemporaryDirectory() as tmp:
            # the office dir sits two levels under the app src, so the
            # provider and the locale files stay reachable from the copy
            copy = Path(tmp) / "a" / "b" / "Office"
            copy.parent.mkdir(parents=True, exist_ok=True)
            shutil.copytree(root, copy)
            if relative.startswith(APP_SCOPE):
                tail = relative[len(APP_SCOPE):]
                target = copy.parents[1] / tail
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(
                    REPO_ROOT / "dashboard" / "src" / tail, target
                )
            else:
                target = copy / relative
            text = target.read_text(encoding="utf-8")
            if old:
                if old not in text:
                    failures.append(
                        f"{check_name}: the mutation target is gone — the "
                        "assertion and the selftest disagree"
                    )
                    continue
                text = text.replace(old, new, 1)
            else:
                text = text + new
            target.write_text(text, encoding="utf-8")
            violations = run_checks(copy)
            fired = [v for v in violations if v.check == check_name]
            if not fired:
                failures.append(f"{check_name}: the bad sample did not go red")
            else:
                print(f"ok  {check_name}: {fired[0].file}:{fired[0].line} — {fired[0].message}")

    # the clean tree must stay green
    clean = run_checks(root)
    if clean:
        failures.append(
            "the clean tree is not green: "
            + "; ".join(f"{v.check} {v.file}:{v.line}" for v in clean[:5])
        )
    else:
        print("ok  clean tree: no violations")

    if failures:
        print("\nSELFTEST FAILED")
        for failure in failures:
            print(f"  - {failure}")
        return 1
    print("\nSELFTEST PASSED — every assertion can fail")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", default=str(DEFAULT_ROOT), help="office source dir")
    parser.add_argument("--json", action="store_true", help="machine readable output")
    parser.add_argument("--selftest", action="store_true", help="prove the assertions fail")
    args = parser.parse_args()

    root = Path(args.root).resolve()
    if not root.is_dir():
        print(f"office source dir not found: {root}")
        return 2

    if args.selftest:
        return selftest(root)

    violations = run_checks(root)
    if args.json:
        print(
            json.dumps(
                {
                    "root": root.as_posix(),
                    "violations": [asdict(v) for v in violations],
                },
                ensure_ascii=False,
                indent=2,
            )
        )
    else:
        if violations:
            print(f"office UI check: {len(violations)} violation(s)")
            for violation in violations:
                print(
                    f"  [{violation.check}] {violation.file}:{violation.line} — {violation.message}"
                )
        else:
            print(f"office UI check: {len(CHECKS)} assertions, 0 violations")
    return 1 if violations else 0


if __name__ == "__main__":
    raise SystemExit(main())
