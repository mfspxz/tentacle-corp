# Tentacle Corp — Meta-Tooling Kit (`tools/`)

Build the tools that build more tools. Four generators/validators that make
every future build wave faster. All are executable (`chmod +x` already set)
and **dogfooded** — each was run against the real project before this README
was written.

## 1. `scaffold-lane.mjs` — new AI router lane

Generates a keyed-lane block for `ai-router.js` plus a ready-to-paste test
scenario + runner check for `test-router.mjs`, following the sambanova/zai
optional-lane conventions.

```bash
node scaffold-lane.mjs --name=acme --base=https://api.acme.ai/v1 \
    --env=ACME_KEY --model=acme-turbo-1 --rpm=20 [--priority=8] \
    [--apply=~/workspace/free-stack/workers/ai-router.js]
```

- Default (no `--apply`): prints the lane block + test snippet to stdout.
- `--apply=<path>`: inserts the block before the KEYLESS TIER marker
  (makes a `.bak` first). Priority defaults to max-keyed+1, read from the file.
- Validates name (lowercase slug), env var (`*_KEY`), https base URL, rpm.
- Prints the manual follow-ups it can't infer (ENV_ALL entry, README table,
  header comment, keyless renumbering).

*Dogfood:* applied to a /tmp copy of the real router — `node --check` clean,
worker loaded, `/health` showed 12 lanes with `acme` configured=true.

## 2. `scaffold-workflow.mjs` — new n8n workflow

```bash
node scaffold-workflow.mjs --name="Price Tracker" [--out=price-tracker.json] \
    [--schedule="0 9 * * 1"] [--alert=https://hooks.example.com/x]
```

Generates an **inactive** workflow following `tos-watcher.json` conventions:
Schedule Trigger → Config (code) → Fetch (HTTP, `onError: continueRegularOutput`)
→ Process (code, no-op unless actionable) → Alert (HTTP POST) + Sticky Note
with setup docs. Zero actionable items = no-op.

*Dogfood:* generated `/tmp/dogfood-workflow.json` — 6 nodes, all connections
resolved to real nodes, `active: false`.

## 3. `validate-all.mjs` — one-command project validation

```bash
node validate-all.mjs [--root=~/workspace/free-stack] [--skip-harness]
```

Six checks, exit 0 = all pass:

1. `node --check` every `.js`/`.mjs` in `workers/`
2. JSON parse + structural check of `n8n/*.json` (node ids/types, connections
   reference real node names)
3. YAML parse of `github-actions/*.yml` + `server/*.yml` (pyyaml; warn-skips
   if unavailable)
4. Full router test harness (`test-router.mjs`, ~25s)
5. Secret scan — no real-looking credentials (placeholders ignored)
6. README file-reference check — backtick-quoted paths resolve to real files

*Dogfood:* 6/6 pass on the real project (15/15 harness scenarios green,
27 README file refs resolve, no credentials).

## 4. `new-service.mjs` — new Worker microservice

```bash
node new-service.mjs --name=pdf-forge [--out=~/workspace/tentacle-corp/services]
```

Scaffolds `<out>/<name>/` with `worker.js` (bearer-auth skeleton following
`ai-router.js` conventions: constant-time auth compare, 503 fail-closed on
missing secret, `/health`, `POST /v1/run`), `wrangler.toml`, `test.mjs`
(4 runnable smoke tests), and `README.md`. Self-checks with
`node --check` + the smoke tests before finishing.

*Dogfood:* scaffolded `/tmp/dogfood-svc/` — 4/4 smoke tests passed
(no-key→503, wrong-token→401, health→200, run→200 echo).

## Design rules for future tools

1. **Read the target conventions first** — every tool here was built from the
   actual files it generates into, not from a guess.
2. **Dogfood in the tool when cheap** (`new-service` self-tests) and in the
   README always.
3. **Never modify the real project by default** — print first, `--apply`
   only when asked, `.bak` before every write.
4. **No external signups, no network** — all four run fully offline.
