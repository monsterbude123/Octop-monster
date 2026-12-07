"""Baseline check before shipping a patch layer over the deployed image.

For every file the patch overwrites: the bytes in the running container must
equal the bytes of the branch baseline commit (the state the patch was
derived from). If they differ, the patch would silently revert a deployed
hotfix — the build must go red instead.

Usage:
    python tools/check_patch_baseline.py <container> <baseline-commit> <repo>
"""

from __future__ import annotations

import hashlib
import subprocess
import sys

OVERWRITES = [
    "src/octop/api/app.py",
    "src/octop/api/openapi_meta.py",
    "src/octop/api/routers/agents.py",
    "src/octop/api/routers/workspace.py",
    "src/octop/infra/db/services.py",
    "src/octop/infra/users/permissions.py",
    "src/octop/infra/users/preferences.py",
]

NEW_FILES = [
    "src/octop/api/routers/office_rules.py",
    "src/octop/infra/agents/office/__init__.py",
    "src/octop/infra/agents/office/rules.py",
    "src/octop/infra/agents/office/targets.py",
    "src/octop/infra/db/migrations/030_rule_specs.sql",
    "src/octop/infra/db/migrations/030_rule_specs.pg.sql",
    "src/octop/infra/db/repos/rule_specs.py",
]


def main() -> int:
    container, commit, repo = sys.argv[1], sys.argv[2], sys.argv[3]
    bad = []
    print(f"{'file':52} {'container':10} {'baseline':10} verdict")
    for rel in OVERWRITES:
        live = subprocess.run(
            ["docker", "exec", container, "sha256sum", f"/app/{rel}"],
            capture_output=True, text=True,
        )
        live_sha = live.stdout.split()[0] if live.returncode == 0 else "MISSING"
        blob = subprocess.run(
            ["git", "-C", repo, "cat-file", "blob", f"{commit}:{rel}"],
            capture_output=True,
        )
        base_sha = (
            hashlib.sha256(blob.stdout).hexdigest() if blob.returncode == 0 else "MISSING"
        )
        ok = live_sha == base_sha and live_sha != "MISSING"
        print(f"{rel:52} {live_sha[:10]:10} {base_sha[:10]:10} {'MATCH' if ok else 'DIFFER'}")
        if not ok:
            bad.append(rel)
    for rel in NEW_FILES:
        exists = subprocess.run(
            ["docker", "exec", container, "test", "-e", f"/app/{rel}"],
            capture_output=True,
        )
        state = "ALREADY-EXISTS" if exists.returncode == 0 else "new"
        if state == "ALREADY-EXISTS":
            bad.append(f"{rel} (already in image)")
        print(f"{rel:52} {'-':10} {'-':10} {state}")

    if bad:
        print("\nFAIL: baseline mismatch:")
        for b in bad:
            print("  ", b)
        return 1
    print("\nOK: every overwritten file in the container matches the patch baseline")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
