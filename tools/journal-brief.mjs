#!/usr/bin/env node
/**
 * journal-brief.mjs — the 5-minute test for the build journal convention (G1).
 *
 * Usage:
 *   node journal-brief.mjs <node-id> [--today-only]
 *   node journal-brief.mjs --topic <keyword>
 *
 * Prints a briefing assembled from the canonical DAG audit_trail[] plus the
 * session hour-logs: what the node built, every audit finding and pivot in
 * chronological order, current verdict. Answers "what broke last time".
 *
 * Dogfood rule: if this can't answer that for a node, the journal is broken —
 * fix the journal, not the tool.
 */
import { readFile, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import os from "node:os";

const HOME = os.homedir();
const DAG = path.join(HOME, "workspace/graph-recalibration/tentacle-build-order.dag.json");
const FREE = path.join(HOME, "workspace/free-stack");

const args = process.argv.slice(2);
const nodeId = args.find((a) => !a.startsWith("-")) || null;
const topicIdx = args.indexOf("--topic");
const topic = topicIdx >= 0 ? args[topicIdx + 1] : null;

function hr(s = "─", n = 60) {
  console.log(s.repeat(n));
}

/* Cap output so the 5-minute test can't fail from verbosity: the brief
 * must stay skimmable even when a node has a long history. */
let printed = 0;
const MAX_LINES = 120;
const _log = console.log.bind(console);
console.log = (...a) => {
  if (printed >= MAX_LINES) {
    if (printed === MAX_LINES) {
      _log("… (truncated — see hour-log for full history)");
      printed++;
    }
    return;
  }
  printed++;
  _log(...a);
};

async function loadDag() {
  return JSON.parse(await readFile(DAG, "utf8"));
}

async function hourLogs() {
  const out = [];
  let entries = [];
  try {
    entries = await readdir(FREE);
  } catch {
    return out;
  }
  for (const e of entries) {
    const m = e.match(/^hour-log-(\d{4}-\d{2}-\d{2})\.md$/);
    if (m) out.push({ date: m[1], file: path.join(FREE, e) });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** Split a log into wave entries on `## HH:MM` headers. */
async function waveEntries(file) {
  const text = await readFile(file, "utf8");
  const lines = text.split("\n");
  const entries = [];
  let cur = null;
  for (const line of lines) {
    const h = line.match(/^##\s+(\d{1,2}:\d{2})\s+(.*)$/);
    if (h) {
      if (cur) entries.push(cur);
      cur = { time: h[1], title: h[2], body: [] };
    } else if (cur) {
      cur.body.push(line);
    }
  }
  if (cur) entries.push(cur);
  return entries;
}

async function briefNode(dag, id) {
  const node = dag.nodes.find((n) => n.id === id);
  if (!node) {
    console.error(`node "${id}" not found in DAG (version ${dag.version})`);
    process.exit(2);
  }
  console.log(`BRIEF — ${node.id}: ${node.title}  [plan ${dag.version}]`);
  hr();
  console.log(`status: ${node.status}   size: ${node.size}`);
  console.log(`what: ${node.what}`);
  console.log(`done_definition: ${node.done_definition}`);
  hr();
  const trail = node.audit_trail || [];
  if (!trail.length) console.log("(no audit_trail entries yet — journal is thin here)");
  for (const e of trail) {
    console.log(`\n[${e.ts}] wave ${e.wave} · ${e.actor} → ${e.status}  (plan ${e.plan_version})`);
    if (e.what_changed) console.log(`  changed: ${e.what_changed}`);
    if (e.audit_findings) console.log(`  audit:   ${e.audit_findings}`);
    if (e.pivot) console.log(`  pivot:   ${e.pivot}`);
  }
  // Hour-log mentions of this node id
  const logs = await hourLogs();
  let mentions = 0;
  for (const { date, file } of logs) {
    const entries = await waveEntries(file);
    for (const en of entries) {
      const body = en.body.join("\n");
      if (en.title.includes(id) || body.includes(id)) {
        mentions++;
        console.log(`\n[log ${date} ${en.time}] ${en.title}`);
        // print the verdict-y lines only: keeps the brief short
        for (const line of en.body) {
          const t = line.trim();
          if (/PROVEN|DISPROVEN|UNKNOWN|fixed|broke|fixed in place|FAIL|found/i.test(t) && t.length > 2)
            console.log(`   ${t.slice(0, 220)}`);
        }
      }
    }
  }
  if (!mentions) console.log("\n(no hour-log entries mention this node)");
  hr();
  console.log(`verdict: ${node.status === "done" ? "DONE — done_definition met + audit loop passed" : node.status.toUpperCase()}`);
}

async function briefTopic(dag, kw) {
  console.log(`TOPIC BRIEF — "${kw}"  [plan ${dag.version}]`);
  hr();
  for (const node of dag.nodes) {
    const hay = [node.id, node.title, node.what, node.done_definition]
      .concat((node.audit_trail || []).map((e) => [e.what_changed, e.audit_findings, e.pivot].join(" ")))
      .join("\n");
    if (hay.toLowerCase().includes(kw.toLowerCase())) {
      console.log(`\n${node.id} [${node.status}] — ${node.title}`);
      for (const e of node.audit_trail || [])
        if (e.audit_findings || e.pivot)
          console.log(`  ${e.ts}: ${e.audit_findings || ""}${e.pivot ? " → pivot: " + e.pivot : ""}`);
    }
  }
  const logs = await hourLogs();
  for (const { date, file } of logs) {
    for (const en of await waveEntries(file)) {
      const body = en.body.join("\n");
      if (body.toLowerCase().includes(kw.toLowerCase()) || en.title.toLowerCase().includes(kw.toLowerCase())) {
        console.log(`\n[log ${date} ${en.time}] ${en.title}`);
        for (const line of en.body) {
          const t = line.trim();
          if (t.toLowerCase().includes(kw.toLowerCase()) && t.length > 2)
            console.log(`   ${t.slice(0, 220)}`);
        }
      }
    }
  }
}

const dag = await loadDag();
if (!existsSync(DAG)) {
  console.error("DAG not found at " + DAG);
  process.exit(2);
}
if (topic) await briefTopic(dag, topic);
else if (nodeId) await briefNode(dag, nodeId);
else {
  console.error("usage: journal-brief.mjs <node-id> | --topic <keyword>");
  process.exit(2);
}
