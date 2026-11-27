#!/usr/bin/env node
/**
 * new-service.mjs — scaffold a new Cloudflare Worker microservice.
 *
 * Usage: node new-service.mjs --name=pdf-forge [--out=~/workspace/tentacle-corp/services]
 *
 * Creates <out>/<name>/ with:
 *   worker.js     — skeleton following ai-router.js conventions (bearer auth,
 *                   JSON helpers, /health, fail-closed on missing secret)
 *   wrangler.toml — deploy config
 *   test.mjs      — runnable smoke test (auth + health + one route)
 *   README.md     — deploy / usage / testing docs
 *
 * Self-check: runs node --check on worker.js and executes test.mjs.
 */
import { mkdir, writeFile, copyFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import path from "node:path";
import os from "node:os";

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = a.match(/^--([^=]+)=(.*)$/);
    return m ? [m[1], m[2]] : [a.replace(/^--/, ""), true];
  })
);
const name = args.name;
if (!name || !/^[a-z][a-z0-9-]{1,24}$/.test(name)) {
  console.error("usage: node new-service.mjs --name=pdf-forge [--out=dir]");
  process.exit(2);
}
const out = path.join((args.out || ".").replace(/^~/, os.homedir()), name);
const title = name.replace(/(^|-)([a-z])/g, (_, d, c) => (d ? " " : "") + c.toUpperCase());
const upper = name.toUpperCase().replace(/-/g, "_");

const workerJs = [
  `/**`,
  ` * ${name}.js — ${title} microservice (Cloudflare Worker).`,
  ` *`,
  ` * Conventions inherited from ai-router.js:`,
  ` * - every route requires Authorization: Bearer <SERVICE_KEY>`,
  ` * - missing SERVICE_KEY secret → 503 fail-closed (loud, never open)`,
  ` * - GET /health → status JSON (used by monitors + failover drills)`,
  ` * - keys in wrangler secrets only — never in code, never in git.`,
  ` */`,
  ``,
  `const jsonHeaders = () => ({ "Content-Type": "application/json" });`,
  `const json = (obj, status = 200, extra = {}) =>`,
  `  new Response(JSON.stringify(obj), { status, headers: { ...jsonHeaders(), ...extra } });`,
  `const err = (status, message) => json({ error: { message, type: "${name}_error" } }, status);`,
  ``,
  `/** Bearer auth, constant-time compare. Missing secret = 503 fail-closed. */`,
  `function checkAuth(request, env) {`,
  `  if (!env.SERVICE_KEY) return err(503, "service key not configured — set SERVICE_KEY secret");`,
  `  const want = "Bearer " + env.SERVICE_KEY;`,
  `  const got = request.headers.get("authorization") || "";`,
  `  if (got.length !== want.length) return err(401, "unauthorized");`,
  `  let diff = 0;`,
  `  for (let i = 0; i < want.length; i++) diff |= got.charCodeAt(i) ^ want.charCodeAt(i);`,
  `  return diff === 0 ? null : err(401, "unauthorized");`,
  `}`,
  ``,
  `function handleHealth() {`,
  `  return json({ ok: true, service: "${name}", ts: new Date().toISOString() });`,
  `}`,
  ``,
  `async function handleRun(request) {`,
  `  let body;`,
  `  try { body = await request.json(); } catch (_) { return err(400, "invalid JSON body"); }`,
  `  // TODO: implement the service logic here. Keep CPU light (10ms free budget).`,
  `  return json({ ok: true, service: "${name}", echo: body ?? null });`,
  `}`,
  ``,
  `export default {`,
  `  async fetch(request, env) {`,
  `    const url = new URL(request.url);`,
  `    const gate = () => checkAuth(request, env);`,
  `    if (request.method === "GET" && url.pathname === "/health") return gate() || handleHealth();`,
  `    if (request.method === "POST" && url.pathname === "/v1/run") return gate() || handleRun(request);`,
  `    if (request.method === "GET" && url.pathname === "/") {`,
  `      const a = gate();`,
  `      if (a) return a;`,
  `      return json({ name: "${name}", routes: ["POST /v1/run", "GET /health"] });`,
  `    }`,
  `    return err(404, "not found");`,
  `  },`,
  `};`,
  ``,
].join("\n");

const wranglerToml = [
  `name = "${name}"`,
  `main = "worker.js"`,
  `compatibility_date = "2026-10-01"`,
  ``,
  `# Secrets (never in [vars], never in git):`,
  `#   wrangler secret put SERVICE_KEY`,
  ``,
].join("\n");

