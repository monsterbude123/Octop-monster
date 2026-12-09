"""Compare a locally built SPA against the SPA shipped inside the container.

Usage:
    python tools/compare_spa.py <built_dir>

Exit code 0 when the two trees match file-for-file (names + sha256),
1 otherwise. Prints the differing files so a rebuild can be judged by
"only my change moved" rather than by eyeballing a directory listing.
"""

from __future__ import annotations

import hashlib
import subprocess
import sys
from pathlib import Path

CONTAINER = "octop"
CONTAINER_ROOT = "/app/src/octop/dashboard"


def tree(root: Path) -> dict[str, str]:
    out: dict[str, str] = {}
    for p in sorted(root.rglob("*")):
        if p.is_file():
            rel = p.relative_to(root).as_posix()
            out[rel] = hashlib.sha256(p.read_bytes()).hexdigest()
    return out


def container_tree() -> dict[str, str]:
    """Hash the container tree in ONE exec.

    The obvious version calls ``docker exec sha256sum`` once per file -
    493 files meant 493 exec round-trips (~0.35 s each, ~100 s of waiting).
    One ``find -exec sha256sum {} +`` does the same work in one round-trip.
    """
    out: dict[str, str] = {}
    result = subprocess.run(
        [
            "docker",
            "exec",
            CONTAINER,
            "sh",
            "-c",
            f"cd {CONTAINER_ROOT} && find . -type f -exec sha256sum {{}} +",
        ],
        capture_output=True,
        check=True,
        text=True,
    )
    for line in result.stdout.splitlines():
        digest, _, rel = line.partition("  ")
        rel = rel.strip().lstrip("./")
        if rel:
            out[rel] = digest.strip()
    return out
    listing = subprocess.run(
        ["docker", "exec", CONTAINER, "find", CONTAINER_ROOT, "-type", "f"],
        capture_output=True,
        check=True,
        text=True,
    ).stdout.split()
    out: dict[str, str] = {}
    for path in listing:
        rel = path[len(CONTAINER_ROOT) + 1 :]
        digest = subprocess.run(
            ["docker", "exec", CONTAINER, "sha256sum", path],
            capture_output=True,
            check=True,
            text=True,
        ).stdout.split()[0]
        out[rel] = digest
    return out


def main() -> int:
    if len(sys.argv) < 2:
        print(__doc__)
        return 2
    built = tree(Path(sys.argv[1]))
    shipped = container_tree()

    only_built = sorted(set(built) - set(shipped))
    only_shipped = sorted(set(shipped) - set(built))
    changed = sorted(r for r in set(built) & set(shipped) if built[r] != shipped[r])

    print(f"built   : {len(built)} files")
    print(f"shipped : {len(shipped)} files")
    print(f"only in built   : {len(only_built)}")
    print(f"only in shipped : {len(only_shipped)}")
    print(f"content differs : {len(changed)}")
    for label, items in (
        ("only-built", only_built),
        ("only-shipped", only_shipped),
        ("changed", changed),
    ):
        for item in items[:40]:
            print(f"  {label}: {item}")
        if len(items) > 40:
            print(f"  {label}: ... and {len(items) - 40} more")

    identical = not (only_built or only_shipped or changed)
    print("RESULT:", "IDENTICAL" if identical else "DIFFERS")
    return 0 if identical else 1


if __name__ == "__main__":
    raise SystemExit(main())
