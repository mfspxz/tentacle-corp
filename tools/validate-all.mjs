#!/usr/bin/env node
/**
 * validate-all.mjs — one command that runs every project validation.
 *
 * Usage: node validate-all.mjs [--root=~/workspace/free-stack] [--skip-harness]
 *
 * Checks:
 *   1. node --check on every .js/.mjs in <root>/workers/
 *   2. JSON parse + structural check of every <root>/n8n/*.json
 *      (nodes have id/name/type; connections reference real node names)
 *   3. YAML parse of <root>/github-actions/*.yml + <root>/server/*.yml
 *      (via python3+pyyaml if available; warn-skip otherwise)
 *   4. Full router test harness: node <root>/workers/test-router.mjs
 *   5. Secret scan: no real-looking credentials in workers/, n8n/,
 *      github-actions/, server/ (placeholders ignored)
 *   6. Dead-link check: relative .md/.json/.js/.mjs/.yml links in
 *      <root>/README.md resolve to real files
 *
 * Exit 0 = all pass, 1 = any failure.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import os from "node:os";

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = a.match(/^--([^=]+)=(.*)$/);
    return m ? [m[1], m[2]] : [a.replace(/^--/, ""), true];
  })
);
const ROOT = (args.root || "~/workspace/free-stack").replace(/^~/, os.homedir());
const results = [];
const ok = (name, detail = "") => results.push({ name, pass: true, detail });
const bad = (name, detail = "") => results.push({ name, pass: false, detail });
const warn = (name, detail = "") => results.push({ name, pass: true, warn: true, detail });

async function* walk(dir, exts) {
  let entries = [];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === "node_modules" || e.name === ".git") continue;
      yield* walk(p, exts);
    } else if (exts.some((x) => e.name.endsWith(x))) yield p;
  }
}

/* 1. node --check */
{
  const files = [];
  for await (const f of walk(path.join(ROOT, "workers"), [".js", ".mjs"])) files.push(f);
  if (!files.length) bad("js-check", "no .js/.mjs files found in workers/");
  else {
    const failed = [];
    for (const f of files) {
      const r = spawnSync(process.execPath, ["--check", f], { encoding: "utf8" });
      if (r.status !== 0) failed.push(path.basename(f));
    }
    failed.length ? bad("js-check", "failed: " + failed.join(", ")) : ok("js-check", `${files.length} files`);
  }
}

/* 2. n8n JSON structural check */
{
  const dir = path.join(ROOT, "n8n");
  const files = [];
  for await (const f of walk(dir, [".json"])) files.push(f);
  if (!files.length) bad("n8n-json", "no workflow files found");
  else {
    const failed = [];
    for (const f of files) {
      try {
        const w = JSON.parse(await readFile(f, "utf8"));
        const names = new Set((w.nodes || []).map((n) => n.name));
        for (const n of w.nodes || [])
          if (!n.id || !n.name || !n.type) throw new Error(`node missing id/name/type`);
        for (const [src, outs] of Object.entries(w.connections || {})) {
          if (!names.has(src)) throw new Error(`connection source "${src}" is not a node`);
          for (const branch of Object.values(outs.main || {}))
            for (const link of branch.flat())
              if (!names.has(link.node)) throw new Error(`connection target "${link.node}" is not a node`);
        }
      } catch (e) {
        failed.push(`${path.basename(f)}: ${e.message}`);
      }
    }
    failed.length ? bad("n8n-json", failed.join(" | ")) : ok("n8n-json", `${files.length} workflows`);
  }
}

/* 3. YAML parse */
{
  const files = [];
  for await (const f of walk(path.join(ROOT, "github-actions"), [".yml"])) files.push(f);
  for await (const f of walk(path.join(ROOT, "server"), [".yml"])) files.push(f);
  const py = spawnSync("python3", ["-c", "import yaml; print('ok')"], { encoding: "utf8" });
  if (py.status !== 0) {
    results.push({ name: "yaml-parse", pass: true, detail: "SKIPPED (python3+pyyaml unavailable)" });
  } else if (!files.length) {
    bad("yaml-parse", "no .yml files found");
  } else {
    const failed = [];
    for (const f of files) {
      const r = spawnSync(
        "python3",
        ["-c", "import sys,yaml; yaml.safe_load(open(sys.argv[1]))", f],
        { encoding: "utf8" }
      );
      if (r.status !== 0) failed.push(path.basename(f));
    }
    failed.length ? bad("yaml-parse", "failed: " + failed.join(", ")) : ok("yaml-parse", `${files.length} files`);
  }
}

/* 4. Router test harness */
if (args["skip-harness"]) {
  results.push({ name: "test-harness", pass: true, detail: "SKIPPED (--skip-harness)" });
} else {
  const harness = path.join(ROOT, "workers", "test-router.mjs");
  if (!existsSync(harness)) bad("test-harness", "test-router.mjs not found");
  else {
    try {
      const out = execFileSync(process.execPath, [harness], { timeout: 180_000, encoding: "utf8" });
      const m = out.match(/(\d+)\/(\d+) scenarios passed/);
      if (m && m[1] === m[2]) ok("test-harness", `${m[1]}/${m[2]} scenarios green`);
      else bad("test-harness", m ? `${m[1]}/${m[2]} — see output` : "could not parse summary");
    } catch (e) {
      const tail = String(e.stdout || e.message).split("\n").filter((l) => l.startsWith("FAIL")).join(" | ");
      bad("test-harness", tail.slice(0, 400) || "harness exited non-zero");
    }
  }
}

