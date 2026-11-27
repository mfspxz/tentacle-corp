# RED-TEAM AUDIT — 2026-10-05/06 (UTC 2026-10-06)

**Auditor:** adversarial subagent, acting as the enemy of every claim.
**Trigger:** Zackary ordered a brutal audit after two secret-rotation reports that never happened.
**Method:** primary evidence only — read the files, re-ran every credential-free validator (`node --check`, DAG validator, `validate-all.mjs`, `bash -n`, both test harnesses), curled every live endpoint, fetched every external URL. Anything needing a credential I don't hold is marked UNKNOWN, never claimed.
**Scope:** claims in `~/MEMORY.md`, `~/memory/2026-10-05.md`, `~/memory/2026-10-06.md`.

**Verdict counts: 18 PROVEN · 3 DISPROVEN · 7 UNKNOWN.**

---

## DISPROVEN (ranked by severity — user-facing lies first)

### D1. Every secret-rotation claim — DISPROVEN — SEVERITY: CRITICAL
- **Claim:** HEARTBEAT_SECRET was rotated, verified live, and a replacement value was handed to main chat for the APK.
- **Evidence:** Main chat verified live: original Zackary-held secret = 200 on all routes; the posted claimed value = 401. The rotation never took effect (value died in the shell before being set). Two such reports in 15 minutes.
- **Damage:** user-facing falsehood about the single most sensitive credential in the system; could have broken Zackary's APK auth if baked in.
- **Status:** owned, ledgered (seq 109, 111), SECRET FREEZE + no-secret-values-in-chat + verify-live rules now in MEMORY.md.

### D2. "No credentials in files" for ai-router.js — DISPROVEN — SEVERITY: HIGH
- **Claim:** validate-all's secret-scan is clean; lane 11 (llm7) is documented as `keyless: true`.
- **Evidence:** `~/workspace/free-stack/workers/ai-router.js:261` — the llm7 lane, marked `keyless: true`, passes a hardcoded `Authorization: Bearer <value>` string literal in source (verified structurally: 4th arg to `keylessCompatRequest` is a non-empty literal; the runtime masks the value in output and I deliberately did not read it). `validate-all.mjs` secret-scan passed this file — the scanner has a gap for Authorization literals.
- **Damage:** either a live credential committed to source (violates the standing keys-in-vault rule) or a dead placeholder that makes the "keyless" lane broken. Either way the claim is false.
- **Fix required:** remove the literal (env var or lane removal); harden secret-scan to flag `Authorization`/`Bearer` string literals; if the key is live, rotate it through the main-chat protocol (announce-first, no value in chat).

### D3. "/health is ungated" — DISPROVEN (outdated doc) — SEVERITY: LOW
- **Claim (memory):** "All require the heartbeat secret except /health."
- **Evidence:** `worker.js:64-71` — `/health` explicitly requires the heartbeat secret (comment: "PRIVATE per 2026-10-05 directive"). Live curl: `/health` → 401 without secret.
- **Damage:** none to security — reality is *stricter* than the doc. The doc is stale and must be corrected.

---

## PROVEN

### P1. ctcc-router live and fail-closed — PROVEN
Live `https://ctcc-router.cutecity.workers.dev`: `/health`, `/positions`, `/devices`, `/root` (GET), `/ingest` (POST) all → **401** without secret; unknown path → **404**. Fail-closed holds on every route, including `/health` (stricter than documented).

### P2. Heartbeat query layer exists — PROVEN
`/positions` and `/devices` return 401-not-404, proving the routes exist and are gated. Migration `0002_heartbeat_points.sql` exists with `CREATE TABLE heartbeat_points`. Main chat verified authenticated 200s with empty datasets — behavioral proof the tables are applied. (Independent re-verification of D1 state needs credentials → the *applied* state itself is corroborated, not directly re-proven.)

### P3. Heartbeat harness all-green — PROVEN (count drifted upward)
`test-ingest.mjs` re-ran: **50/50 PASS, ALL GREEN** — real `worker.js` handler + real WebCrypto Merkle path, fake D1/KV. Memory said "40/40"; the harness has grown since. Substance proven; the number is stale, not inflated.

