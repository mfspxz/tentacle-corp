-- 0003_cot_events.sql — ADD-only CoT (Cursor on Target) event store.
-- The CoT event is the canonical interchange language of the city: every
-- stream (positions, visits, entity changes, build/audit events, alerts)
-- is expressed as one envelope. Schema: ../cot/EVENT-SCHEMA.md
--
-- This table is NOT Merkle-chained. The heartbeat_log stays the integrity
-- layer ("can't lie, can't hide"); cot_events is the interchange layer.
-- ADD-only: rows are never updated or deleted. uid is the dedupe key:
-- re-ingesting the same event is a no-op, never a fork.
-- Positions are materialized at READ time (GET /positions?format=cot) and
-- are NOT written here — keeps D1 write volume inside the free tier.

CREATE TABLE IF NOT EXISTS cot_events (
  uid     TEXT PRIMARY KEY,   -- odin:{kind}:{source}:{key} — writer-owned, unique
  type    TEXT NOT NULL,      -- CoT type, e.g. a-f-G (taxonomy in EVENT-SCHEMA.md)
  how     TEXT,               -- CoT how, e.g. m-g (NULL = unstated)
  time    TEXT NOT NULL,      -- event/observation time, UTC ISO-8601
  start   TEXT NOT NULL,      -- validity start (defaults to time at write)
  stale   TEXT,               -- stale-after; last-known-good semantics (NULL = unstated)
  lat     REAL,               -- nullable: logical events (build/audit/entity) may have no point
  lon     REAL,
  hae     REAL,               -- height above ellipsoid, meters (NULL = unknown)
  ce      REAL,               -- circular error, meters (NULL = unknown)
  le      REAL,               -- linear error, meters (NULL = unknown)
  detail  TEXT NOT NULL DEFAULT '{}', -- JSON; odin: namespace reserved (see EVENT-SCHEMA.md)
  source  TEXT NOT NULL DEFAULT 'odin', -- writer stream: heartbeat|lifelog|graph|wave|geofence|...
  ts      TEXT NOT NULL        -- server receipt time, UTC ISO-8601
);

CREATE INDEX IF NOT EXISTS idx_cot_events_time   ON cot_events(time);
CREATE INDEX IF NOT EXISTS idx_cot_events_type   ON cot_events(type);
CREATE INDEX IF NOT EXISTS idx_cot_events_source ON cot_events(source);
