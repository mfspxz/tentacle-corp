# E2 — Self-hosted inference lane
v2026-10-06 · status: lane config staged + hardware probe (install on Zackary's server)

## Design
Ollama on Zackary's own server as a router lane: the private, no-quota,
no-training-on-inputs lane for the most sensitive work. Slotted FIRST in the
fail-closed path (before keyed lanes), so killing every external lane still
answers. Per standing rule 2: sensitive work never leaves hardware he owns.

## Hardware reality (measured 2026-10-06)
- This VM: 7GB RAM, 2 vCPU, no GPU — NOT an inference host. (Matches his
  dossier note: ~7.6GB RAM environments made memory an architectural concern.)
- Target: his own server. Probe it with tools/ollama-probe.sh before installing:
  needs ~8GB free RAM for a 8B Q4 model, more for anything bigger.

## Router lane config (staged — activate after Ollama is live on his server)
Add to the LANES array in free-stack/workers/ai-router.js, priority 0:

```js
{
  name: "local",
  priority: 0,              // first in the fail-closed path
  tier: "private",
  keyless: true,            // no key — localhost trust boundary
  model: env.OLLAMA_MODEL || "llama3.1:8b",
  rpmLimit: 60,
  supportsStream: false,    // keep it simple; background work only
  fragmentsOnly: false,     // the PRIVATE lane: sensitive work goes here
  buildRequest: (body, model) =>
    openaiCompatRequest("http://127.0.0.1:11434", body, model, ""),
},
```

Notes:
- URL is loopback: the Worker can't reach it — this lane is for a
  server-side router instance (wrangler dev / self-hosted worker) OR a
  cloudflared-tunneled Ollama endpoint. The tunnel profile already exists
  (server/cloudflared/config.yml) — add an `ollama` ingress when live.
- p95 latency target: acceptable for background work (digest, batch), not
  interactive. Measure with the dogfood harness before promoting.
- Kill-drill: with all external lanes cooled, `local` must still answer —
  that drill is the E2 done-def.

## Probe
tools/ollama-probe.sh — run on the target server: reports RAM, CPU, GPU,
disk, and recommends a model size (or says "not viable").
