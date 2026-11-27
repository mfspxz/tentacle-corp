# B3 — One-command light-up
v1 · 2026-10-06 · workstream CITY-1 · DAG item: B3 · status: in_play

`light-up.sh` — deploys the city on a target in one command. Idempotent:
safe to re-run; every step checks current state before acting.

## Steps (in order)
1. **Preflight** — `node --version`, `wrangler` (or skill CLIs), `docker -h`
   auto-detect (full vs --slim), network reachability to api.cloudflare.com.
2. **Worker deploy** — `tentacle-ai-router` (+ staged fixes), `ctcc-router`
   (+ CoT layer), `tentacle-status` (B4) via Cloudflare skill CLIs.
3. **Secrets** — verifies ROUTER_KEY + STATUS_KEY exist (does NOT set them;
   intake is B1's lane, gate key is B4's lane).
4. **Server stack** — `docker compose up` (full or --slim), n8n container up.
5. **n8n workflows** — imports the 4 workflows from `~/workspace/free-stack/n8n/`
   INACTIVE (activation is C1's sequential lane).
6. **GitHub Actions** — prints the push checklist (C2's lane; connector state
   checked, not assumed).
7. **Verify** — `light-up.sh --verify`: all services healthy, router reachable,
   workflows imported.

`--slim` skips the heavy containers (SurrealDB + n8n) when `free -h` shows a
small box. Everything is additive: re-running never destroys state.

## Status
Scaffolded. Dry-run wired; live run waits on B1 (keys) and B4 (status worker code).
