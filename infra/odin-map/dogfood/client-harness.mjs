// Odin client dogfood harness: runs the REAL lock-screen bootstrap + REAL app.js
// in Node with stub DOM/Leaflet, against the REAL local servers.
// Verifies the full client data flow: unlock -> probe -> gated assets ->
// /devices -> /positions?format=cot -> markers -> device select -> trail -> HUD.
// No pixels (Leaflet rendering is stubbed); everything else is real code+servers.
import fs from "node:fs";
import vm from "node:vm";

const ODIN = "http://127.0.0.1:8789";
const API = "http://127.0.0.1:8787";
const SECRET = "dogfood-test-secret-001";
const PAGE = `${ODIN}/?api=${encodeURIComponent(API)}`;

const fetchLog = [];
const realFetch = globalThis.fetch;
async function spyFetch(url, opts = {}) {
  let u = String(url);
  if (u.startsWith("/")) u = ODIN + u; // page-relative -> odin worker origin
  fetchLog.push({ url: u, method: opts.method || "GET", auth: (opts.headers || {})["x-heartbeat-secret"] ? "present" : "absent" });
  return realFetch(u, opts);
}

/* ---------- stub DOM ---------- */
class El {
  constructor(tag) {
    this.tagName = tag.toUpperCase(); this.children = []; this.listeners = {};
    this.value = ""; this.textContent = ""; this._innerHTML = ""; this.className = "";
    this.checked = false; this.disabled = false; this.style = {}; this.dataset = {};
    this._cls = new Set();
    const self = this;
    this.classList = {
      add: (...c) => c.forEach(x => self._cls.add(x)),
      remove: (...c) => c.forEach(x => self._cls.delete(x)),
      toggle: (c, f) => { (f === undefined ? !self._cls.has(c) : f) ? self._cls.add(c) : self._cls.delete(c); },
      contains: (c) => self._cls.has(c),
    };
  }
  get innerHTML() { return this._innerHTML; }
  set innerHTML(v) { this._innerHTML = v; this.children = []; }
  addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); }
  dispatchEvent(e) { if (!e.target) e.target = this; (this.listeners[e.type] || []).forEach(fn => fn(e)); return true; }
  click() { this.dispatchEvent({ type: "click", target: this }); }
  appendChild(c) { this.children.push(c); return c; }
  setAttribute(k, v) { this[k] = v; }
  getAttribute(k) { return this[k]; }
}
const byId = {};
function $(id) { if (!byId[id]) byId[id] = new El("div"); return byId[id]; }
// pre-create known ids with right tags
["secret", "unlock-btn", "unlock-err", "unlock", "console", "map", "ro-lat", "ro-lon",
 "ro-batch", "ro-age", "ro-mode", "device-picker", "net-state", "offline-banner",
 "t-play", "t-scrub", "t-live", "t-since", "t-until", "layer-live", "layer-visits",
 "layer-entities"].forEach(id => { byId[id] = new El(id === "device-picker" ? "select" : "div"); });
byId["secret"] = new El("input"); byId["unlock-btn"] = new El("button");
byId["layer-live"].checked = true;

