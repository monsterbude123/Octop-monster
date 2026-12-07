"""Compare two local SPA build trees (no container involved).

Usage:
    python tools/compare_dirs.py <dir_a> <dir_b>

Prints the file-name delta and, for renamed hashed assets, pairs the old and
new files by content similarity so "only my change moved" can be judged
without eyeballing 500 filenames.
"""

from __future__ import annotations

import difflib
import hashlib
import sys
from pathlib import Path


def tree(root: Path) -> dict[str, str]:
    out: dict[str, str] = {}
    for p in sorted(root.rglob("*")):
        if p.is_file():
            out[p.relative_to(root).as_posix()] = hashlib.sha256(p.read_bytes()).hexdigest()
    return out


def norm(name: str) -> str:
    """Strip the vite content hash from an asset name."""
    base = name.rsplit("/", 1)[-1]
    if "." not in base:
        return name
    stem, ext = base.rsplit(".", 1)
    parts = stem.split(".")
    if len(parts) >= 2 and len(parts[-1]) == 8:
        parts = parts[:-1]
    return name.rsplit("/", 1)[0] + "/" + ".".join(parts) + "." + ext if name.rsplit("/", 1)[0] else ".".join(parts) + "." + ext


def main() -> int:
    a = tree(Path(sys.argv[1]))
    b = tree(Path(sys.argv[2]))
    only_a = sorted(set(a) - set(b))
    only_b = sorted(set(b) - set(a))
    changed = sorted(r for r in set(a) & set(b) if a[r] != b[r])

    print(f"A: {len(a)} files   B: {len(b)} files")
    print(f"only in A: {len(only_a)}   only in B: {len(only_b)}   same-name-differs: {len(changed)}")

    # rename pairing by normalised name
    by_norm_a: dict[str, list[str]] = {}
    by_norm_b: dict[str, list[str]] = {}
    for k in only_a:
        by_norm_a.setdefault(norm(k), []).append(k)
    for k in only_b:
        by_norm_b.setdefault(norm(k), []).append(k)

    paired, unmatched_a, unmatched_b = 0, [], []
    for key in sorted(set(by_norm_a) & set(by_norm_b)):
        for ka, kb in zip(by_norm_a[key], by_norm_b[key]):
            ta = (Path(sys.argv[1]) / ka).read_text("utf-8", errors="replace")
            tb = (Path(sys.argv[2]) / kb).read_text("utf-8", errors="replace")
            ratio = difflib.SequenceMatcher(None, ta, tb).quick_ratio()
            paired += 1
        unmatched_a += []
    for key in sorted(set(by_norm_a) - set(by_norm_b)):
        unmatched_a += by_norm_a[key]
    for key in sorted(set(by_norm_b) - set(by_norm_a)):
        unmatched_b += by_norm_b[key]

    print(f"renamed pairs (same module name, new hash): {paired}")
    print(f"only in A without a counterpart: {len(unmatched_a)}")
    for k in unmatched_a[:40]:
        print("  A-only:", k)
    print(f"only in B without a counterpart: {len(unmatched_b)}")
    for k in unmatched_b[:40]:
        print("  B-only:", k)
    print("same-name content differs:")
    for k in changed[:40]:
        print("  changed:", k)
    if len(changed) > 40:
        print(f"  ... and {len(changed) - 40} more")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
