"""Sync one directory tree onto another, file by file.

Used to refresh the gitignored SPA build output in the fork working tree with
the LF-exact rebuild. Deletes only the files that the new build does not
contain (stale hashed assets) — one unlink per file, never a recursive delete.
"""

from __future__ import annotations

import shutil
import sys
from pathlib import Path


def main() -> int:
    src = Path(sys.argv[1]).resolve()
    dst = Path(sys.argv[2]).resolve()
    if not src.is_dir():
        print(f"source missing: {src}")
        return 2

    src_files = {p.relative_to(src).as_posix(): p for p in src.rglob("*") if p.is_file()}
    dst_files = {p.relative_to(dst).as_posix(): p for p in dst.rglob("*") if p.is_file()} if dst.is_dir() else {}

    copied = 0
    for rel, s in src_files.items():
        d = dst / rel
        if dst_files.get(rel) is not None and dst_files[rel].read_bytes() == s.read_bytes():
            continue
        d.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(s, d)
        copied += 1

    removed = 0
    for rel, d in dst_files.items():
        if rel not in src_files:
            d.unlink()
            removed += 1

    for d in sorted(dst.rglob("*"), reverse=True):
        if d.is_dir() and not any(d.iterdir()):
            d.rmdir()

    print(f"copied={copied} removed={removed} total_now={len(src_files)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
