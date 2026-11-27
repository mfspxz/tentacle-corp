#!/usr/bin/env node
/**
 * scaffold-lane.mjs — scaffold a new KEYED lane for ai-router.js.
 *
 * Usage:
 *   node scaffold-lane.mjs --name=acme --base=https://api.acme.ai/v1 \
 *       --env=ACME_KEY --model=acme-turbo-1 --rpm=20 [--priority=8]
 *       [--apply=/path/to/ai-router.js]
 *
 * Default (no --apply): prints the lane block + a ready-to-paste test
 * snippet (scenario + runner check) to stdout. Nothing is modified.
 *
 * --apply=<path>: inserts the lane block into ai-router.js just before the
 * KEYLESS TIER marker, after making a .bak. Test snippets are still printed
 * for manual pasting (they need ENV_ALL + runner edits the tool can't infer).
 *
 * Validates: name (lowercase slug), env var (*_KEY), base (https URL), rpm.
 * If --priority is omitted, it is set to (max keyed priority in the file) + 1.
 */
import { readFile, writeFile, copyFile } from "node:fs/promises";
import path from "node:path";

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = a.match(/^--([^=]+)=(.*)$/);
    return m ? [m[1], m[2]] : [a.replace(/^--/, ""), true];
  })
);

function die(msg) {
  console.error("scaffold-lane: " + msg);
  console.error(
    "usage: node scaffold-lane.mjs --name=acme --base=https://api.acme.ai/v1 " +
      "--env=ACME_KEY --model=acme-turbo-1 --rpm=20 [--priority=8] [--apply=ai-router.js]"
  );
  process.exit(2);
}

const { name, base, env: envVar, model, rpm = "15", priority, apply } = args;
if (!name || !base || !envVar || !model) die("missing required args");
if (!/^[a-z][a-z0-9-]{1,20}$/.test(name)) die(`bad --name "${name}" (lowercase slug, ≤21 chars)`);
if (!/^[A-Z][A-Z0-9_]*_KEY$/.test(envVar)) die(`bad --env "${envVar}" (must look like ACME_KEY)`);
if (!/^https:\/\/[a-z0-9.-]+(\/.*)?$/i.test(base)) die(`bad --base "${base}" (https URL required)`);
if (!/^\d+$/.test(String(rpm)) || +rpm < 1) die(`bad --rpm "${rpm}" (positive integer)`);
const modelVar = envVar.replace(/_KEY$/, "_MODEL");
const host = base.replace(/^https:\/\//, "").split("/")[0];
const camel = name.replace(/-([a-z])/g, (_, c) => c.toUpperCase());

function laneBlock(prio) {
  return [
    `    {`,
    `      name: "${name}",`,
    `      priority: ${prio},`,
    `      tier: "keyed",`,
    `      optional: true, // skipped cleanly when ${envVar} missing — router works without it`,
    `      key: env.${envVar},`,
    `      model: env.${modelVar} || "${model}",`,
    `      rpmLimit: ${rpm}, // no published RPM — stay polite, adjust after live testing`,
    `      supportsStream: true,`,
    `      // TODO: trust note — vendor jurisdiction / training policy. Bulk OK,`,
    `      // keep the most-sensitive PII on verified friend lanes until confirmed.`,
    `      buildRequest: (body, model, key) =>`,
    `        openaiCompatRequest("${base}", body, model, key),`,
    `    },`,
  ].join("\n");
}

function testSnippet(prio) {
  return [
    `  /** (<N>) ${name} serves when it's the only configured keyed lane. */`,
    `  async ${camel}Serves() {`,
    `    const calls = [];`,
    `    globalThis.fetch = mockFetchFactory(`,
    `      [["${host}", { status: 200, json: openaiOk("${name} says hi") }]],`,
    `      calls`,
    `    );`,
    `    const worker = await loadWorker();`,
    `    const env = { ROUTER_KEY: "k-router", ${envVar}: "k-${name}" };`,
    `    const res = await postChat(worker, env);`,
    `    const body = await res.json();`,
    `    const hres = await authedGet(worker, env, "/health");`,
    `    const hbody = await hres.json();`,
    `    return {`,
    `      status: res.status,`,
    `      xLane: res.headers.get("x-lane"),`,
    `      content: body?.choices?.[0]?.message?.content ?? null,`,
    `      numCalls: calls.length,`,
    `      hosts: calls.map(hostOf),`,
    `      healthConfigured: hbody?.lanes?.["${name}"]?.configured ?? null,`,
    `    };`,
    `  },`,
    ``,
    `  // --- runner check (paste into the tests array) ---`,
    `  {`,
    `    name: "${camel}Serves",`,
    `    note: "${name} serves when it's the only configured keyed lane",`,
    `    check(r) {`,
    `      assert.equal(r.status, 200, \`expected 200, got \${r.status}\`);`,
    `      assert.equal(r.xLane, "${name}", \`expected x-lane=${name}, got \${r.xLane}\`);`,
    `      assert.equal(r.content, "${name} says hi");`,
    `      assert.equal(r.numCalls, 1, \`expected exactly 1 attempt, got \${r.numCalls}\`);`,
    `      assert.equal(r.healthConfigured, true, "${name} should report configured=true");`,
    `    },`,
    `  },`,
  ].join("\n");
}

function checklist(prio) {
  return [
    ``,
    `# --- manual follow-ups (the tool can't infer these) ---`,
    `1. Add  ${envVar}: "k-${name}",   to ENV_ALL in test-router.mjs`,
    `2. Paste the scenario above into the scenarios map in test-router.mjs`,
    `3. Paste the runner check into the tests array (renumber (N))`,
    `4. Update the lane-priority header comment in ai-router.js`,
    `5. Update workers/README.md lane table (priority ${prio}, keyed tier)`,
    `6. If keyless lanes were renumbered, update their priority fields too`,
    `7. Run: node test-router.mjs`,
  ].join("\n");
}

let src = null;
if (apply) src = await readFile(apply, "utf8");

let prio = priority ? +priority : null;
if (!prio && src) {
  const keyed = [...src.matchAll(/priority:\s*(\d+),\s*\n\s*tier:\s*"keyed"/g)].map((m) => +m[1]);
  prio = Math.max(...keyed) + 1;
}
if (!prio) prio = 8; // sensible default when we can't read the file

const block = laneBlock(prio);

if (apply) {
  const marker = "KEYLESS TIER — FRAGMENTS-ONLY";
  const mi = src.indexOf(marker);
  if (mi === -1) die(`marker "${marker}" not found in ${apply}`);
  const blockStart = src.lastIndexOf("\n    /*", mi);
  if (blockStart === -1) die("could not find start of KEYLESS comment block");
  await copyFile(apply, apply + ".bak");
  const out = src.slice(0, blockStart + 1) + block + "\n" + src.slice(blockStart + 1);
  await writeFile(apply, out);
  console.log(`# inserted "${name}" lane (priority ${prio}) into ${path.basename(apply)}`);
  console.log(`# backup: ${apply}.bak`);
} else {
  console.log(`# --- lane block for ai-router.js (priority ${prio}) ---`);
  console.log(block);
}

console.log(`\n# --- test snippet for test-router.mjs ---`);
console.log(testSnippet(prio));
console.log(checklist(prio));
