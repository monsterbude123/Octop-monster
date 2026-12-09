"""Regression: a database that skipped a released migration still gets its schema.

The 029/030 hotfix branch shipped before 028 was released upstream, so databases
built from it sit at watermark >= 29 and the version check skips 028 forever.
The unconditional repair block at the end of run_migrations must still land
028's columns and tables.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from octop.infra.db import migrate
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool


def _columns(conn: Any, table: str) -> set[str]:
    return {row[1] for row in conn.execute(f"PRAGMA table_info({table})")}


def _tables(conn: Any) -> set[str]:
    return {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}


def test_database_that_skipped_028_still_gets_its_schema(tmp_path: Path) -> None:
    pool = SqlitePool(tmp_path / "octop.db")
    discover = migrate._discover
    migrate._discover = lambda dialect="sqlite": [(v, p) for v, p in discover(dialect) if v != 28]
    try:
        run_migrations(pool)
    finally:
        migrate._discover = discover

    with pool.connect() as conn:
        assert conn.execute("SELECT version FROM _schema_version").fetchone()[0] == 30
        assert "cron_runs" in _tables(conn)
        assert "hitl_pending" in _tables(conn)
        assert "cred_lease_owner" in _columns(conn, "connectors")
        assert "knowledge_base_ids" in _columns(conn, "cron_jobs")
        assert "model_ref" in _columns(conn, "proactive_care_config")
