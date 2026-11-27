#!/usr/bin/env node
/**
 * sync-build-order.mjs — the single-source-of-truth enforcer.
 *
 * DECISION (G2-B, 2026-10-05): tentacle-build-order.dag.json is canonical.
 * BUILD-ORDER.md is the human-readable VIEW, regenerated from the DAG.
 *
 * Why: the engine mutates runtime state constantly (status todo->in_play->done,
 * audit_trail[] appends, plan-version pinning). A source of truth must be the
 * thing that changes. Hand-editing statuses in prose is where drift starts.
 *
 * Sync rule:
 *   - Runtime edits (status, audit_trail) -> DAG JSON only. Then re-render.
 *   - Content edits (new nodes, reword what/deps/done_definition) -> DAG JSON
 *     directly (or propose in chat; a wave agent applies). Then re-render.
 *   - NEVER hand-edit BUILD-ORDER.md content sections; --check will flag drift.
 *
 * Usage:
 *   node sync-build-order.mjs --render   # DAG -> BUILD-ORDER.md (view regen)
 *   node sync-build-order.mjs --check    # verify md matches DAG; exit 1 on drift
 */
import { readFileSync, writeFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DAG_PATH = resolve(ROOT, '../graph-recalibration/tentacle-build-order.dag.json');
const MD_PATH = resolve(ROOT, 'BUILD-ORDER.md');

const dag = JSON.parse(readFileSync(DAG_PATH, 'utf8'));
const TIER_NAMES = {
  meta: 'Tier 0 — Meta-tooling (build the tools that build)',
  foundation: 'Tier 1 — The foundation (nothing runs without these)',
  operations: 'Tier 2 — Operations (the city starts working)',
  presence: 'Tier 3 — Presence (the city goes public)',
  ambition: 'Tier 4 — Ambition (founder\u2019s judgment calls)',
};
const TIER_ORDER = ['meta', 'foundation', 'operations', 'presence', 'ambition'];
const TIER_BLURB = {
  ambition: 'These are L-sized campaigns. They start only when Tiers 0–3 are green and boring. Each gets its own build order when its turn comes. Listed in leverage order.',
};

function statusBadge(n) {
  if (n.status === 'done') return ' ✅ DONE';
  if (n.status === 'in_play') return ' 🔄 IN PLAY';
  if (n.status === 'blocked') return ' ⛔ BLOCKED';
  return '';
}

function render() {
  const byTier = {};
  for (const n of dag.nodes) (byTier[n.tier] ||= []).push(n);
  const out = [];
  out.push('# CUTE TENTACLE CLOUD CITY — Build Order');
  out.push(`v${dag.version} · rendered from tentacle-build-order.dag.json · ${new Date().toISOString().slice(0, 10)}`);
  out.push('');
  out.push('> **SOURCE OF TRUTH:** `~/workspace/graph-recalibration/tentacle-build-order.dag.json`.');
  out.push('> This file is the human-readable VIEW — do not hand-edit item content here.');
  out.push('> Runtime edits (status, audit_trail) go in the DAG; content edits go in the DAG too.');
  out.push('> Re-render with `node tools/sync-build-order.mjs --render`. See SCHEDULER-READ.md.');
  out.push('');
  out.push('**Ordering principle (non-negotiable):** "do the thing which allows you to do more things."');
  out.push('Ranked by **leverage**, never by flashiness. Build meta-tooling first. Duh.');
  out.push('');
  out.push('Sizes: **S** = one wave or less · **M** = a few waves / one long session · **L** = a campaign.');
  out.push('');
  for (const tier of TIER_ORDER) {
    const nodes = byTier[tier] || [];
    if (!nodes.length) continue;
    out.push(`## ${TIER_NAMES[tier]}`);
    out.push('');
    if (TIER_BLURB[tier]) { out.push(TIER_BLURB[tier]); out.push(''); }
    for (const n of nodes) {
      out.push(`### ${n.id}. ${n.title}${statusBadge(n)}`);
      out.push(`- **What:** ${n.what}`);
      out.push(`- **Unlocks:** ${n.unlocks}`);
      out.push(`- **Dependencies:** ${n.deps.length ? n.deps.join(', ') : 'none'}.`);
      out.push(`- **Done-definition:** ${n.done_definition}`);
      if (n.audit_trail && n.audit_trail.length) {
        out.push(`- **Audit trail:** ${n.audit_trail.length} entr${n.audit_trail.length === 1 ? 'y' : 'ies'} (latest: ${n.audit_trail[n.audit_trail.length - 1].ts} — ${n.audit_trail[n.audit_trail.length - 1].what_changed})`);
      }
      out.push(`- **Size:** ${n.size}.`);
      out.push('');
    }
  }
  out.push('## Standing rules (apply to every item, every wave)');
  out.push('');
  dag.standing_rules.forEach((r, i) => out.push(`${i + 1}. ${r}`));
  out.push('');
  out.push('*Build the tools that build more tools first. Duh.*');
  out.push('');
  return out.join('\n');
}

const mode = process.argv[2];
if (mode === '--render') {
  writeFileSync(MD_PATH, render());
  console.log(`rendered ${MD_PATH} from DAG v${dag.version} (${dag.nodes.length} nodes)`);
} else if (mode === '--check') {
  const md = readFileSync(MD_PATH, 'utf8');
  const problems = [];
  for (const n of dag.nodes) {
    if (!md.includes(`### ${n.id}. ${n.title}`)) problems.push(`missing node ${n.id} in md`);
    const wantBadge = n.status === 'done' ? ' ✅ DONE' : n.status === 'in_play' ? ' 🔄 IN PLAY' : n.status === 'blocked' ? ' ⛔ BLOCKED' : '';
    if (!md.includes(`### ${n.id}. ${n.title}${wantBadge}`)) problems.push(`status drift on ${n.id}: dag=${n.status}`);
    if (!n.what || !md.includes(n.what.slice(0, 60))) problems.push(`content drift on ${n.id} (what)`);
  }
  if (!md.includes('SOURCE OF TRUTH')) problems.push('md missing SOURCE OF TRUTH header');
  if (problems.length) { console.error('DRIFT:\n- ' + problems.join('\n- ')); process.exit(1); }
  console.log(`check OK: ${dag.nodes.length} nodes, md matches DAG v${dag.version}`);
} else {
  console.error('usage: node sync-build-order.mjs --render | --check');
  process.exit(2);
}
