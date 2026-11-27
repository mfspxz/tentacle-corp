// Dogfood driver: headless Chrome via minimal raw-WebSocket CDP client.
// Unlocks the Odin lock screen, waits for the map, screenshots it,
// and asserts the dogfood checks. No external deps.
import net from "node:net";
import crypto from "node:crypto";
import fs from "node:fs";
import { spawn } from "node:child_process";

const DBG = 9222;
const SECRET = "dogfood-test-secret-001";
const PAGE_URL = "http://127.0.0.1:8789/?api=" + encodeURIComponent("http://127.0.0.1:8787");
const OUT = "/home/hatch/workspace/tentacle-corp/infra/odin-map/dogfood/shot.png";
const CHROME = "/opt/meta-chromium/chrome";

/* ---------- raw websocket ---------- */
function wsConnect(rawUrl) {
  return new Promise((resolve, reject) => {
    const u = new URL(rawUrl);
    const sock = net.connect(+u.port || 80, u.hostname, () => {
      const key = crypto.randomBytes(16).toString("base64");
      sock.write(
        `GET ${u.pathname}${u.search} HTTP/1.1\r\nHost: ${u.hostname}:${u.port}\r\n` +
        `Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\n` +
        `Sec-WebSocket-Version: 13\r\n\r\n`
      );
    });
    let buf = Buffer.alloc(0), handshook = false;
    const pending = new Map(); const events = [];
    let nextId = 1;
    function sendFrame(opcode, payload) {
      const p = Buffer.from(payload);
      const mask = crypto.randomBytes(4);
      let head;
      if (p.length < 126) {
        head = Buffer.alloc(2 + 4);
        head[0] = 0x80 | opcode; head[1] = 0x80 | p.length;
        mask.copy(head, 2);
      } else if (p.length < 65536) {
        head = Buffer.alloc(4 + 4);
        head[0] = 0x80 | opcode; head[1] = 0x80 | 126;
        head.writeUInt16BE(p.length, 2);
        mask.copy(head, 4);
      } else {
        head = Buffer.alloc(10 + 4);
        head[0] = 0x80 | opcode; head[1] = 0x80 | 127;
        head.writeBigUInt64BE(BigInt(p.length), 2);
        mask.copy(head, 10);
      }
      const out = Buffer.alloc(head.length + p.length);
      head.copy(out, 0);
      for (let i = 0; i < p.length; i++) out[head.length + i] = p[i] ^ mask[i % 4];
      sock.write(out);
    }
    const api = {
      send(method, params = {}) {
        return new Promise((res, rej) => {
          const id = nextId++;
          pending.set(id, { res, rej });
          sendFrame(0x1, JSON.stringify({ id, method, params }));
        });
      },
      onEvent(fn) { events.push(fn); },
      eval(expr) {
        return api.send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: false })
          .then(r => {
            if (!r) return undefined;
            if (r.exceptionDetails) {
              const ed = r.exceptionDetails;
              const stack = ed.stackTrace && ed.stackTrace.callFrames ?
                ed.stackTrace.callFrames.map(f => (f.functionName || "?") + "@" + f.lineNumber).join(" < ") : "";
              return { __cdpError: (ed.text || "evaluate exception") + " :: " + (ed.exception && ed.exception.description || "") + " :: " + stack };
            }
            const v = r.result && r.result.result;
            return v ? v.value : undefined;
          });
      },
      close() { try { sendFrame(0x8, ""); } catch {} sock.destroy(); },
    };
    function pump() {
      while (true) {
        if (buf.length < 2) return;
        const b0 = buf[0], b1 = buf[1];
        const op = b0 & 0x0f;
        let len = b1 & 0x7f, off = 2;
        if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
        else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
        if (buf.length < off + len) return;
        const payload = buf.slice(off, off + len);
        buf = buf.slice(off + len);
        if (op === 0x9) { sendFrame(0xa, payload); continue; }   // ping -> pong
        if (op === 0x8) { sock.destroy(); return; }             // close
        if (op !== 0x1 && op !== 0x2) continue;
        let msg; try { msg = JSON.parse(payload.toString()); } catch { continue; }
        if (msg.id && pending.has(msg.id)) {
          const { res, rej } = pending.get(msg.id); pending.delete(msg.id);
          if (msg.error) rej(new Error(JSON.stringify(msg.error))); else res(msg.result);
        } else if (msg.method) { for (const fn of events) { try { fn(msg); } catch {} } }
      }
    }
    sock.on("data", (d) => {
      buf = Buffer.concat([buf, d]);
      if (!handshook) {
        const s = buf.toString();
        const i = s.indexOf("\r\n\r\n");
        if (i < 0) return;
        if (!s.startsWith("HTTP/1.1 101")) { reject(new Error("ws handshake failed")); sock.destroy(); return; }
        buf = buf.slice(i + 4); handshook = true; resolve(api);
      }
      pump();
    });
    sock.on("error", reject);
  });
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/* ---------- main ---------- */
const chrome = spawn(CHROME, [
  "--headless", "--disable-gpu", "--no-sandbox",
  `--remote-debugging-port=${DBG}`,
  "--user-data-dir=/tmp/odin-dogfood-profile",
  "--window-size=1280,900", "about:blank",
], { stdio: "ignore" });

