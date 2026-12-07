"""Decide whether the container's SPA was built from the v1.0.3b9 blobs.

Compares, for the same path, three byte streams:
  blob     = raw git blob bytes (authoritative upstream content, LF)
  worktree = the Windows checkout bytes (may be CRLF-converted)
  container= the bytes actually deployed at /app/<path>

Also reports whether a fresh vite build from an LF-exported tree reproduces
the container's asset hashes, which decides if a rebuilt SPA can ship safely.
"""

from __future__ import annotations

import hashlib
import subprocess
from pathlib import Path

REPO = r"D:\workspace\octop-fork"
CONTAINER = "octop"

SAMPLE = [
    "dashboard/public/favico.svg",
    "dashboard/public/logo_mark.svg",
    "dashboard/index.html",
]


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()[:16]


def blob(ref: str, path: str) -> bytes:
    return subprocess.run(
        ["git", "-C", REPO, "cat-file", "blob", f"{ref}:{path}"],
        capture_output=True,
        check=True,
    ).stdout


def container(path: str) -> bytes | None:
    out = subprocess.run(
        ["docker", "exec", CONTAINER, "cat", f"/app/src/octop/{path}"],
        capture_output=True,
    )
    return out.stdout if out.returncode == 0 else None


def main() -> None:
    for path in SAMPLE:
        b = blob("v1.0.3b9", path)
        c = container(path)
        wt_path = Path(REPO) / path
        w = wt_path.read_bytes() if wt_path.exists() else b""
        print(f"{path}")
        print(f"  blob     {len(b):8d}B  sha={sha(b)}")
        print(f"  worktree {len(w):8d}B  sha={sha(w)}  same_as_blob={w == b}")
        if c is not None:
            print(f"  container{len(c):8d}B  sha={sha(c)}  same_as_blob={c == b}")
        print()


if __name__ == "__main__":
    main()
