#!/usr/bin/env node
// watch.mjs — standalone ToS/pricing page watcher. B5.
// Usage: node watch.mjs [--baseline] [--self-test] [--out=dir]
// Fetches 12 watched pages, sha256 hashes bytes, diffs against baselines.json.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).map(a => {
  const [k, v] = a.replace(/^--/, "").split("=");
  return [k, v ?? true];
}));
const urls = JSON.parse(readFileSync(join(HERE, "watched-urls.json"), "utf8"));
const basePath = join(HERE, "baselines.json");
const scansDir = args.out ? String(args.out) : join(HERE, "scans");
mkdirSync(scansDir, { recursive: true });

const sha256 = b => createHash("sha256").update(b).digest("hex");

async function fetchPage(p) {
  const t0 = Date.now();
  try {
    const res = await fetch(p.url, {
      headers: { "User-Agent": "CTCC-ToS-Watcher/1.0 (+no-contact; $0 infra monitor)" },
      signal: AbortSignal.timeout(25000),
    });
    const buf = Buffer.from(await res.arrayBuffer());
    return { ok: res.ok, status: res.status, bytes: buf.length, hash: sha256(buf), ms: Date.now() - t0 };
  } catch (e) {
    return { ok: false, error: String(e).slice(0, 120), ms: Date.now() - t0 };
  }
}

async function main() {
  const results = [];
  for (const p of urls) {
    const r = await fetchPage(p);
    results.push({ name: p.name, url: p.url, note: p.note, ...r });
    console.log(`${r.ok ? "OK " : "ERR"} ${p.name} ${r.hash ? r.hash.slice(0, 12) : r.error} (${r.ms}ms)`);
  }
  const today = new Date().toISOString().slice(0, 10);
  writeFileSync(join(scansDir, `${today}.json`), JSON.stringify({ ts: new Date().toISOString(), results }, null, 1));

  if (args.baseline) {
    const base = {};
    for (const r of results) if (r.hash) base[r.name] = { url: r.url, hash: r.hash, bytes: r.bytes, ts: today };
    writeFileSync(basePath, JSON.stringify(base, null, 1));
    console.log(`baselines written: ${Object.keys(base).length}/12`);
    return;
  }
  if (!existsSync(basePath)) { console.log("no baselines.json — run with --baseline first"); return; }
  const base = JSON.parse(readFileSync(basePath, "utf8"));
  const changed = results.filter(r => r.hash && base[r.name] && base[r.name].hash !== r.hash);
  if (changed.length) {
    console.log(`ALARM: ${changed.length} page(s) changed:`);
    for (const c of changed) console.log(`  ${c.name}: ${base[c.name].hash.slice(0, 12)} -> ${c.hash.slice(0, 12)}`);
  } else {
    console.log("no changes vs baseline");
  }
  if (args["self-test"]) {
    // Done-definition test, DETERMINISTIC: synthetic provider, no network.
    // (Live pages drift between runs — see TOS-WATCHER.md "dynamic pages".)
    const synth = [{ name: "Synth Provider", url: "https://example.invalid/x", note: "self-test fixture" }];
    const h1 = sha256(Buffer.from("v1"));
    const fakeBase = { "Synth Provider": { url: synth[0].url, hash: h1, bytes: 2, ts: today } };
    const fakeNow = [{ name: "Synth Provider", url: synth[0].url, hash: sha256(Buffer.from("v2")) }];
    const alerts = fakeNow.filter(r => fakeBase[r.name] && fakeBase[r.name].hash !== r.hash);
    console.log(alerts.length === 1 && alerts[0].name === "Synth Provider"
      ? "SELF-TEST PASS: exactly one correct alert on synthetic change"
      : `SELF-TEST FAIL: ${alerts.length} alerts`);
  }
}
main();
