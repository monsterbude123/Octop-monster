"""Compare git blobs (raw, LF) against the live container files.

The Windows checkout has core.autocrlf=true, so working-tree bytes differ from
the blobs. This reads the blob bytes directly from git (no working tree) and
compares sha256 with what is actually deployed in the container.
"""

from __future__ import annotations

import hashlib
import subprocess
import sys

REPO = r"D:\workspace\octop-fork"
CONTAINER = "octop"

FILES = [
    "src/octop/api/app.py",
    "src/octop/api/openapi_meta.py",
    "src/octop/infra/users/permissions.py",
    "src/octop/infra/db/services.py",
    "src/octop/infra/db/migrations/029_peer_deliveries.sql",
    "src/octop/infra/db/migrations/029_peer_deliveries.pg.sql",
]


def blob_bytes(ref: str, path: str) -> bytes:
    out = subprocess.run(
        ["git", "-C", REPO, "cat-file", "blob", f"{ref}:{path}"],
        capture_output=True,
        check=True,
    )
    return out.stdout


def container_bytes(path: str) -> bytes | None:
    out = subprocess.run(
        ["docker", "exec", CONTAINER, "cat", f"/app/{path}"],
        capture_output=True,
    )
    if out.returncode != 0:
        return None
    return out.stdout


def main() -> int:
    ref = sys.argv[1] if len(sys.argv) > 1 else "v1.0.3b9"
    print(f"ref = {ref}\n")
    for path in FILES:
        local = blob_bytes(ref, path)
        remote = container_bytes(path)
        if remote is None:
            print(f"ABSENT-IN-CONTAINER  {path}")
            continue
        lh = hashlib.sha256(local).hexdigest()
        rh = hashlib.sha256(remote).hexdigest()
        verdict = "MATCH" if lh == rh else "DIFF"
        print(f"{verdict:8} {path}  blob={len(local)}B container={len(remote)}B")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