const report = { checks: {}, consoleErrors: [], logErrors: [], note: "" };
try {
  let wsUrl = null;
  for (let i = 0; i < 60 && !wsUrl; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${DBG}/json/list`);
      const list = await r.json();
      const page = list.find(t => t.type === "page" && t.webSocketDebuggerUrl);
      if (page) wsUrl = page.webSocketDebuggerUrl;
    } catch {}
    if (!wsUrl) await sleep(500);
  }
  if (!wsUrl) throw new Error("no CDP target");

  const cdp = await wsConnect(wsUrl);
  cdp.onEvent((m) => {
    if (m.method === "Runtime.consoleAPICalled") {
      const a = m.params.args.map(x => x.value ?? x.description).join(" ");
      if (m.params.type === "error") report.consoleErrors.push(a);
    }
    if (m.method === "Log.entryAdded" && m.params.entry.level === "error")
      report.logErrors.push(m.params.entry.text + " @ " + m.params.entry.url);
  });
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Log.enable");

  let loaded = false;
  cdp.onEvent((m) => { if (m.method === "Page.loadEventFired") loaded = true; });
  await cdp.send("Page.navigate", { url: PAGE_URL });
  for (let i = 0; i < 40 && !loaded; i++) await sleep(500);
  report.checks.lockScreenShown = await cdp.eval(`!!document.querySelector('#unlock:not(.hidden)')`);
  report.href = await cdp.eval(`location.href`);
  report.secretEl = await cdp.eval(`String(document.querySelector('#secret'))`);

  // unlock
  const clickRes = await cdp.eval(`document.querySelector('#secret').value = ${JSON.stringify(SECRET)}; document.querySelector('#unlock-btn').click(); 'clicked';`);
  report.unlockClick = clickRes && clickRes.__cdpError ? clickRes.__cdpError : clickRes;
  let state = {};
  for (let i = 0; i < 40; i++) {
    await sleep(1000);
    state = await cdp.eval(`({
      unlocked: (function(){var u=document.querySelector('#unlock');return !u||u.classList.contains('hidden');})(),
      err: (document.querySelector('#unlock-err')||{}).textContent||'',
      mapReady: !!document.querySelector('#map .leaflet-container'),
      picker: (document.querySelector('#device-picker')||{}).innerHTML||''
    })`) || {};
    if (state.__cdpError) { report.evalError = state.__cdpError; break; }
    if (state.unlocked && state.mapReady) break;
  }
  report.checks.unlocked = state.unlocked;
  report.checks.unlockError = state.err || null;
  report.checks.mapContainer = state.mapReady;

  // select pixel8 -> trail
  await cdp.eval(`(function(){var s=document.querySelector('#device-picker');if(!s)return 'no-picker';
    for(var i=0;i<s.options.length;i++){if(s.options[i].value==='pixel8'){s.selectedIndex=i;break;}}
    s.dispatchEvent(new Event('change',{bubbles:true}));return 'ok';})()`);
  await sleep(7000); // tiles + trail

  const dom = await cdp.eval(`({
    center: (function(){try{return JSON.stringify({lat:+document.querySelector('#ro-lat').textContent,lon:+document.querySelector('#ro-lon').textContent});}catch(e){return 'n/a';}})(),
    batch: (document.querySelector('#ro-batch')||{}).textContent||'',
    pickerText: (document.querySelector('#device-picker')||{}).textContent||'',
    tileImgs: document.querySelectorAll('#map img.leaflet-tile').length,
    tileImgsLoaded: Array.from(document.querySelectorAll('#map img.leaflet-tile')).filter(i=>i.complete&&i.naturalWidth>0).length,
    paths: document.querySelectorAll('#map svg path, #map path.leaflet-interactive').length,
    markers: document.querySelectorAll('#map .leaflet-marker-icon').length,
    pulsing: document.querySelectorAll('#map .pulse, #map .pulsing, #map .odin-dot').length,
    netState: (document.querySelector('#net-state')||{}).textContent||''
  })`);
  report.dom = dom;
  report.checks.tilesLoaded = dom.tileImgsLoaded > 0;
  report.checks.trailPaths = dom.paths > 0;
  report.checks.markers = dom.markers > 0;
  report.checks.hud = /49\.\d+/.test(dom.center) && /-123\.\d+/.test(dom.center);
  report.checks.pickerHasPixel8 = /pixel8/.test(dom.pickerText);

  const shot = await cdp.send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(OUT, Buffer.from(shot.data, "base64"));
  report.screenshot = OUT;
  cdp.close();
} catch (e) {
  report.fatal = String(e && e.message || e);
}
chrome.kill();
console.log(JSON.stringify(report, null, 2));