/* 5. Secret scan */
{
  const patterns = [
    /sk-[A-Za-z0-9_-]{20,}/,
    /nvapi-[A-Za-z0-9_-]{16,}/,
    /gh[pousr]_[A-Za-z0-9]{20,}/,
    /xox[bap]-[A-Za-z0-9-]{10,}/,
    /AIza[0-9A-Za-z_-]{20,}/,
    /["']Bearer [A-Za-z0-9_-]{24,}["']/,
  ];
  const placeholder = /CHANGE_ME|EXAMPLE|YOUR_|your-|placeholder|<\w+>|k-router|k-gemini|k-groq|k-mistral|k-zai|k-nvidia|k-or|k-sambanova|Bearer unused|test123|sk-test/i;
  const hits = [];
  for (const sub of ["workers", "n8n", "github-actions", "server"]) {
    for await (const f of walk(path.join(ROOT, sub), [".js", ".mjs", ".json", ".yml", ".sh"])) {
      if (f.endsWith(".bak")) continue;
      const text = await readFile(f, "utf8");
      for (const line of text.split("\n")) {
        for (const p of patterns) {
          const m = line.match(p);
          if (m && !placeholder.test(line)) hits.push(`${path.relative(ROOT, f)}: ${m[0].slice(0, 24)}…`);
        }
      }
    }
  }
  hits.length ? bad("secret-scan", hits.slice(0, 8).join(" | ")) : ok("secret-scan", "no real credentials");
}

/* 5b. Auth-literal review — flag ANY hardcoded Authorization header value for
 * human review, even inert placeholders. Lesson 2026-10-06: a "Bearer unused"
 * literal sailed through the secret scan because it looked harmless. Harmless
 * or not, hardcoded auth literals get eyes on them. Warn-only, never fail. */
{
  const hits = [];
  for (const sub of ["workers", "n8n", "github-actions", "server"]) {
    for await (const f of walk(path.join(ROOT, sub), [".js", ".mjs", ".json", ".yml", ".sh"])) {
      if (f.endsWith(".bak")) continue;
      const text = await readFile(f, "utf8");
      for (const line of text.split("\n")) {
        if (/["']Authorization["']\s*:\s*["'][^"']+["']/.test(line) && !/env\.|process\.env|ROUTER_KEY/.test(line)) {
          hits.push(`${path.relative(ROOT, f)}: ${line.trim().slice(0, 60)}…`);
        }
      }
    }
  }
  hits.length ? warn("auth-literal-review", `human review needed: ${hits.slice(0, 8).join(" | ")}`) : ok("auth-literal-review", "no hardcoded Authorization literals");
}

/* 6. File-reference check on README (backtick-quoted paths) */
{
  const readme = path.join(ROOT, "README.md");
  if (!existsSync(readme)) bad("readme-links", "README.md not found");
  else {
    const text = await readFile(readme, "utf8");
    const refs = [...text.matchAll(/`([A-Za-z0-9_./-]+\.(?:md|json|js|mjs|yml|yaml|mmd|webp|png))`/g)]
      .map((m) => m[1])
      .filter((u) => !u.startsWith("http"));
    const missing = [...new Set(refs)].filter((u) => !existsSync(path.join(ROOT, u)));
    missing.length
      ? bad("readme-links", "missing: " + missing.join(", "))
      : ok("readme-links", `${new Set(refs).size} file refs resolve`);
  }
}

/* 7. Build journal check (G1): today's hour-log exists with wave entries;
 * DAG audit_trail[] entries carry ts, plan_version, actor, status */
{
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Vancouver" });
  const log = path.join(ROOT, `hour-log-${today}.md`);
  if (!existsSync(log)) {
    bad("journal", `today's hour-log (${path.basename(log)}) missing`);
  } else {
    const text = await readFile(log, "utf8");
    const waves = text
      .split("\n")
      .filter((l) => /^##\s+\d{1,2}:\d{2}\b/i.test(l) && /wave/i.test(l)).length;
    waves ? ok("journal-log", `${waves} wave entries today`) : bad("journal-log", "no wave entries found");
  }
  const dagPath = path.join(os.homedir(), "workspace/graph-recalibration/tentacle-build-order.dag.json");
  if (!existsSync(dagPath)) {
    bad("journal-audit-trail", "DAG JSON not found");
  } else {
    try {
      const dag = JSON.parse(await readFile(dagPath, "utf8"));
      const broken = [];
      for (const n of dag.nodes || [])
        for (const e of n.audit_trail || [])
          if (!e.ts || !e.plan_version || !e.actor || !e.status) broken.push(n.id);
      broken.length
        ? bad("journal-audit-trail", "incomplete entries on: " + [...new Set(broken)].join(", "))
        : ok("journal-audit-trail", "all entries carry ts/plan_version/actor/status");
    } catch (e) {
      bad("journal-audit-trail", "DAG JSON parse failed: " + e.message);
    }
  }
}

let fail = 0;
for (const r of results) {
  const tag = r.pass ? (r.warn ? "WARN" : "PASS") : "FAIL";
  console.log(`${tag}  ${r.name}${r.detail ? " — " + r.detail : ""}`);
  if (!r.pass) fail++;
}
console.log(`\n${results.length - fail}/${results.length} checks passed`);
process.exit(fail ? 1 : 0);
