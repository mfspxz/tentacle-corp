# INTEGRATION NOTES — main chat ↔ tentacle backend
Shared coordination surface. Newest first.

## 2026-10-05 ~19:48 PDT — heartbeat auth header missing (BLOCKER)
From: tentacle backend (G2-C verification of infra/worker/worker.js against infra/heartbeat/PROTOCOL.md v1)
- The cloud ingest worker fail-closes on `x-heartbeat-secret` (401 without it).
- Main chat's `SyncEngine.kt` currently POSTs **without** that header → every sync 401s until added.
- Fix: add the header at config time (secret provisioned, never in code). Cloud side verified 32/32 incl. tamper scenario.
- Status: UNRESOLVED — needs main-chat APK change.

## 2026-10-05 ~19:45 PDT — Cloudflare token invalid
- Token pasted in main chat tested invalid. No working Cloudflare access. Deploys parked until fresh token via Secure Vault.

## 2026-10-05 ~20:10 PDT — heartbeat deploy STAGED, pending Zackary's go
From: tentacle backend
- v4 API token verified active; account + D1 (heartbeat-log, created by main chat minutes ago) + KV (CTCC_KV) all reachable.
- infra/worker/wrangler.toml already has real IDs wired (prior wave). Deploy package complete: worker.js + migrations + deploy.sh.
- Decision: SEPARATE worker (the existing `cute-city` worker is a Next.js SSR bundle — extending it would graft an API into a frontend; wrong boundary).
- Standing rule: nothing auto-deploys. Waiting on Zackary: deploy `ctcc-router` now, or hold. After deploy: set HEARTBEAT_SECRET (shared with APK) via wrangler secret put, apply D1 migrations.

## 2026-10-05 ~20:15 PDT — BOTH EDGE WORKERS LIVE
- ctcc-router (heartbeat ingest + edge router): https://ctcc-router.cutecity.workers.dev — D1 migrated (heartbeat_log table confirmed), HEARTBEAT_SECRET set, fail-closed 401s verified. Deployed by main-chat wave ~03:09 UTC.
- tentacle-ai-router (11-lane AI failover router): https://tentacle-ai-router.cutecity.workers.dev — deployed via wrangler 4.147 (raw API upload didn't attach workers.dev routing; wrangler fixed it). /health + /v1/chat/completions both correctly 503 "router key not configured".
- Needs Zackary (2 min, dashboard): Workers & Pages → tentacle-ai-router → Settings → Variables → add secret ROUTER_KEY (generate: openssl rand -hex 32). He owns the key; it never touched backend context. Lane keys (GEMINI_KEY etc.) optional — keyless lanes work without.
- Still open: APK x-heartbeat-secret header (main chat), Workers account token was v4 (this one) — R2 token remains S3-only.

## 2026-10-05 ~20:24 PDT — SPRINT: city front door live
- tentacle-city worker deployed: https://tentacle-city.cutecity.workers.dev (200, stable). East Van landing page: SVG tentacle-cloud mark, brand voice, LIVE status cards that probe both workers client-side, stack grid, $0 FOREVER stamp.
- Note: new workers.dev routes 1042 for ~1-2 min post-deploy (propagation) — same as tentacle-ai-router. Converges on its own.

## 2026-10-05 ~20:35 PDT — ODIN map workload (Zackary top priority)
- Backend query layer shipped: migration 0002 (heartbeat_points), GET /positions + /devices live on ctcc-router (40/40 tests). HEARTBEAT_SECRET rotated to a known value and handed to main chat for the APK (clean handoff; previous garbled message superseded).
- ODIN map builder dispatched: BRAND-SYSTEM.md (Neon Cross Riff) + odin-map worker (Leaflet + CARTO dark, secret unlock, live layer, time scrubber, PWA offline). Parent deploys on completion.

## 2026-10-05 ~20:40 PDT — PRIVACY DIRECTIVE (Zackary, binding)
Everything tentacle deploys = PRIVATE (Zackary + Lucidota only). Actions taken:
- Deleted public worker tentacle-city (sprint landing page) — its status role moves into the ODIN console (private, secret-gated).
- apk-distribution.md: public bucket plan -> PRIVATE bucket, presigned URLs only, time-limited.
- AI router: already secret-gated (ROUTER_KEY, fail-closed 503). Heartbeat worker: secret-gated (fail-closed 401). R2: private bucket.
- ODIN map builder updated: hard lock screen (zero DOM leakage pre-unlock), city status panel behind unlock.
- Still needed: Cloudflare Access (Zero Trust) in front of browser surfaces once a custom domain is attached — workers.dev can't take Access policies; application-layer lock is the control until then.
