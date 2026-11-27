# 🐙 Cute Tentacle Cloud City — Infrastructure

The 100% free AI company stack. n8n is the nervous system, a Cloudflare
Worker is the always-on edge router, and free-tier AI APIs are the brains.
Total running cost: $0.

```
 idea in
   │
   ▼
┌─────────────┐      webhooks       ┌──────────────────┐
│  n8n (self- │ ──── x-ctcc-secret ─▶│  ctcc-router       │
│  hosted)    │      header         │  (Cloudflare       │
│             │                     │   Worker, free)    │
│ • 7am daily │   queue-content /   │                    │
│   content   │   save-digest /     │ • verifies secret  │
│   pipeline  │   trigger-digest    │ • KV queue +       │
│ • 6am HN    │                     │   digest archive   │
│   research  │                     │ • cron skeleton    │
│   digest    │                     │ • health check     │
└─────────────┘                     └──────────────────┘
       │                                     │
       ▼                                     ▼
 free AI APIs (Gemini primary;          KV: content:<ts>,
 Groq/Mistral swappable)                digest:<YYYY-MM-DD>
```

## Layout

```
infra/
├── README.md                 ← you are here
├── .env.example              ← copy to .env, fill in, never commit
├── .gitignore
├── n8n/
│   ├── daily-content-pipeline.json   ← import into n8n
│   └── research-digest.json          ← import into n8n
└── worker/
    ├── worker.js             ← the edge router (plain JS, no build)
    └── wrangler.toml         ← deploy config (KV id goes here)
```

## Environment variables

| Var | Where | What |
|---|---|---|
| `GEMINI_API_KEY` | n8n process env | Google AI Studio key (free tier, no card). Both workflows call Gemini; swap the HTTP node URL/body to use Groq or Mistral instead. |
| `CTCC_WORKER_URL` | n8n process env | Base URL of the deployed worker, e.g. `https://ctcc-router.you.workers.dev` (no trailing slash). |
| `CTCC_WEBHOOK_SECRET` | n8n process env **and** worker secret | Long random string. n8n sends it as `x-ctcc-secret`; the worker timing-safe-compares it. |
| `CTCC_KV` binding | worker | KV namespace for the queue/archive (see deploy). |
| `N8N_DIGEST_WEBHOOK` | worker secret (optional) | n8n webhook URL so the worker can kick the digest on demand. |

Generate the secret with: `openssl rand -hex 32`

## Deploy

### 1. n8n workflows (5 min)
1. n8n → Workflows → ⋯ → **Import from file** → pick `daily-content-pipeline.json`, then `research-digest.json`.
2. Make sure the n8n process has the env vars above (docker-compose `environment:`, or systemd/docker `-e`).
3. Open each workflow, hit **Execute workflow** once to smoke-test (the Gemini step will fail loudly if the key is missing — that's the point).
4. Toggle **Active** on. The schedule triggers take over from there.

### 2. Cloudflare Worker (10 min)
```bash
cd worker
npx wrangler login
npx wrangler kv:namespace create CTCC_KV        # paste id into wrangler.toml
npx wrangler secret put CTCC_WEBHOOK_SECRET
# optional: npx wrangler secret put N8N_DIGEST_WEBHOOK
npx wrangler deploy
curl https://ctcc-router.YOUR_SUBDOMAIN.workers.dev/health
```
No-build alternative: paste `worker.js` into the Cloudflare dashboard
(Workers & Pages → Create → paste), add the KV binding + secrets in Settings.

### 3. Wire n8n → worker
Set `CTCC_WORKER_URL` and `CTCC_WEBHOOK_SECRET` in n8n's environment.
That's it — the workflows POST to `$CTCC_WORKER_URL/webhook` with the secret.

## What each piece does

**Daily Content Pipeline** (`n8n/daily-content-pipeline.json`)
`Daily 7am` schedule → `Pick Topic` rotates 7 topics by day-of-year →
`Generate Post (Gemini)` calls `gemini-2.0-flash` → `Format Post` extracts
the text and wraps it with metadata → `Queue via Worker` POSTs
`{action:"queue-content"}` to the worker, which stores it in KV.

**Research Digest** (`n8n/research-digest.json`)
`Daily 6am` schedule → fetches Hacker News top-story IDs (free, no key) →
top 5 → fetches each story → `Build Digest Prompt` aggregates them →
`Summarize (Gemini)` → `Format Markdown` builds a dated report →
`Save via Worker` POSTs `{action:"save-digest"}`; the worker archives it in
KV under `digest:YYYY-MM-DD`.

**Edge router** (`worker/worker.js`)
- `GET /health` — public liveness check.
- `POST /webhook` — requires `x-ctcc-secret` (timing-safe compare).
  Actions: `queue-content`, `save-digest`, `trigger-digest`
  (the last needs `N8N_DIGEST_WEBHOOK` set).
- **Heartbeat ingest** (Merkle-logged device batches; full contract in
  `heartbeat/PROTOCOL.md`, crypto in `heartbeat/merkle.js`):
  - `POST /ingest` — requires `x-heartbeat-secret` vs `HEARTBEAT_SECRET`
    (fail-closed 401). Body `{device, app, points[], client_batch_id?}`.
    Writes D1 `heartbeat_log` (migration: `heartbeat/migrations/`),
    throttled KV latest-root pointer (1 write/5 min — the per-batch log
    never touches KV). Chain: `batch_root[i] = MerkleRoot([root[i-1], leaves])`.
  - `GET /root` — latest batch root + index (KV, D1 fallback, fresher wins).
  - `GET /handshake?batch=N[&leaf=J][&expect=hex]` — recompute from D1,
    verdict proven/disproven/unknown (+ inclusion proof for leaf J).
  - `POST /handshake {batch_index, entries}` — challenge a batch; returns
    the divergent leaf index on mismatch ("can't lie, can't hide").
  - Needs D1 binding `HEARTBEAT_DB` + secret `HEARTBEAT_SECRET` (see
    `worker/wrangler.toml`, `heartbeat/deploy.sh`).
- `scheduled()` — skeleton for cron triggers in `wrangler.toml`.

## Swapping AI providers

Every AI call is a plain HTTP Request node. To use Groq instead of Gemini:
change the URL to `https://api.groq.com/openai/v1/chat/completions`,
send header `Authorization: Bearer {{ $env.GROQ_API_KEY }}`, and use the
OpenAI chat-completions body shape. Mistral: `https://api.mistral.ai/v1/chat/completions`.
The free-tier lane strategy (Gemini = volume, Groq = speed, Mistral = bulk)
is documented in the master plan.

## Extending

- Add a **Webhook** trigger node to the digest workflow → set
  `N8N_DIGEST_WEBHOOK` → the worker's `trigger-digest` action kicks it live.
- New content types: duplicate the pipeline workflow, change the prompt in
  the Gemini node, change `type` in the Format node.
- Publishing: add a final HTTP node after `Queue via Worker` that POSTs to
  Buffer/Brevo APIs when you're ready to auto-publish.