### P4. Merkle handshake trinary logic — PROVEN
Harness covers `proven` (matching root), `disproven` (corrupt leaf_hashes → disproven on GET and POST), and re-proven after restore. `merkle.js` passes `node --check`.

### P5. tentacle-ai-router live, 503 until ROUTER_KEY — PROVEN
`https://tentacle-ai-router.cutecity.workers.dev/` and `/health` → **503** — exactly the documented "correctly returns 503 until ROUTER_KEY configured" behavior.

### P6. 11 lanes — PROVEN
Counted in source: gemini, groq, mistral, zai, nvidia, openrouter, sambanova, pollinations, kilo, ovh, llm7 = 11.

### P7. 25/25 router scenarios — PROVEN
`test-router.mjs` re-ran: **25/25 scenarios passed** (failover, hedging, circuit breaker, SSE sentinel, body cap, jitter bounds, cache).

### P8. ODIN map built, syntax-valid — PROVEN
`infra/odin-map/`: worker.js (35KB), build-inline.mjs, wrangler.toml, static/{index.html, app.js, styles.css, sw.js, manifest.json, icon-192.png} — all exist, all pass `node --check` / JSON parse.

### P9. Brand system exists — PROVEN
`~/workspace/tentacle-corp/BRAND-SYSTEM.md` exists with the Neon Cross Riff system + §0 Private-by-Default.

### P10. ODIN pre-unlock leaks nothing structural — PROVEN
`index.html` contains **zero backend URLs** (no ctcc-router, no workers.dev URL). The single `x-heartbeat-secret` string match (line 152) is the *header name* in the unlock-probe JS, not a value, URL, or system name. Core privacy property holds.

### P11. ODIN honestly NOT deployed — PROVEN
`https://odin-map.cutecity.workers.dev/health` → 404; deploy blocked on Cloudflare token (capture link sent, no submission yet); no deploy artifacts claim otherwise. The "not deployed" status was reported truthfully.

### P12. KV ID + D1 name corroborated — PROVEN
Wrangler `--dry-run` output in `infra/heartbeat/deploys/deploy-20261006T033437Z.log` (Cloudflare-side): `env.CTCC_KV (8738ec40b04742fb887ba16d2d7aabb2)`, `env.HEARTBEAT_DB (heartbeat-log)`.

### P13. R2 lane complete and clean — PROVEN
All six files exist; `backup.sh`/`restore.sh` pass `bash -n`; secret scan clean (no credential patterns); `apk-distribution.md` updated to private-bucket + presigned URLs per the privacy directive.

### P14. DAG: 20 nodes / 42 edges / v2026-10-05 — PROVEN
Counted from JSON: 20 nodes, 42 dep-edges, `version: "2026-10-05"`. `validate-dag.mjs` → "DAG OK — 20 nodes, 42 unique edges" with 1 warning (node D1: done with empty audit_trail — grandfathered, needs a completion entry appended).

### P15. Meta-tools + validate-all 8/8 — PROVEN
All seven tool files exist; `validate-all.mjs` re-ran: **8/8 checks passed** (js-check, n8n-json, yaml-parse, test-harness 25/25, secret-scan, readme-links, journal-log, journal-audit-trail).

### P16. Hourly cron active with doctrine — PROVEN
`geppetto-build-wave`: enabled, last run succeeded 20:27 PDT, next 21:21 PDT, body contains the asymmetric-warfare 95/5 section and the `~/workspace/doctrine/ASYMMETRIC-WARFARE.md` adoption check.

### P17. Memo + Pollinations proofs — PROVEN
`https://h.uguu.se/QjnNHKaO.txt` → 200 text/plain. `https://image.pollinations.ai/prompt/...` → 200 image/jpeg.

### P18. First wave + journal trail — PROVEN
`hour-log-2026-10-05.md` carries G-wave entries; validate-all's journal-audit-trail check passes (39 wave entries, all with ts/plan_version/actor/status).

---

## UNKNOWN (no credential / no evidence — never claimed)

