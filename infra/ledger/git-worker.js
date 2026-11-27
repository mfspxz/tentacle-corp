/**
 * cutecity-git — private git hosting for cutecity.cc/git/*
 *
 * Privacy: secret-gated, fail-closed. Zackary + Lucidota only.
 * Auth: GIT_KEY via HTTP Basic (password), `x-git-key` header, or `?key=`.
 * Serves a dumb-HTTP git repo from KV (read-only: clone/pull, no push).
 *
 *   GET /git/                          -> index page
 *   GET /git/lucidota.git/info/refs    -> dumb refs
 *   GET /git/lucidota.git/objects/...  -> objects / pack
 *   GET /git/lucidota.tar.gz           -> full tree tarball
 *   GET /git/lucidota-pack.xml         -> repomix pack
 *
 * KV binding: GIT_KV, keys prefixed git/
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
  const secret = env.GIT_KEY;
  if (!secret) return false;
  const url = new URL(req.url);
  let given = req.headers.get("x-git-key") || url.searchParams.get("key") || "";
  const auth = req.headers.get("authorization") || "";
  if (auth.startsWith("Basic ")) {
    try {
      const decoded = atob(auth.slice(6));
      const i = decoded.indexOf(":");
      if (i >= 0) given = decoded.slice(i + 1);
    } catch (_) { /* ignore */ }
  }
  return given.length > 0 && timingSafeEqual(given, secret);
}

function contentType(path) {
  if (path.endsWith(".pack")) return "application/x-git-packed-objects";
  if (path.endsWith(".idx")) return "application/x-git-packed-objects-toc";
  if (path.endsWith(".tar.gz")) return "application/gzip";
  if (path.endsWith(".xml")) return "application/xml";
  return "application/octet-stream";
}

const INDEX = `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>git — private</title>
<style>body{background:#0b0b0f;color:#d8d8e0;font:14px/1.6 system-ui,sans-serif;max-width:800px;margin:0 auto;padding:16px}
h1{color:#ff7ad9;font-size:18px}a{color:#7ad9ff}code{background:#1a1a22;padding:2px 6px;border-radius:4px}
li{margin:8px 0}</style></head><body>
<h1>git — private</h1>
<ul>
<li><b>lucidota.git</b> — all work, architecture docs, repomix packs<br>
<code>git clone https://key:&lt;GIT_KEY&gt;@cutecity.cc/git/lucidota.git</code></li>
<li><a href="/git/lucidota.tar.gz">lucidota.tar.gz</a> — full tree, one download</li>
<li><a href="/git/lucidota-pack.xml">lucidota-pack.xml</a> — repomix single-file dump</li>
</ul>
<p>Read-only (dumb HTTP). Push is not supported.</p>
</body></html>`;

export default {
  async fetch(req, env) {
    if (!authed(req, env)) {
      return new Response("forbidden", { status: 403, headers: { "content-type": "text/plain" } });
    }
    const url = new URL(req.url);
    let path = url.pathname.replace(/^\/git/, "") || "/";
    if (path === "/") {
      return new Response(INDEX, { headers: { "content-type": "text/html; charset=utf-8" } });
    }
    // Map URL path to KV key. Strip any ?key= before lookup (already consumed).
    const key = "git" + path;
    if (key.includes("..")) return new Response("bad request", { status: 400 });
    try {
      const obj = await env.GIT_KV.get(key, "arrayBuffer");
      if (obj === null) return new Response("not found", { status: 404 });
      return new Response(obj, {
        headers: {
          "content-type": contentType(path),
          "cache-control": path.includes("/objects/") ? "public, max-age=31536000, immutable" : "private, max-age=60",
        },
      });
    } catch (err) {
      return new Response("error", { status: 500 });
    }
  },
};
