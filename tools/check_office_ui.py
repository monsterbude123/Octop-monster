"""Check the office pages against the office visual contract.

The office pages are the only self-built interface family of this product,
so their rules are machine checked instead of being written down and hoped
for. Six assertions, each of them about a defect that really happened:

1. no hard coded token fallback   — `var(--fn-x, #hex)` bypasses the theme
2. no antd Empty                  — the empty state has one owner (EmptyState)
3. no raw pre element             — rule text goes through the Markdown owner
4. one status marker with icon+text — no antd preset capsules for a status
5. no ellipsis truncation         — a long reason must be readable to the end
6. no antd Skeleton               — the skeleton has one owner (components/Skeleton)
7. no hard coded label width      — the tree label width comes from the layout
8. no silent load failure         — a failed load must be reported, not read as empty
9. no midpoint tree order         — the rows of the tree are in document order
7. no hard coded label width      — the tree label width comes from the layout,
                                     a fixed pixel value makes two columns collide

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
)


def run_checks(root: Path) -> list[Violation]:
    violations: list[Violation] = []
    for _, check in CHECKS:
        violations.extend(check(root))
    return violations


# --- self test --------------------------------------------------------------

MUTATIONS: tuple[tuple[str, str, str], ...] = (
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
)


def selftest(root: Path) -> int:
    """Prove that every assertion can go red on a known-bad sample."""
    failures: list[str] = []
    for check_name, relative, injected in MUTATIONS:
        with tempfile.TemporaryDirectory() as tmp:
            copy = Path(tmp) / "Office"
            shutil.copytree(root, copy)
            target = copy / relative
            with target.open("a", encoding="utf-8") as handle:
                handle.write(injected)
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
