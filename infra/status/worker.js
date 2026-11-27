/**
 * tentacle-status — B4 status page. ALL routes secret-gated (privacy directive:
 * no public routes, no exceptions — the BUILD-ORDER "public status page" line
 * was superseded 2026-10-05; Zackary views it with his ROUTER_KEY).
 *
 *   GET  /status       HTML status page (gated)
 *   GET  /status.json  latest monitor payload (gated)
 *   POST /ingest       lane-monitor.py pushes payload (gated, JSON body)
 */
let cache = { ts: null, payload: null };

function checkAuth(request, env) {
  if (!env.ROUTER_KEY) return new Response("not configured", { status: 503 });
  const want = "Bearer " + env.ROUTER_KEY;
  const got = request.headers.get("authorization") || "";
  if (got.length !== want.length) return new Response("unauthorized", { status: 401 });
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= got.charCodeAt(i) ^ want.charCodeAt(i);
  return diff === 0 ? null : new Response("unauthorized", { status: 401 });
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function page(p) {
  const lanes = p && p.lanes ? Object.entries(p.lanes) : [];
  const rows = lanes.map(([n, l]) => {
    const dot = l.breakerOpen ? "🔴" : l.healthy ? "🟢" : "⚪";
    return `<tr><td>${dot} ${esc(n)}</td><td>${l.success ?? 0}/${l.fail ?? 0}</td><td>${l.consecFail ?? 0}</td><td>${esc(l.lastError || "—")}</td></tr>`;
  }).join("");
  return `<!doctype html><html><head><meta charset=utf-8><title>tentacle-city status</title>
<style>body{background:#0d0d12;color:#d8d8e0;font-family:monospace;padding:2em;max-width:900px;margin:auto}
h1{color:#ff7ad9}table{width:100%;border-collapse:collapse}td,th{border:1px solid #333;padding:.4em;text-align:left}
.ok{color:#7dff9a}.bad{color:#ff6b6b}</style></head><body>
<h1>🐙 tentacle-city status</h1>
<p>router: ${p && p.router_ok ? '<span class=ok>UP</span>' : '<span class=bad>DOWN</span>'}
 · updated ${esc((p && p.ts) || "never")}</p>
<table><tr><th>lane</th><th>ok/fail</th><th>consecFail</th><th>last error</th></tr>${rows}</table>
<p style="color:#666">secret-gated · refreshed every 5 min by lane-monitor cron</p></body></html>`;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const a = checkAuth(request, env);
    if (a) return a;
    if (request.method === "POST" && url.pathname === "/ingest") {
      try {
        cache = { ts: new Date().toISOString(), payload: await request.json() };
        return Response.json({ ok: true, ts: cache.ts });
      } catch (e) {
        return Response.json({ ok: false, error: "bad json" }, { status: 400 });
      }
    }
    if (url.pathname === "/status.json") return Response.json(cache.payload || { ts: null, payload: null });
    if (url.pathname === "/status" || url.pathname === "/") {
      return new Response(page(cache.payload), { headers: { "Content-Type": "text/html; charset=utf-8" } });
    }
    return new Response("not found", { status: 404 });
  },
};
