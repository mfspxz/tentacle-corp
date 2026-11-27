# ODIN BENCHMARK + RED TEAM — 2026-10-05

Coordinator synthesis of 4 research lanes (Strava/outdoor, geocaching, ATAK-CIV, FOSS engines).
Trinary verdicts throughout. No mercy, no fluff.

**What ODIN is today** (read from the built spec, 2026-10-05): static PWA (index.html lock screen + console, app.js, sw.js, manifest) served by a Cloudflare worker. Unlock = heartbeat secret → sessionStorage; zero DOM leakage pre-unlock. Leaflet 1.9.4 (unpkg CDN) + CARTO dark_matter tiles. Live layer polls `GET /positions?latest=1` every 15s; teal trail (last 2h); since/until replay scrubber; honest "awaiting feed" placeholders for lifelog/entities; city-status probes. Offline = service worker caches shell + tiles-as-browsed, positions in localStorage, `OFFLINE — LAST KNOWN` banner. Backend: heartbeat worker, `/positions` `/devices` `/ingest` `/root` `/handshake` all fail-closed on `x-heartbeat-secret`. Brand: Neon Cross Riff.

---

## 1. BRUTAL SCORECARD

Scored 1–5. ODIN first, then the field. Evidence cited; losses stated plainly.

| Dimension | ODIN | Strava et al | c:geo / geocaching | ATAK-CIV | Organic Maps |
|---|---|---|---|---|---|
| **Lightweight** | **5** — ~50 KB app shell, no native binary, no bundled libs | 1 — 70–110 MB APKs, 41–85 bundled libs (PROVEN, AppBrain crawls) | 3 — c:geo is lean-ish but Android-only native | 1 — military COP client, tablet-grade bloat | 2 — ~121 MB (PROVEN) |
| **Speed (fix/render)** | **2** — no on-device GPS yet (depends on heartbeat APK, main chat's build); Leaflet raster render | 3 — mature GPS stacks, heavy render | 3 — solid | 4 — optimized for tactical use | **5** — C++ vector core, instant |
| **Offline** | **2** — tiles cached *as browsed*; go somewhere new with no signal and the map is blank. Honest but weak. | 2 — paywalled offline (Gaia excepted) | **5** — full SQLite POI DB + Mapsforge vector maps, free | **5** — .atak data packages, the gold standard | **5** — region packs, no expiry |
| **Privacy** | **5** — private by directive, secret-gated, no accounts, no telemetry, no third parties. The entire pitch. | 1 — every app default-public or opt-out scandal (PROVEN: Strava heatmap bases 2018, Gaia forced-public 2024, AllTrails selling precise location) | 3 — c:geo itself is clean; the game leaks via geocaching.com | 2 — TAK Server PKI is heavy; US-IP geoblock on tak.gov (PROVEN) | **5** — Exodus clean, zero trackers (PROVEN) |
| **C2 features** | **2** — live dot + trail + replay. That's it. | 1 — not C2 tools | 1 — not C2 tools | **5** — blue-force tracking, range rings, geofences, markers, data packages, plugins | 1 — nav app, not C2 |
| **Fun (daily-open reason)** | **1** — a dot. Nobody opens a dot daily. | **5** — segments/KOMs, kudos, challenges, D/T bingo (a decade of dopamine engineering) | **4** — FTF races, souvenirs, trackable missions | 2 — mission tool, not fun | 2 — utility |

**Where we're beat, plainly:**
1. **Offline is our weakest real dimension.** "Cache as you browse" loses to region packs, SQLite POI DBs, and .atak packages on every axis that matters in the field.
2. **Fun is our weakest human dimension.** Strava/c:geo have ten years of compulsion loops; ODIN currently gives no reason to open it except surveillance of yourself.
3. **C2 depth is 5% of ATAK.** Live dot + replay vs blue-force tracking, range rings, geofence triggers, markers, data packages, plugins. Expected (week 1 vs DoD program), but the gap is the roadmap.

**Where we win outright:** lightweight (50 KB vs 70–191 MB) and privacy (the field is a privacy catastrophe; we're clean by construction).

---

## 2. JACK LIST — FOSS worth stealing, license-checked

| # | Take | Source | License | What exactly | Why |
|---|---|---|---|---|---|
| 1 | **CoT event schema** | ATAK ecosystem (MITRE docs, OpenTAKTracker) | Spec is a US-gov standard — implement freely; do NOT copy ATAK-CIV app code (GPLv3) | `<event uid type how time/start/stale>` + `<point lat lon hae ce le>` + `<detail>` as the canonical heartbeat/position packet | One packet language for heartbeat, lifelog, entity graph, and any future ATAK interop. `stale` gives last-known-good semantics free; `how=m-g` records provenance. |
| 2 | **Mapsforge renderer** | mapsforge.org | **LGPLv3 with §4(d)/§4(e) waived** (verbatim, project README) — embeddable in a closed app, no relink facility required (PROVEN) | Offline vector tile renderer + XML render themes + POI search lib; mint your own .map files with the open writer | The legal-clean path to a true offline ODIN. A C2-dark map becomes a theme file, not a code change. |
| 3 | **c:geo offline pattern** | c:geo (Apache 2.0 — verify at use time) | Technique-level steal; GPX is an open format | One-file SQLite POI database + GPX interchange with an `odin:` extension namespace (mirroring Groundspeak's `groundspeak:`) | Never build a proprietary export format. His homerolled GIS already speaks GPX. |
| 4 | **Organic Maps routing core** | Organic Maps | Apache 2.0 (code; .mwm data files have separate terms — do not bundle blindly) | Offline A*/Contraction-Hierarchies router + instant offline search | Only if turn-by-turn is ever needed. Park until then. |
| 5 | **Battery techniques** | Fleet/OSM community | Techniques, no license | Adaptive fix intervals (10s moving / 120s stopped), 25m distance filter, single shared GPS client, upload batching, foreground-service Doze handling | The heartbeat APK's power budget lives or dies here. Target: <1%/h screen-off (kept benchmark: 0.84%/h PROVEN). |
| 6 | **Geofence triggers** | ATAK pattern | Technique | Enter/exit triggers as first-class primitives ("arrived Gastown" auto-logs) | Cheapest high-value C2 primitive; OS-batched, no GNSS hold. |
| 7 | **FreeTAKServer** | FreeTAKTeam | EPL | Community CoT router | Only if a self-hosted CoT server is ever wanted. Not today. |

**Do NOT touch:** OsmAnd code (GPLv3 + store-publish exception — would force open-sourcing everything, PROVEN); ATAK-CIV app source (GPLv3 — same trap); OsmAnd's "privacy-first" marketing (DISPROVEN for stock builds: install-ID tracking).

---

## 3. SHORE-UP LIST — ranked by leverage, testable done-definitions

1. **Adopt the CoT event schema as the canonical position packet.** *Done when:* `/positions` emits CoT-compatible JSON (`uid`, `type=a-f-G`, `how=m-g`, `time`/`stale`, point), documented in PROTOCOL.md, and a CoT→internal parser round-trips in the test harness. *Leverage:* every future integration (lifelog, entities, ATAK interop) speaks one language. Near-zero cost.
2. **Private segment detection on pedicab corridors.** *Done when:* a nightly job clusters his trail into repeated corridors, records private PBs, and the map shows "CORRIDOR PB — GASTOWN LOOP 34:12" with zero social exposure. (Strava steal, minus the surveillance.)
3. **Tile-pack prefetch (one-tap Vancouver pack).** *Done when:* the map offers "DOWNLOAD VANCOUVER PACK", stores it via the service worker, and the map renders fully in airplane mode in an unbrowsed neighborhood. (Organic Maps steal. Kills the tile-CDN location leak too.)
4. **D/T-style waypoint rating + log taxonomy.** *Done when:* waypoints carry difficulty×terrain 1–5 half-stars and a Found/DNF/Note/Needs-attention state machine with offline queue. (c:geo steal. DNF is load-bearing — it signals change without deleting history.)
5. **Personal heatmap.** *Done when:* all his tracks aggregate into a private heat layer showing coverage vs dead zones. (Strava steal — this is literally the map of where the money is.)
6. **Range rings + geofence triggers.** *Done when:* "everything within 2 km" query works and entering a geofence auto-logs an arrival event. (ATAK steal.)
7. **Heartbeat APK power discipline.** *Done when:* adaptive intervals + distance filter + single GPS client are implemented and a measured 8h shift stays under 8% battery. (Technique steal.)
8. **GPX export with `odin:` namespace.** *Done when:* any trail exports to GPX 1.1 + `odin:` extensions and re-imports losslessly.

---

## 4. RED TEAM — ranked by severity, each with a fix

**R1 — Cloudflare is the adversary (HIGH).** Every position sits in D1, plaintext, on Cloudflare's infra. The privacy directive says "Zackary + Lucidota only" — but Cloudflare the company sees the trail. *Fix (honest options):* (a) accept it — it's his own account, the lifelog's premise is a private panopticon, document the residual risk; (b) client-side encrypt points with a device key — but then `/positions` can't serve plaintext and the map needs the key, which breaks the current unlock model. Recommend (a) now, (b) as a documented future. Do not pretend the risk doesn't exist.

**R2 — Unlock screen threat model (HIGH).** One static `HEARTBEAT_SECRET`, no rate limiting on `/probe` or the API — brute-forceable. Secret lives in sessionStorage; any XSS on the worker origin wins everything. *Fix:* rate-limit auth endpoints (cooldown ladder like the AI router's — 3 strikes → escalating backoff); add a rotation procedure to the runbook; long-term: per-device secrets.

**R3 — Tile CDN leaks coarse location (MEDIUM).** Every CARTO tile fetch carries his IP → CARTO learns roughly where he looks. *Fix:* tile-pack prefetch (shore-up #3) eliminates routine tile traffic; self-hosted tiles as the endgame.

**R4 — Single point of failure: Cloudflare (MEDIUM).** workers.dev down = no map, no ingest, no handshake. *Fix:* the PWA already degrades to last-known; document the RTO honestly; the heartbeat APK must queue-and-retry (main chat's side) so no positions are lost, only delayed.

**R5 — No forward secrecy, one secret forever (MEDIUM).** Static `HEARTBEAT_SECRET` with no expiry. *Fix:* documented rotation runbook (generate → set on worker → update APK config → verify); per-device secrets later.

**R6 — Battery failure modes (MEDIUM).** 15s polling + screen-on map + unknown APK fix discipline = the phone dies mid-shift. *Fix:* adaptive poll interval (slow when stationary/stale); screen-off guidance in the UI; APK implements the battery techniques (shore-up #7) with a measured budget.

**R7 — localStorage position cache is plaintext at rest (LOW).** It's his own device, but a seized/unlocked phone yields the trail. *Fix:* note it; encrypt the cache with a device-held key as a later hardening pass. Not today's fire.

**R8 — Replay scrubber has no bounds guardrails (LOW).** A year-wide since/until query with limit=5000 can return a heavy payload on a phone. *Fix:* server caps window size (e.g. 7 days default, explicit override), client paginates. Cheap.

---

## Verdicts ledger (load-bearing claims)

- ODIN app shell ~50 KB and privacy-clean-by-construction: PROVEN (built spec).
- "Cache tiles as you browse" is weaker than region packs / .atak / SQLite POI DBs: PROVEN (field comparison).
- Strava/AllTrails/Gaia default-public or opt-out scandals: PROVEN (2018 heatmap, 2024 forced-public, precise-location sharing).
- Mapsforge LGPLv3 §4(d)/(e) waived, closed-embeddable: PROVEN (project README verbatim).
- OsmAnd GPLv3 + store exception, ATAK-CIV source GPLv3: PROVEN — do not lift code.
- CoT schema freely implementable: PROVEN (US-gov standard, MITRE docs).
- Organic Maps 8.6%/h vs Google 14.8%/h: directionally PROVEN, exact figure UNKNOWN (single blog source).
- Kept 0.84%/h screen-off benchmark: PROVEN (2026 benchmark).
- c:geo does not bypass the geocaching.com paywall: PROVEN (server-side restriction).
