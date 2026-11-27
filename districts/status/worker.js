// tentacle-status — PRIVATE status surface. B4.
// Secret-gated on EVERY route (fail-closed). Interim ?key= gate per privacy directive.
// v1: declared inventory + self-health. v2: live lane probes (needs lane secrets — B1).
const INVENTORY = [
  { name: "tentacle-ai-router", kind: "worker", role: "AI failover router", url: "https://ai-router.cutecity.workers.dev" },
  { name: "ctcc-router", kind: "worker", role: "heartbeat ingest + CoT", url: "https://ctcc-router.cutecity.workers.dev" },
  { name: "odin-map", kind: "worker", role: "private C2 console", url: "(staged, not deployed)" },
  { name: "tos-watcher", kind: "job", role: "ToS/pricing smoke detector", url: "weekly, standalone watch.mjs" },
  { name: "dogfood-harness", kind: "job", role: "router canary traffic", url: "30-min canary (starts after ROUTER_KEY)" },
];

function unauthorized() {
  return new Response("401 unauthorized", { status: 401, headers: { "content-type": "text/plain" } });
}

function gate(request, env) {
  const url = new URL(request.url);
  const key = url.searchParams.get("key");
  const auth = request.headers.get("authorization") || "";
  const want = env.STATUS_KEY;
  if (!want) return false; // no key configured = deny everything (fail-closed)
  if (key && key === want) return true;
  if (auth === "Bearer " + want) return true;
  return false;
}

const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>[DRAFT] Cute Tentacle Cloud City — status</title>
<style>
:root{--asphalt:#141416;--ink:#d8d8d8;--neon:#ff7ad9;--dim:#6b6b6e}
*{box-sizing:border-box}body{background:var(--asphalt);color:var(--ink);
font-family:ui-monospace,SFMono-Regular,Menlo,monospace;margin:0;padding:2rem}
h1{color:var(--neon);font-size:1.2rem;letter-spacing:.1em}
table{border-collapse:collapse;width:100%;max-width:60rem}
td,th{border:1px solid #2a2a2e;padding:.4rem .7rem;text-align:left;font-size:.85rem}
th{color:var(--dim);text-transform:uppercase;font-size:.7rem;letter-spacing:.1em}
.badge{color:var(--neon)}.draft{background:#2a141f;color:#ff9ad9;padding:.6rem 1rem;
border:1px dashed var(--neon);margin-bottom:1.5rem;font-size:.8rem}
footer{color:var(--dim);font-size:.7rem;margin-top:2rem}
</style></head><body>
<div class="draft">DRAFT — all copy on this page is structural placeholder.
Public rendering requires Zackary's voice pass (D3). Private until then.</div>
<h1>// CUTE TENTACLE CLOUD CITY — STATUS <span class="badge">[DRAFT]</span></h1>
<p>[DRAFT] One-line city health summary goes here after the voice pass.
For now: machine-readable truth lives at <code>/api/status</code>.</p>
<table><tr><th>component</th><th>kind</th><th>role</th><th>endpoint</th></tr>
__ROWS__
</table>
<footer>[DRAFT] footer line · private build · secret-gated · fail-closed</footer>
</body></html>`;

export default {
  async fetch(request, env) {
    if (!gate(request, env)) return unauthorized();
    const url = new URL(request.url);
    if (url.pathname === "/api/status") {
      return Response.json({
        ok: true,
        ts: new Date().toISOString(),
        worker: "tentacle-status",
        version: "v1-declared-inventory",
        inventory: INVENTORY,
      }, { headers: { "cache-control": "no-store" } });
    }
    if (url.pathname === "/" || url.pathname === "/index.html") {
      const rows = INVENTORY.map(i =>
        `<tr><td>${i.name}</td><td>${i.kind}</td><td>${i.role}</td><td>${i.url}</td></tr>`).join("");
      return new Response(PAGE.replace("__ROWS__", rows), {
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
      });
    }
    return new Response("404", { status: 404 });
  },
};