const testMjs = [
  `#!/usr/bin/env node`,
  `/** Smoke test for ${name}.js — run: node test.mjs */`,
  `import { readFile, writeFile } from "node:fs/promises";`,
  `import { pathToFileURL, fileURLToPath } from "node:url";`,
  `import path from "node:path";`,
  `import assert from "node:assert/strict";`,
  ``,
  `const HERE = path.dirname(fileURLToPath(import.meta.url));`,
  `const COPY = "/tmp/${name}-under-test.mjs";`,
  `await writeFile(COPY, await readFile(path.join(HERE, "worker.js"), "utf8"));`,
  `const worker = (await import(pathToFileURL(COPY).href)).default;`,
  `const ENV = { SERVICE_KEY: "k-test" };`,
  `const authed = (p, init = {}) => {`,
  `  const headers = { ...(init.headers || {}), Authorization: "Bearer k-test" };`,
  `  return worker.fetch(new Request("http://localhost" + p, { ...init, headers }), ENV);`,
  `};`,
  ``,
  `let pass = 0;`,
  `const t = async (label, fn) => { try { await fn(); pass++; console.log("PASS  " + label); } catch (e) { console.log("FAIL  " + label + " — " + e.message); process.exitCode = 1; } };`,
  ``,
  `await t("no SERVICE_KEY → 503 fail-closed", async () => {`,
  `  const r = await worker.fetch(new Request("http://localhost/health"), {});`,
  `  assert.equal(r.status, 503);`,
  `});`,
  `await t("wrong token → 401", async () => {`,
  `  const r = await worker.fetch(new Request("http://localhost/health", { headers: { Authorization: "Bearer nope" } }), ENV);`,
  `  assert.equal(r.status, 401);`,
  `});`,
  `await t("GET /health → 200", async () => {`,
  `  const r = await authed("/health");`,
  `  assert.equal(r.status, 200);`,
  `  const b = await r.json();`,
  `  assert.equal(b.service, "${name}");`,
  `});`,
  `await t("POST /v1/run → 200 echo", async () => {`,
  `  const r = await authed("/v1/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ hello: 1 }) });`,
  `  assert.equal(r.status, 200);`,
  `  const b = await r.json();`,
  `  assert.deepEqual(b.echo, { hello: 1 });`,
  `});`,
  `console.log(pass + "/4 smoke tests passed");`,
  ``,
].join("\n");

const readme = [
  `# ${title} (\`${name}\`)`,
  ``,
  `Cloudflare Worker microservice, scaffolded by \`new-service.mjs\`.`,
  ``,
  `## Routes`,
  ``,
  `| Method | Path | Auth | Purpose |`,
  `|---|---|---|---|`,
  `| GET | \`/health\` | bearer | status JSON |`,
  `| POST | \`/v1/run\` | bearer | main entrypoint (echo stub — implement me) |`,
  `| GET | \`/\` | bearer | service blurb |`,
  ``,
  `Every route requires \`Authorization: Bearer <SERVICE_KEY>\`.`,
  `Missing secret → 503 fail-closed. Wrong token → 401.`,
  ``,
  `## Deploy`,
  ``,
  "```bash",
  `wrangler secret put SERVICE_KEY   # REQUIRED`,
  `wrangler deploy`,
  "```",
  ``,
  `## Test`,
  ``,
  "```bash",
  `node test.mjs   # 4 smoke tests, no network`,
  "```",
  ``,
  `## Conventions`,
  ``,
  `Same as \`ai-router.js\`: JSON helpers, constant-time auth compare,`,
  `fail-closed secrets, \`/health\` telemetry, 10ms CPU budget discipline.`,
  ``,
].join("\n");

await mkdir(out, { recursive: true });
await writeFile(path.join(out, "worker.js"), workerJs);
await writeFile(path.join(out, "wrangler.toml"), wranglerToml);
await writeFile(path.join(out, "test.mjs"), testMjs);
await writeFile(path.join(out, "README.md"), readme);

// Self-check: syntax + smoke tests.
execFileSync(process.execPath, ["--check", path.join(out, "worker.js")], { stdio: "inherit" });
console.log("node --check worker.js: OK");
const testOut = execFileSync(process.execPath, [path.join(out, "test.mjs")], { encoding: "utf8" });
console.log(testOut.trim());
console.log(`\nscaffolded ${out}/ (worker.js, wrangler.toml, test.mjs, README.md)`);
console.log("next: implement handleRun(), wrangler secret put SERVICE_KEY, wrangler deploy");
