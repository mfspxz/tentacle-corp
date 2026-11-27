-- ops-graph SQLite DDL — implements ~/workspace/tentacle-corp/graph-schema.md
-- (temporal property graph: bi-temporal edges, ADD-only, trinary verdicts).
-- v1 · 2026-10-06 · workstream CITY-1 · C3-adjacent district.

CREATE TABLE IF NOT EXISTS top_nodes (
  id          TEXT PRIMARY KEY,
  kind        TEXT NOT NULL CHECK (kind IN ('router','lane','provider','check','page','episode')),
  label       TEXT NOT NULL,
  attrs_json  TEXT NOT NULL DEFAULT '{}',
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_top_nodes_kind  ON top_nodes(kind);
CREATE INDEX IF NOT EXISTS idx_top_nodes_label ON top_nodes(label);

CREATE TABLE IF NOT EXISTS top_edges (
  id              TEXT PRIMARY KEY,
  src             TEXT NOT NULL REFERENCES top_nodes(id),
  dst             TEXT NOT NULL REFERENCES top_nodes(id),
  kind            TEXT NOT NULL,
  valid_from      TEXT,
  valid_to        TEXT,
  created_at      TEXT NOT NULL,
  expired_at      TEXT,
  provenance_json TEXT NOT NULL DEFAULT '{}',
  props_json      TEXT NOT NULL DEFAULT '{}',
  confidence      REAL CHECK (confidence IS NULL OR (confidence >= 0.0 AND confidence <= 1.0)),
  verdict         TEXT NOT NULL DEFAULT 'unknown'
                       CHECK (verdict IN ('proven','disproven','unknown'))
);
CREATE INDEX IF NOT EXISTS idx_top_edges_src          ON top_edges(src);
CREATE INDEX IF NOT EXISTS idx_top_edges_dst          ON top_edges(dst);
CREATE INDEX IF NOT EXISTS idx_top_edges_kind         ON top_edges(kind);
CREATE INDEX IF NOT EXISTS idx_top_edges_valid_window ON top_edges(valid_from, valid_to);
CREATE INDEX IF NOT EXISTS idx_top_edges_verdict      ON top_edges(verdict);
CREATE INDEX IF NOT EXISTS idx_top_edges_txn          ON top_edges(created_at, expired_at);
