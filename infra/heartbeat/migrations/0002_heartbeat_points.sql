-- 0002_heartbeat_points.sql — queryable GPS points alongside the Merkle log.
-- The heartbeat_log table stays the integrity layer (hashes only, ADD-only).
-- This table is the query layer for the ODIN map: live positions, trails, time travel.
-- Privacy: points live in Zackary's own D1 (his account). Ciphertext backups + public
-- artifacts may go to R2; raw points never leave this database unencrypted-at-rest.

CREATE TABLE IF NOT EXISTS heartbeat_points (
  batch_index INTEGER NOT NULL,   -- joins heartbeat_log.batch_index
  point_index INTEGER NOT NULL,   -- position within the batch
  device_id   TEXT NOT NULL,
  ts          TEXT NOT NULL,      -- device timestamp, UTC ISO-8601
  lat         REAL NOT NULL,
  lon         REAL NOT NULL,
  PRIMARY KEY (batch_index, point_index)
);

CREATE INDEX IF NOT EXISTS idx_points_device_ts
  ON heartbeat_points(device_id, ts);
