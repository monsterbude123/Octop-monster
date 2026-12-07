"""Package the office-rules change as a local patch layer.

The deliverable shape is the one the deploy repo already uses: a patch
directory with flat-named files plus the rebuilt SPA, copied over the
prebuilt upstream image by the Dockerfile.

Usage:
    python tools/package_patch.py <repo> <out_dir>
"""

from __future__ import annotations

import hashlib
import shutil
import sys
from pathlib import Path

BACKEND = {
    "src/octop/api/app.py": "api_app.py",
    "src/octop/api/openapi_meta.py": "api_openapi_meta.py",
    "src/octop/api/routers/agents.py": "api_routers_agents.py",
    "src/octop/api/routers/office_rules.py": "api_routers_office_rules.py",
    "src/octop/api/routers/workspace.py": "api_routers_workspace.py",
    "src/octop/infra/agents/office/__init__.py": "infra_agents_office_init.py",
    "src/octop/infra/agents/office/rules.py": "infra_agents_office_rules.py",
    "src/octop/infra/agents/office/targets.py": "infra_agents_office_targets.py",
    "src/octop/infra/db/migrations/030_rule_specs.pg.sql": "migrations_030_rule_specs.pg.sql",
    "src/octop/infra/db/migrations/030_rule_specs.sql": "migrations_030_rule_specs.sql",
    "src/octop/infra/db/repos/rule_specs.py": "infra_db_repos_rule_specs.py",
    "src/octop/infra/db/services.py": "infra_db_services.py",
    "src/octop/infra/users/permissions.py": "infra_users_permissions.py",
    "src/octop/infra/users/preferences.py": "infra_users_preferences.py",
}

# where the file lives in the image
TARGET = {
    "api_app.py": "/app/src/octop/api/app.py",
    "api_openapi_meta.py": "/app/src/octop/api/openapi_meta.py",
    "api_routers_agents.py": "/app/src/octop/api/routers/agents.py",
    "api_routers_office_rules.py": "/app/src/octop/api/routers/office_rules.py",
    "api_routers_workspace.py": "/app/src/octop/api/routers/workspace.py",
    "infra_agents_office_init.py": "/app/src/octop/infra/agents/office/__init__.py",
    "infra_agents_office_rules.py": "/app/src/octop/infra/agents/office/rules.py",
    "infra_agents_office_targets.py": "/app/src/octop/infra/agents/office/targets.py",
    "migrations_030_rule_specs.pg.sql": "/app/src/octop/infra/db/migrations/030_rule_specs.pg.sql",
    "migrations_030_rule_specs.sql": "/app/src/octop/infra/db/migrations/030_rule_specs.sql",
    "infra_db_repos_rule_specs.py": "/app/src/octop/infra/db/repos/rule_specs.py",
    "infra_db_services.py": "/app/src/octop/infra/db/services.py",
    "infra_users_permissions.py": "/app/src/octop/infra/users/permissions.py",
    "infra_users_preferences.py": "/app/src/octop/infra/users/preferences.py",
}


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main() -> int:
    repo = Path(sys.argv[1]).resolve()
    out = Path(sys.argv[2]).resolve()
    out.mkdir(parents=True, exist_ok=True)

    lines = []
    for src, flat in BACKEND.items():
        s = repo / src
        if not s.is_file():
            print(f"missing: {src}")
            return 1
        d = out / flat
        shutil.copy2(s, d)
        data = d.read_bytes()
        if b"\r\n" in data:
            print(f"CRLF in {flat} — refusing to package")
            return 1
        lines.append((flat, TARGET[flat], sha256(d)))
        print(f"{flat:38} <- {src:55} {sha256(d)[:12]}")

    manifest = ["# office-rules patch layer — file -> target -> sha256 (patched bytes)", ""]
    manifest += [f"{sha}  {target}" for _, target, sha in lines]
    (out / "MANIFEST.sha256").write_text("\n".join(manifest) + "\n", encoding="utf-8")
    print(f"\nmanifest -> {out / 'MANIFEST.sha256'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
