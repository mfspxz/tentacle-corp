#!/usr/bin/env node
// reliability-report.mjs — 7-day per-lane reliability report from dogfood-log.jsonl.
// Usage: node reliability-report.mjs [--days=7]
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const days = Number((process.argv.find(a => a.startsWith("--days=")) || "--days=7").split("=")[1]);
const cutoff = Date.now() - days * 86400_000;

const lines = readFileSync(join(HERE, "dogfood-log.jsonl"), "utf8").split("\n").filter(Boolean);
const rows = lines.map(l => { try { return JSON.parse(l); } catch { return null; } })
  .filter(r => r && new Date(r.ts).getTime() >= cutoff);

const byLane = {};
let total = 0, ok = 0;
for (const r of rows) {
  total++;
  const lane = r.lane || "unknown";
  byLane[lane] ??= { total: 0, ok: 0, lat: [] };
  byLane[lane].total++;
  if (r.ok) { ok++; byLane[lane].ok++; byLane[lane].lat.push(r.latency_ms); }
}
console.log(`window_days=${days} observations=${total} success_rate=${total ? (ok / total).toFixed(3) : "n/a"}`);
for (const [lane, s] of Object.entries(byLane).sort()) {
  const avg = s.lat.length ? Math.round(s.lat.reduce((a, b) => a + b, 0) / s.lat.length) : null;
  console.log(`  ${lane}: ${s.ok}/${s.total} ok, avg_latency_ms=${avg ?? "n/a"}`);
}