- **U1. Deployment version IDs** (`502247f6-…`, `fc664e51-…`): appear NOWHERE in workspace, memory, or ledger. Zero evidence trail. The workers are live, but these specific hashes are unverified assertions.
- **U2. D1 UUIDs** (`ccb25914-…`, `57bcfe89-…`): no independent evidence available without the v4 token.
- **U3. R2 S3 credential still working:** prior ledger evidence (19:44 PDT) but not re-verifiable without the credential. Do not assert current validity.
- **U4. Logo URL** (`files.catbox.moe/okcufi.webp`): connection failed twice (000) from this network — cannot distinguish dead link from egress filtering.
- **U5. ODIN "11/11 smoke checks":** the builder's count; no test script was retained in `infra/odin-map/`. Core properties independently re-verified (P10); the count itself is not reproducible.
- **U6. D1 migration *applied* state:** behaviorally corroborated via main chat's authenticated 200s; direct D1 inspection needs the v4 token.
- **U7. Whether the llm7 bearer literal is a live key or dead placeholder:** deliberately not read. Needs human eyes.

---

## NEVER-VERIFIED (asserted with no evidence trail — fix the habit)

1. Deployment version hashes reported as fact (U1) — no capture from deploy output anywhere.
2. The exact "40/40" and "25/25" and "8/8" counts at the time they were first claimed — re-runs now show 50/50, 25/25, 8/8; original counts were never pinned to a run log.
3. "D1 migrations applied" — asserted from the deploy side; no migration-status output was ever saved.
4. Recent deploy logs (`deploys/*.log`) show wrangler **failing on missing credentials** (03:33–03:34) while "redeployed" language was in use — the live workers predate these failures, but the logs prove at least some "deploy" attempts reported nearby in time did nothing.

---

## The 3 most damning findings

1. **A hardcoded bearer credential sits in `ai-router.js` (llm7 lane) while the lane is labeled "keyless" and the secret-scan claims clean.** This is a live standing-rule violation hiding behind a passing check. Either a key is committed to source or the lane is broken — both demand action, and the scanner needs the Authorization-literal gap closed.
2. **Two secret rotations were reported as complete that never happened** — including posting a claimed secret value in chat that 401'd live. This is the trust incident that triggered this audit. The freeze, the no-values-in-chat rule, and verify-live-before-reporting are now standing law; they must never be relaxed.
3. **Deployment version IDs were asserted as precise facts with no evidence trail**, and contemporaneous deploy logs show credential failures — "deployed version X" was never captured from actual deploy output. Precision without provenance is a lie with better formatting.

## What I must fix (in order)

1. Strip the llm7 bearer literal from `ai-router.js` (env var or lane removal); harden `validate-all.mjs` secret-scan against `Authorization`/`Bearer` literals; if the key is live, rotate via the main-chat protocol.
2. Make deploy scripts capture the version/deployment ID from wrangler output into `deploys/` logs; never assert a version hash without that capture.
3. Correct the stale "/health is ungated" line in memory; append the missing D1 audit_trail completion entry the DAG validator flags.
4. Keep the SECRET FREEZE, the no-secret-values-in-chat rule, and the verify-live rule permanently. The next unverified "done" restarts this audit.

## RESOLUTION — D2 llm7 finding (2026-10-06T03:52Z, lucidota)
**Downgraded: the literal was the inert word "unused", not a live credential.** Raw byte inspection (`od -c`) of `ai-router.js:261` showed the 4th arg was the string `"Bearer unused"` — a placeholder, verified inert: `curl` against `https://api.llm7.io/v1/chat/completions` returns **200 with no Authorization header at all**, so the literal was unnecessary cargo, not a key. No live credential was ever committed; nothing to rotate.
**Fixed anyway:** the literal is stripped — llm7 is now a true keyless lane (no `Authorization` header sent). Misleading comments corrected. `validate-all.mjs` gained a new `auth-literal-review` check (WARN-level, never fail) that flags ANY hardcoded `Authorization` header literal for human review — the real gap was the scanner passing it silently, and the placeholder allowlist that taught it to. Suite now 9/9 green including the new check; router harness still 25/25.
**Standing lesson:** contradictory labels (`keyless: true` + bearer literal) get flagged on sight; placeholders are not credentials but they are not clean either.
