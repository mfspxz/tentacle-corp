/**
 * cutecity-ledger — private ledger viewer for cutecity.cc/ledger/*
 *
 * Privacy: EVERYTHING here is secret-gated, fail-closed. Access: Zackary + Lucidota only.
 * Auth: LEDGER_KEY worker secret, via `x-ledger-key` header or `?key=` param.
 * Timing-safe compare. No key / wrong key -> 403, no information leaked.
 *
 * Routes (mounted at cutecity.cc/ledger/*, more specific than the site's /*):
 *   GET  /ledger/            -> HTML viewer (recent entries, search)
 *   GET  /ledger/api/entries?limit=N&before_seq=S&q=text -> JSON
 *   GET  /ledger/api/tail?since_seq=S -> JSON (for live polling)
 *
 * D1 binding: LEDGER_DB -> cute-city-production, table `ledger`
 *   (seq INTEGER PK, ts, actor, device, chat, type, summary, detail, verdict, refs)
 */

const enc = new TextEncoder();

function timingSafeEqual(a, b) {
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let d = 0;
  for (let i = 0; i < ab.length; i++) d |= ab[i] ^ bb[i];
  return d === 0;
}

function authed(req, env) {
  const secret = env.LEDGER_KEY;
  if (!secret) return false; // fail closed: no secret configured = deny all
  const url = new URL(req.url);
  const given = req.headers.get("x-ledger-key") || url.searchParams.get("key") || "";
  return given.length > 0 && timingSafeEqual(given, secret);
}

function deny() {
  return new Response("forbidden", { status: 403, headers: { "content-type": "text/plain" } });
}

function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function queryEntries(env, { limit = 50, before_seq = null, q = null, since_seq = null } = {}) {
  limit = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 500);
  let sql = "SELECT seq, ts, actor, device, chat, type, summary, detail, verdict, refs FROM ledger";
  const conds = [];
  const params = [];
  if (before_seq != null) { conds.push("seq < ?"); params.push(parseInt(before_seq, 10)); }
  if (since_seq != null) { conds.push("seq > ?"); params.push(parseInt(since_seq, 10)); }
  if (q) { conds.push("(summary LIKE ? OR detail LIKE ? OR actor LIKE ?)"); params.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  if (conds.length) sql += " WHERE " + conds.join(" AND ");
  sql += since_seq != null ? " ORDER BY seq ASC" : " ORDER BY seq DESC";
  sql += " LIMIT ?";
  params.push(limit);
  const res = await env.LEDGER_DB.prepare(sql).bind(...params).all();
  return res.results || [];
}

function htmlPage(entries, q) {
  const rows = entries.map(e => `
    <div class="e">
      <div class="h"><span class="seq">#${e.seq}</span>
        <span class="ts">${esc(e.ts)}</span>
        <span class="actor">${esc(e.actor)}</span>
        <span class="type">${esc(e.type)}</span>
        ${e.verdict ? `<span class="verdict">${esc(e.verdict)}</span>` : ""}
      </div>
      <div class="s">${esc(e.summary)}</div>
      ${e.detail ? `<details><summary>detail</summary><pre>${esc(e.detail)}</pre></details>` : ""}
      <div class="m">${esc(e.device || "")} ${esc(e.chat || "")}</div>
    </div>`).join("\n");
  return `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>ledger</title>
<style>body{background:#0b0b0f;color:#d8d8e0;font:14px/1.5 system-ui,sans-serif;max-width:900px;margin:0 auto;padding:16px}
.e{border:1px solid #2a2a35;border-radius:8px;padding:10px 12px;margin:10px 0;background:#121218}
.h{display:flex;gap:10px;flex-wrap:wrap;color:#8a8a99;font-size:12px}
.seq{color:#ff7ad9;font-weight:700}.actor{color:#7ad9ff}.type{color:#d9c77a}
.verdict{color:#9dff7a}.s{margin:6px 0;white-space:pre-wrap}.m{color:#555;font-size:11px}
pre{white-space:pre-wrap;color:#b0b0c0}details{margin-top:6px;color:#8a8a99}
form{display:flex;gap:8px;margin-bottom:12px}input{flex:1;background:#121218;border:1px solid #2a2a35;color:#d8d8e0;border-radius:6px;padding:8px}
button{background:#ff7ad9;border:0;border-radius:6px;padding:8px 14px;font-weight:700;cursor:pointer}
h1{font-size:18px;color:#ff7ad9}</style></head><body>
<h1>ledger — private</h1>
<form method="get"><input name="q" placeholder="search summary / detail / actor" value="${esc(q || "")}"><button>search</button></form>
${rows || "<p>no entries</p>"}
</body></html>`;
}

export default {
  async fetch(req, env) {
    if (!authed(req, env)) return deny();
    const url = new URL(req.url);
    // Strip the /ledger mount prefix; worker may also serve at root in dev.
    let path = url.pathname.replace(/^\/ledger/, "") || "/";
    try {
      if (path === "/" || path === "") {
        const q = url.searchParams.get("q") || null;
        const entries = await queryEntries(env, { limit: 50, q });
        return new Response(htmlPage(entries, q), { headers: { "content-type": "text/html; charset=utf-8" } });
      }
      if (path === "/api/entries") {
        const entries = await queryEntries(env, {
          limit: url.searchParams.get("limit"),
          before_seq: url.searchParams.get("before_seq"),
          q: url.searchParams.get("q"),
        });
        return Response.json({ entries });
      }
      if (path === "/api/tail") {
        const entries = await queryEntries(env, {
          limit: url.searchParams.get("limit") || 100,
          since_seq: url.searchParams.get("since_seq") || 0,
        });
        return Response.json({ entries });
      }
      return new Response("not found", { status: 404 });
    } catch (err) {
      return new Response("error", { status: 500 });
    }
  },
};
