"""Rebuild the SPA from LF-exact sources.

Why this exists: the working tree carries CRLF in files whose git blobs are LF
(`core.eol=lf` hides that from `git status`). Building from that tree ships
assets that differ from the image for line-ending reasons alone — the
"only my change moved" contract cannot be demonstrated.

Steps:
  1. export HEAD's dashboard with `git archive` (blob bytes = LF),
  2. overlay the files this change touched, CRLF-normalised to LF unless the
     original blob was CRLF,
  3. build there.

Usage:
    python tools/prepare_lf_build.py <target_dir>
"""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
TEXT_SUFFIXES = {".ts", ".tsx", ".less", ".json", ".css", ".js", ".jsx", ".mjs", ".cjs", ".svg", ".html"}


def git_bytes(*args: str) -> bytes:
    return subprocess.run(["git", "-C", str(REPO), *args], capture_output=True, check=True).stdout


def blob_has_crlf(path: str) -> bool:
    try:
        data = git_bytes("cat-file", "blob", f"HEAD:{path}")
    except subprocess.CalledProcessError:
        return False
    return b"\r\n" in data


def status_paths() -> tuple[list[str], list[str]]:
    out = git_bytes("status", "--porcelain=v1", "-z").decode("utf-8", errors="replace")
    modified, untracked = [], []
    for entry in out.split("\0"):
        if not entry:
            continue
        code, _, path = entry[:2], entry[2:3], entry[3:]
        if code == "??":
            untracked.append(path)
        elif path:
            modified.append(path)
    return modified, untracked


def collect(paths: list[str]) -> list[str]:
    out = []
    for p in paths:
        full = REPO / p
        if full.is_dir():
            for child in full.rglob("*"):
                if child.is_file():
                    out.append(child.relative_to(REPO).as_posix())
        elif full.is_file():
            out.append(p)
    return out


def main() -> int:
    target = Path(sys.argv[1]).resolve()
    dashboard = target / "dashboard"
    dashboard.mkdir(parents=True, exist_ok=True)

    archive = git_bytes("archive", "--format=tar", "HEAD", "dashboard")
    subprocess.run(
        ["tar", "-xf", "-", "-C", str(target)], input=archive, check=True
    )
    print(f"exported HEAD dashboard -> {dashboard}")

    modified, untracked = status_paths()
    touched = collect(
        [p for p in modified + untracked if p.startswith("dashboard/")]
    )
    normalized = kept = 0
    for rel in touched:
        src = REPO / rel
        dst = target / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        data = src.read_bytes()
        if src.suffix.lower() in TEXT_SUFFIXES and b"\r\n" in data:
            if blob_has_crlf(rel):
                kept += 1
            else:
                data = data.replace(b"\r\n", b"\n")
                normalized += 1
        dst.write_bytes(data)
    print(f"overlaid {len(touched)} files (crlf->lf: {normalized}, kept-crlf: {kept})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
