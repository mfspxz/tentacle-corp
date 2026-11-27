# Cloudflare Workers — Inventory & Max-Delegation Architecture
2026-10-05 · Cute Tentacle Cloud City · Zackary asked: "what the FUCK are my workers doing, and show me how you're delegating as MUCH work as possible to them."

## Inventory — what each worker actually does (live-verified 2026-10-06)

| Worker | URL | Does what | Status | Verdict |
|---|---|---|---|---|
| `ctcc-router` | ctcc-router.cutecity.workers.dev | Heartbeat ingest (Merkle batches), root/handshake, secret-gated `/positions`, `/devices`, `/health` | LIVE, 401 on everything without secret | PROVEN |
| `tentacle-ai-router` | tentacle-ai-router.cutecity.workers.dev | 11-lane AI failover (Gemini→Groq→Mistral→…→llm7), circuit breakers, hedging | LIVE, 503 until ROUTER_KEY set | PROVEN (key unset = real blocker) |
| `odin-map` | — | Private C2 console: lock screen, live map, trails, time replay, HUD, city status, PWA offline | BUILT, validated, NOT deployed | PROVEN (blocked on CF token) |
| `cute-city` | (pre-existing) | Next.js SSR bundle — someone's site, not ours to extend | LIVE, untouched | UNKNOWN (not ours) |
| `cutecity-email-forwarder` | (pre-existing) | Email forwarding | LIVE, untouched | UNKNOWN (not ours) |
| `saltspring-slasher-2026` | (pre-existing) | Client/friend site | LIVE, untouched | UNKNOWN (not ours) |

Staged, not yet deployed (code validated, waiting on the Cloudflare token in the vault):
- `ctcc-router` + CoT layer: `GET /positions?format=cot`, `POST /events`, `GET /events`, migration `0003_cot_events.sql` — 76/76 harness green, `wrangler deploy --dry-run` pass.
- `tentacle-ai-router` + llm7 keyless fix + hardened scanner — 25/25 green.

## The edge/server split — honest version

**The edge (Workers) is for:** stateless request/response work that must be fast, always-on, and close to the user. Ingest, validation, auth gating, format translation, fan-out, caching, signing.
**The server (Zackary's box, via Cloudflare Tunnel) is for:** anything with persistent state or long runtimes. SurrealDB graph, n8n automation, backups, heavy compute.
Workers physically cannot host a persistent SurrealDB server — DISPROVEN architecture, not a matter of effort. Anyone who tells you otherwise is selling something.

## Max-delegation plan — everything that CAN move to the edge, ordered by leverage

1. **Heartbeat ingest + Merkle + CoT fan-out** — DONE (live) / CoT staged. The phone hits the edge, the edge validates, commits, and materializes events. The VM never touches this path.
2. **AI failover routing** — DONE (live). Every model call from every surface goes through the edge router: retries, breakers, and lane-shifting happen 50ms from the user, not on the VM.
3. **ODIN console serving + gating** — BUILT, needs deploy. Static shell, lock screen, and `?key=` gate all run at the edge; the browser never learns backend URLs pre-unlock.
4. **R2 presigned-URL minting** — NEXT. A secret-gated edge endpoint that mints 15-minute presigned URLs. Signing moves to the edge; the browser and the VM never hold R2 credentials. (Design only — no code yet.)
5. **Edge cron triggers as watchdogs** — NEXT. Workers Cron Triggers ping the VM-side schedulers; if a VM cron dies silently, the edge notices first. Cheap, no state.
6. **Webhook receivers** — NEXT. GitHub/n8n/UptimeRobot webhooks land on Workers, get validated and CoT-evented at the edge, then forwarded. The VM only sees clean events.
7. **Tile + API response caching** — with ODIN deploy. Cache-Control at the edge for CARTO tiles and `/positions?latest=1`; the D1 read happens once per 15s globally, not once per open tab.

**Stays on the server, permanently:** SurrealDB (graph engine), n8n (automation), backup jobs, any future model inference, the bonsai on-phone router (that's device, not edge).

## Blockers (2 — both need Zackary or main chat)
1. **Cloudflare v4 token in the vault** — unblocks: odin-map deploy, CoT layer deploy, llm7-fix deploy. Secure capture link already sent.
2. **ROUTER_KEY for tentacle-ai-router** — unblocks: live AI traffic through the edge router. Key intake is a documented Secure Vault run (main chat's lane).

Net: today the edge handles ingest, auth, routing, and serving. After the two blockers clear, it also handles events, console, signing, watchdogs, and webhooks — the VM keeps only state and long-runs. That is maximum delegation without lying about what Workers can do.
