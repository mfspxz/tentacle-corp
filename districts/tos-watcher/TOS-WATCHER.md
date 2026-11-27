# B5 — ToS watcher activation
v1 · 2026-10-06 · workstream CITY-1 · DAG item: B5 · status: in_play

The smoke detector for the $0 budget: free tiers dying is the #1 systemic risk.

## Two layers
1. **n8n** — `~/workspace/free-stack/n8n/tos-watcher.json` (imported INACTIVE by
   B3; activated by C1's sequential lane; alert URL pointed at the real alert
   path from B4).
2. **Standalone** — `watch.mjs` in this district: fetches the 12 watched pages,
   sha256s the bytes, compares against `baselines.json`, writes a dated scan
   record to `scans/`. No n8n needed — this is the layer that works today.

## Watched pages (`watched-urls.json`, 12)
Same 12 as the n8n workflow (stable pricing/terms URLs, not marketing pages):
Google AI Studio, Groq, Mistral, NVIDIA NIM, Cloudflare Workers, Supabase,
Neon, GitHub Actions, n8n, OpenRouter, Cohere, Brevo.

## Baseline discipline
- `watch.mjs --baseline` writes `baselines.json` (first run).
- Later runs diff. Hash differs → `scans/<date>.json` records old/new hash.
- A diff is an ALARM, not a verdict: materiality triage happens in the
  ops-graph (TRIAGED edges, graph-schema.md) — "page changed" (proven) vs
  "change matters" (triaged).
- Manual edit to a watched URL's content must trigger exactly one correct
  alert (the DAG's done-definition test) — verified by `--self-test`.

## Known limitation — dynamic pages (FOUND 2026-10-06, live evidence)
First baseline run vs re-run ~40s later: 3/12 pages changed hash with no
intervention (NVIDIA NIM, GitHub Actions, OpenRouter). These pages embed
dynamic content (timestamps, tokens, or A/B variants) — raw sha256 diffing
will alarm constantly on them. Next: per-page normalization rules (strip
dynamic regions before hashing) or mark dynamic pages as
`noisy: true` in watched-urls.json and alarm only on >N% byte deltas.
Until then: a hash diff on a noisy page is an ALARM, never a verdict —
materiality triage in the ops-graph stays the gate.

## Schedule
Weekly: `0 9 * * 1` (matches the n8n Schedule Trigger).
