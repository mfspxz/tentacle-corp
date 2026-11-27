-- 0001_heartbeat_log.sql — D1 migration for the Merkle-logged heartbeat ingest.
-- One row per device batch. The chain: batch_root[i] = MerkleRoot([root[i-1], leaves[i]]).
-- ADD-only: rows are never updated or deleted (matches the ledger discipline).

CREATE TABLE IF NOT EXISTS heartbeat_log (
  batch_index    INTEGER PRIMARY KEY,   -- server-assigned, 0,1,2... (the chain order)
  device_id      TEXT NOT NULL,         -- e.g. "pixel8"
  leaf_hashes    TEXT NOT NULL,         -- JSON array of hex SHA-256 leaf hashes
  batch_root     TEXT NOT NULL,         -- hex Merkle root of [prev_root, ...leaves]
  prev_root      TEXT NOT NULL,         -- hex root of batch_index-1 (genesis = 64 zeros)
  entry_count    INTEGER NOT NULL,      -- len(leaf_hashes), sanity check
  client_batch_id TEXT UNIQUE,         -- optional device idempotency key (NULL = no dedupe)
  ts             TEXT NOT NULL          -- UTC ISO-8601, server receipt time
);

CREATE INDEX IF NOT EXISTS idx_heartbeat_device_ts
  ON heartbeat_log(device_id, ts);
