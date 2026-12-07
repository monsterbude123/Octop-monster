-- Schema v30: office-area rules — source of truth plus projection ledger.
--
-- `rule_specs` is the single source of truth for the rules of one office
-- (one Octop instance). A rule is only in force after it went through the
-- review flow: draft -> pending -> approved -> projected. Editing an approved
-- rule bumps `version` and sends it back to `draft`, so "changed but not
-- reviewed" is an explicit state instead of a silent overwrite.
--
-- `rule_projections` records where a rule was projected (written) and with
-- which content sha. It is the ledger used for idempotency (skip a write
-- when the target already carries the current sha), for conflict detection
-- (the target was edited by a human) and for reconciliation (the target
-- drifted away from the ledger).

CREATE TABLE IF NOT EXISTS rule_specs (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    rule_id      TEXT NOT NULL UNIQUE,
    scope        TEXT NOT NULL,
    scope_key    TEXT NOT NULL DEFAULT '',
    title        TEXT NOT NULL DEFAULT '',
    content      TEXT NOT NULL DEFAULT '',
    content_sha  TEXT NOT NULL DEFAULT '',
    status       TEXT NOT NULL DEFAULT 'draft',
    version      INTEGER NOT NULL DEFAULT 1,
    author_id    TEXT,
    reviewer_id  TEXT,
    review_note  TEXT,
    created_at   INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL,
    reviewed_at  INTEGER
);

CREATE INDEX IF NOT EXISTS idx_rule_specs_scope ON rule_specs(scope, scope_key);
CREATE INDEX IF NOT EXISTS idx_rule_specs_status ON rule_specs(status);

CREATE TABLE IF NOT EXISTS rule_projections (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    rule_id      TEXT NOT NULL REFERENCES rule_specs(rule_id) ON DELETE CASCADE,
    target_kind  TEXT NOT NULL,
    target_id    TEXT NOT NULL DEFAULT '',
    target_path  TEXT NOT NULL DEFAULT '',
    content_sha  TEXT NOT NULL DEFAULT '',
    state        TEXT NOT NULL DEFAULT 'applied',
    detail       TEXT,
    updated_at   INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rule_projections_rule ON rule_projections(rule_id);
CREATE INDEX IF NOT EXISTS idx_rule_projections_state ON rule_projections(state);

UPDATE _schema_version SET version = 30;
