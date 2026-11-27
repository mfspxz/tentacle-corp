# ai-router (public edition)

An OpenAI-compatible failover router over free AI tiers. Runs on Cloudflare
Workers (free tier). **We run ~450M tokens/week of AI capacity on $0 with this.**

## What it does
- Routes `POST /v1/chat/completions` across 12 free/keyed lanes (Gemini, Groq,
  Mistral, NVIDIA, OpenRouter, Z.ai, SambaNova, DeepSeek, Pollinations, Kilo,
  OVHcloud, LLM7).
- Failover on 429 / 5xx / timeout / dead key / dead model / **degraded output**
  (HTTP 200 with an empty completion is treated as failure, not success).
- Per-lane circuit breakers with escalating backoff + jitter, honest 429s with
  `Retry-After`, opt-in request hedging, weekly budget pacing, incident forensics.

## Deploy it yourself (stranger-tested bar)
1. `npm i -g wrangler && wrangler login`
2. Copy `wrangler.toml`, set your worker name.
3. `wrangler secret put ROUTER_KEY` — pick a long random value. **Every route
   requires `Authorization: Bearer <ROUTER_KEY>`. No key, no service (503).**
4. (Optional) add lane keys: `wrangler secret put GROQ_KEY`, `GEMINI_KEY`, etc.
   With zero keys, the 4 keyless lanes still answer.
5. `wrangler deploy`
6. `curl -H "Authorization: Bearer $ROUTER_KEY" https://<you>.workers.dev/health`

## Test it
`node test-router.mjs` — 37 scenarios, all green. Add yours before your PR.

## Security
See SECURITY.md. TL;DR: all routes auth-gated and fail-closed; secrets never in
code/logs; see the audit kit in `audit-kit/` for how we review changes.

## License
MIT — see LICENSE. Built by [Cute Tentacle Cloud City](https://cutecity.cc).