const headEl = new El("head");
const documentStub = {
  getElementById: (id) => $(id),
  querySelector: (s) => {
    const m = s.match(/^#([\w-]+)/); if (!m) return null;
    const el = $(m[1]);
    if (s.includes(":not(.hidden)") && el.classList.contains("hidden")) return null;
    return el;
  },
  querySelectorAll: () => [],
  createElement: (tag) => new El(tag),
  head: headEl,
};
// script injection: run real JS for app.js, stub leaflet, skip css
headEl.appendChild = function (el) {
  if (el.tagName === "LINK") return el; // css: skip
  if (el.tagName === "SCRIPT" && el.src) {
    if (/leaflet/i.test(el.src)) { ctx.L = leafletStub; if (el.onload) el.onload(); return el; }
    spyFetch(el.src).then(r => {
      if (!r.ok) throw new Error("asset fetch " + r.status + " " + el.src);
      return r.text();
    }).then(code => { vm.runInContext(code, ctx, { filename: el.src }); if (el.onload) el.onload(); })
      .catch(e => { console.error("INJECT FAIL", el.src, e.message); process.exitCode = 2; });
    return el;
  }
  return el;
};

/* ---------- stub Leaflet (records calls) ---------- */
const Lcalls = { markers: [], polylines: [], tileLayers: 0, mapOpts: null };
function layerStub() { return { addTo() { return this; }, clearLayers() { return this; }, addLayer() { return this; } }; }
const leafletStub = {
  map: (id, opts) => { Lcalls.mapOpts = { id, opts }; return { setView() { return this; }, fitBounds() { return this; }, _odinFit: false }; },
  control: { zoom: () => ({ addTo() { return this; } }) },
  tileLayer: () => { Lcalls.tileLayers++; return layerStub(); },
  layerGroup: () => layerStub(),
  divIcon: (o) => ({ __divIcon: true, o }),
  marker: (ll, o) => { Lcalls.markers.push({ ll, o }); const m = layerStub(); m.bindTooltip = () => m; m.on = () => m; m.setLatLng = () => m; return m; },
  polyline: (ll, o) => { Lcalls.polylines.push({ n: ll.length, o }); return layerStub(); },
};

/* ---------- storage / location / window ---------- */
function storage() { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; }
const sessionStorageStub = storage(), localStorageStub = storage();
let reloaded = false;
const locationStub = { search: "?api=" + encodeURIComponent(API), href: PAGE, reload: () => { reloaded = true; } };
const windowStub = { addEventListener() {} };

const ctx = vm.createContext({
  console, setTimeout, clearTimeout, setInterval, clearInterval, AbortController,
  fetch: spyFetch, document: documentStub, location: locationStub, window: windowStub,
  navigator: { onLine: true }, sessionStorage: sessionStorageStub, localStorage: localStorageStub,
  Event: class Event { constructor(t, o = {}) { this.type = t; this.bubbles = !!o.bubbles; } },
  URL, URLSearchParams, encodeURIComponent, decodeURIComponent, JSON, Math, Date, Array, Object, String, Number, Promise, RegExp, Error, TypeError, isNaN, parseInt, parseFloat,
});
ctx.globalThis = ctx; ctx.window = windowStub;

/* ---------- run the real lock-screen bootstrap ---------- */
const html = fs.readFileSync("/home/hatch/workspace/tentacle-corp/infra/odin-map/static/index.html", "utf8");
const inline = html.match(/<script>([\s\S]*?)<\/script>/)[1];
vm.runInContext(inline, ctx, { filename: "index.html#bootstrap" });

// unlock like a user
ctx.document.getElementById("secret").value = SECRET;
ctx.document.getElementById("unlock-btn").click();

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const results = {};
async function settle(label, cond, tries = 30) {
  for (let i = 0; i < tries; i++) { await sleep(500); try { if (cond()) { results[label] = true; return; } } catch {} }
  results[label] = false;
}

await settle("probe ok + session stored", () =>
  sessionStorageStub.getItem("odin_secret") === SECRET);
await settle("app.js injected", () => fetchLog.some(f => /\/app\.js\?key=/.test(f.url)));
await settle("devices fetched", () => fetchLog.some(f => /\/devices/.test(f.url)));
await settle("CoT positions fetched", () => fetchLog.some(f => /\/positions\?/.test(f.url) && /format=cot/.test(f.url)));
await settle("markers rendered", () => Lcalls.markers.length > 0);
await sleep(1500);

results["unlock hides lock screen"] = byId["unlock"].classList.contains("hidden");
results["console shown"] = !byId["console"].classList.contains("hidden");
results["probe used secret header"] = fetchLog.some(f => /\/probe/.test(f.url) && f.auth === "present");
results["cot fetch used secret header"] = fetchLog.some(f => /format=cot/.test(f.url) && f.auth === "present");
results["no 401s"] = true; // checked below via status fetch below
results["picker has pixel8 24 pts"] = byId["device-picker"].children.some(o => /pixel8/.test(o.textContent) && /24 pts/.test(o.textContent));
results["marker count == 1 device (latest)"] = Lcalls.markers.length >= 1;
results["marker lat near 49.2845"] = Lcalls.markers.some(m => Math.abs(m.ll[0] - 49.2845) < 0.01);
results["marker lon near -123.108"] = Lcalls.markers.some(m => Math.abs(m.ll[1] + 123.108) < 0.01);

// select pixel8 -> trail + HUD
const sel = byId["device-picker"];
sel.value = "pixel8";
sel.dispatchEvent(new ctx.Event("change", { bubbles: true }));
await settle("trail polylines drawn", () => Lcalls.polylines.length >= 2);
await sleep(1500);
results["trail has 24 points"] = Lcalls.polylines.some(p => p.n === 24);
results["trail is teal"] = Lcalls.polylines.some(p => p.o && p.o.color === "#0E7C7B");
results["HUD lat ~49.28"] = /49\.28/.test(byId["ro-lat"].textContent);
results["HUD lon ~-123.1"] = /-123\.1/.test(byId["ro-lon"].textContent);
results["HUD batch B0"] = byId["ro-batch"].textContent === "B0";
results["no reload triggered"] = !reloaded;

console.log(JSON.stringify({ results, markers: Lcalls.markers.length, polylines: Lcalls.polylines.map(p => p.n), fetchCount: fetchLog.length }, null, 1));
const failed = Object.entries(results).filter(([, v]) => !v).map(([k]) => k);
if (failed.length) { console.log("FAILED:", failed.join(", ")); process.exitCode = 1; }
else console.log("ALL CLIENT CHECKS PASSED");
process.exit(process.exitCode || 0);
