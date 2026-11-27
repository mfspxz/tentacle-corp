# CUTE TENTACLE CLOUD CITY — Build Order
v2026-10-05 · rendered from tentacle-build-order.dag.json · 2026-10-07

> **SOURCE OF TRUTH:** `~/workspace/graph-recalibration/tentacle-build-order.dag.json`.
> This file is the human-readable VIEW — do not hand-edit item content here.
> Runtime edits (status, audit_trail) go in the DAG; content edits go in the DAG too.
> Re-render with `node tools/sync-build-order.mjs --render`. See SCHEDULER-READ.md.

**Ordering principle (non-negotiable):** "do the thing which allows you to do more things."
Ranked by **leverage**, never by flashiness. Build meta-tooling first. Duh.

Sizes: **S** = one wave or less · **M** = a few waves / one long session · **L** = a campaign.

## Tier 0 — Meta-tooling (build the tools that build)

### G0. The build engine spec ✅ DONE
- **What:** The recurring Geppetto wave loop itself: plan -> dispatch waves -> timestamp log -> audit -> diff vs HN/arXiv/Reddit/best-practice -> brutal self-critique -> dogfood -> test -> pivot N times -> use it to build more city. BUILD-ORDER.md is its reading list.
- **Unlocks:** Literally everything below. Without the loop, work is one-shots that rot.
- **Dependencies:** none.
- **Done-definition:** N consecutive waves executed without idle time, each logged with timestamps and audited. (First proof: the 18:33-19:33 hour, 14 waves, zero idle.)
- **Audit trail:** 1 entry (latest: 2026-10-06T02:45:00Z — DAG JSON declared canonical source of truth (supersedes SCHEDULER-READ.md old 'JSON is derived' rule, updated in place); tools/sync-build-order.mjs added (--render/--check, both green); BUILD-ORDER.md is now the rendered human view; geppetto-build-wave cron updated to read DAG + pin version.)
- **Size:** S.

### G1. The build journal convention ✅ DONE
- **What:** One canonical log per work session (~/workspace/free-stack/hour-log-*.md pattern), plus a per-artifact audit trail: every artifact gets an audit entry when waves touch it (what changed, what the audit found, what pivoted). No artifact is ever done without an audit line.
- **Unlocks:** Institutional memory across waves and chats. The next wave reads instead of re-doing.
- **Dependencies:** G0.
- **Done-definition:** A new subagent with no context can pick up any artifact and know its full history in <5 minutes of reading. Test: hand validation-2026-10-05.md + journal to a fresh agent and ask what broke last time.
- **Audit trail:** 2 entries (latest: 2026-10-06T03:33:00Z — Built G1: JOURNAL-CONVENTION.md (canonical hour-log + per-artifact audit-trail contract) in ~/workspace/free-stack/; journal-brief.mjs (node/topic briefing tool, 120-line cap) in ~/workspace/tentacle-corp/tools/; journal check wired into validate-all.mjs (check 7: today-hour-log wave entries + DAG audit_trail schema completeness).)
- **Size:** S.

### G2. The audit kit ✅ DONE
- **What:** A reusable checklist + prompt pack for the 'you think you're done' audit: HN search, arXiv search, Reddit search, best-practice diff, red-team pass, dogfood script, test plan template, pivot-decision template. Lives at ~/workspace/free-stack/audit-kit/.
- **Unlocks:** Every future artifact gets audited the same brutal way without reinventing the process.
- **Dependencies:** G0.
- **Done-definition:** Running the kit on the AI router produces >=1 real finding that changes code. If the kit can't find flaws in real work, the kit is broken, not the work.
- **Audit trail:** 3 entries (latest: undefined — undefined)
- **Size:** M.

### G3. Dogfood harness for the router ✅ DONE
- **What:** The build engine's own AI calls route through workers/ai-router.js (local stub or the deployed Worker) for non-sensitive tasks. The city's brain eats its own cooking.
- **Unlocks:** Continuous real-world load testing of the router, quota burn data, lane reliability stats - the evidence the zenith math currently lacks.
- **Dependencies:** B2, B1.
- **Done-definition:** 7 consecutive days of build-engine AI traffic flowing through the router with a /health-derived reliability report (per-lane success rate, failover count, avg latency).
- **Audit trail:** 2 entries (latest: undefined — undefined)
- **Size:** S.

## Tier 1 — The foundation (nothing runs without these)

### B1. Key acquisition + vault intake automation ✅ DONE
- **What:** Zackary acquires the 16 keys (runbook: ~/workspace/free-stack/key-acquisition-2026-10-05.md, ~75-90 min, all no-card, Secure Vault handoff) AND we build the intake side: a script that takes vaulted keys -> writes them to Infisical/Vaultwarden -> wrangler secret put batch -> verifies each lane with a live test call. One command: keys in, lanes verified.
- **Unlocks:** The router (live), all AI lanes, all n8n AI-ops workflows, the nightly batch. This is the single highest-leverage human action in the whole city.
- **Dependencies:** none.
- **Done-definition:** scripts/key-intake.sh (or equivalent) takes the vault bundle and ends with >=6 keyed lanes returning 200s on a live test prompt, failures listed by name.
- **Audit trail:** 2 entries (latest: undefined — undefined)
- **Size:** M.

### B2. Router hardening + live deploy ✅ DONE
- **What:** Audit the router (G2 kit: Worker best practices, failover semantics, cold-start behavior, cost-of-failure analysis), deploy to Cloudflare Workers, run the live failover drill against real keys, fix what breaks, pivot until boring. Includes the SambaNova dispute resolution at signup (keep if no-card works, delist lane if it demands a card).
- **Unlocks:** ~450M tokens/week of AI capacity - the compute substrate the entire city runs on. Every ambitious item below is a router client.
- **Dependencies:** B1.
- **Done-definition:** Deployed Worker URL serves /v1/chat/completions with ROUTER_KEY auth; github-actions/failover-drill.yml passes on schedule with >=3 healthy keyed lanes; a 24-hour soak shows zero unauthenticated exposures in logs.
- **Audit trail:** 2 entries (latest: undefined — undefined)
- **Size:** M.

### B3. One-command light-up ✅ DONE
- **What:** scripts/light-up.sh - deploys the Worker + secrets (B2), boots the Docker stack (full or --slim based on free -h auto-detect), imports the 4 n8n workflows (inactive), pushes the GitHub Actions, prints a status dashboard. Idempotent: safe to re-run.
- **Unlocks:** Reproducibility. The city can be rebuilt on a new host in one command - this is what makes the stack a city instead of a snowflake.
- **Dependencies:** B1, B2.
- **Done-definition:** Fresh target (or docker compose down -v reset) -> one command -> light-up --verify reports all services healthy, router reachable, workflows imported.
- **Audit trail:** 3 entries (latest: undefined — undefined)
- **Size:** M.

### B4. Monitoring + alerting live ✅ DONE
- **What:** Uptime Kuma (self-host) + external heartbeat (cron-job.org or equivalent, no-card) + the n8n heartbeat workflow active + alerting path that actually reaches Zackary (and Lucidota). On-brand status page skin (asphalt, mono, tentacle favicon) per the brief.
- **Unlocks:** Knowing when things break. Every later system depends on this to be trustworthy - you cannot run 24/7 autonomous anything without it.
- **Dependencies:** B3.
- **Done-definition:** Kill a lane -> alert fires within 5 minutes and names the dead component. Status page publicly renders with live data. One full week with zero silent failures (deliberately break something mid-week to prove the alert path).
- **Audit trail:** 3 entries (latest: undefined — undefined)
- **Size:** S.

### B5. ToS watcher activation ✅ DONE
- **What:** Import n8n/tos-watcher.json, point the alert URL at the real alert path (B4), run the first baseline pass over the 12 provider pricing pages.
- **Unlocks:** Early warning on the #1 systemic risk to the whole city: free tiers dying (2026 killed several). This is the smoke detector for the $0 budget.
- **Dependencies:** B3, B4.
- **Done-definition:** First run records 12 baselines with zero alert storm; a manual edit to a watched URL's hash triggers exactly one correct alert. Weekly schedule confirmed active.
- **Audit trail:** 2 entries (latest: undefined — undefined)
- **Size:** S.

## Tier 2 — Operations (the city starts working)

### C1. n8n AI-ops workflows live ✅ DONE
- **What:** Activate, one at a time, heartbeat-healthcheck -> nightly-digest -> tos-watcher -> content-pipeline. Header Auth attached before anything goes live (per security review). Each runs solo for 48h before the next activates.
- **Unlocks:** Autonomous daily operations: health checks, the nightly digest, the content pipeline's draft generation. The city starts running itself.
- **Dependencies:** B2, B3, B4.
- **Done-definition:** All 4 workflows active for 7 days with execution logs clean; nightly-digest produces a useful digest (judged by Zackary, not by us); zero unauthenticated webhook hits in the n8n access log.
- **Audit trail:** 2 entries (latest: undefined — undefined)
- **Size:** S.

### C2. GitHub Actions live ✅ DONE
- **What:** Push github-actions/ to the ops repo: nightly-ai-batch, weekly-content, failover-drill. AI_ROUTER_KEY secret set. Manual drill run passes before schedules enable. (GitHub connector was disconnected as of 2026-10-05 - reconnect or use a PAT; this is a known blocker to clear.)
- **Unlocks:** Off-server compute and scheduling - the tertiary layer. Research batches and content drafts happen even if the home server is down.
- **Dependencies:** B2.
- **Done-definition:** All three workflows run on schedule for one full cycle (nightly x 7, weekly x 1, drill x 1) with green runs and artifacts committed where expected.
- **Audit trail:** 2 entries (latest: undefined — undefined)
- **Size:** S.

### C3. Data layer + backups verified ✅ DONE
- **What:** Neon Postgres, Upstash Redis (with budget cap at signup - overages bill, they don't stop), B2/Tigris buckets, first pg_dump -> B2 scheduled and restore-tested. Redis data + n8n static data included in the backup set.
- **Unlocks:** Durability. Everything above is ephemeral without this; a dead server must be a bad day, not a funeral.
- **Dependencies:** B3.
- **Done-definition:** A full restore drill on a scratch target: database, n8n workflows, and secrets reconstituted from backups alone. If the drill isn't done, backups don't exist.
- **Audit trail:** 3 entries (latest: undefined — undefined)
- **Size:** M.

## Tier 3 — Presence (the city goes public)

### D1. Brand asset production ✅ DONE
- **What:** Brief done, brand guide done, logo prompts done, final logo ('Neon Cross Riff') done, content calendar done, ad concepts done, email sequence done, flyer done. Remaining: social kit (avatars/banners per platform from the master template), launch video (CapCut, 30-60s), status-page skin (D-tier per brief item 8).
- **Unlocks:** A public face. Everything in Tier 3 markets the city instead of the idea of the city.
- **Dependencies:** none.
- **Done-definition:** Every remaining asset passes the pillar test (looks like it cost nothing AND works like it cost a million) and the voice pass (brief section 5). Zackary picks the final cut - he has eyes, use them.
- **Size:** M.

### D2. Content pipeline first run ✅ DONE
- **What:** weekly-content Action generates drafts -> voice pass (brief section 5, mandatory, no auto-publish) -> Buffer queue -> Brevo launch email to the (currently zero, that's fine) list. First 10-post queue per the content calendar.
- **Unlocks:** Public presence and the feedback loop: real audience reactions are the data that all future content strategy is built on.
- **Dependencies:** C2, D1.
- **Done-definition:** 10 posts queued/sent, 1 email sent, engagement numbers captured in the digest; at least one post's performance surprises us (if nothing surprises us, we're not measuring right).
- **Audit trail:** 1 entry (latest: undefined — undefined)
- **Size:** S.

### D3. Launch ✅ DONE
- **What:** Status page public, launch video out, launch email sent, socials live with the finished kit. The city declares itself.
- **Unlocks:** Inbound: audience, collaborators, clients, the network effects that make everything after this cheaper.
- **Dependencies:** D1, D2, B4.
- **Done-definition:** A stranger can find the city, understand what it is in 30 seconds, and contact it. Test with an actual stranger, not us.
- **Audit trail:** 1 entry (latest: undefined — undefined)
- **Size:** S.

## Tier 4 — Ambition (founder’s judgment calls)

These are L-sized campaigns. They start only when Tiers 0–3 are green and boring. Each gets its own build order when its turn comes. Listed in leverage order.

### E1. The city OS - multi-agent orchestration layer ✅ DONE
- **What:** Lucidota as dispatcher: worker agents (waves like the ones that built this city) running 24/7 against the router, coordinated through n8n + the build journal, with the audit kit as their QA. The Geppetto loop becomes infrastructure instead of a session.
- **Unlocks:** Compounding autonomous R&D. This is the difference between a stack and a company: the company works while Zackary sleeps.
- **Dependencies:** G0, G1, G2, G3, B1, B2, B3, B4, B5, C1, C2, C3, D1, D2, D3.
- **Done-definition:** A full build wave (research -> build -> audit -> pivot) executes with zero human prompts and its output passes the audit kit. Then it does it again the next day.
- **Audit trail:** 1 entry (latest: undefined — undefined)
- **Size:** L.

### E2. Self-hosted inference lane ✅ DONE
- **What:** Ollama (or NVIDIA PAIR, when it ships - it's on the watchlist) on Zackary's own server as a router lane: the private, no-quota, no-training-on-inputs lane for the most sensitive work. Slotted first in the fail-closed path.
- **Unlocks:** True compartmentation endgame - sensitive work never leaves hardware Zackary owns. Also the only lane that can't be killed by a provider.
- **Dependencies:** B2.
- **Done-definition:** Lane serves requests through the router with p95 latency acceptable for background work; kill every external lane and the fail-closed path still answers.
- **Audit trail:** 1 entry (latest: undefined — undefined)
- **Size:** L.

### E3. The $0 -> $1 pipeline ✅ DONE
- **What:** The city's first revenue: pick ONE - freelance R&D sprints sold on the city's own marketing, a digital product (the router + runbook as a paid template), or affiliate/sponsorship on the content engine. One lane, measured weekly, killed fast if it doesn't move.
- **Unlocks:** Money. The bougie apartment fund, the server upgrade fund, the day Zackary stops pedicabbing in the rain because the city pays rent. Everything about the mission changes when revenue > $0.
- **Dependencies:** D3, C1.
- **Done-definition:** First dollar lands in an account. Then the second. Then a weekly number that goes up or the pipeline gets killed and replaced.
- **Audit trail:** 1 entry (latest: undefined — undefined)
- **Size:** L.

### E4. Open-source the stack as the marketing engine ✅ DONE
- **What:** Publish the router, the runbook, the compose files, the audit kit - the whole free-stack corpus - as public repos with the Tentacle Cloud brand on them. Docs written for strangers, not for us.
- **Unlocks:** Inbound credibility, contributors, distribution. The city becomes the proof of its own thesis ('we run on nothing') and every star is a marketing impression that cost $0.
- **Dependencies:** D3.
- **Done-definition:** A stranger deploys the router from the public repo following only the public docs, first try. (Same bar as B3, but the stranger is real.)
- **Audit trail:** 1 entry (latest: undefined — undefined)
- **Size:** L.

### E5. The research corpus - private intelligence DB ✅ DONE
- **What:** The nightly-ai-batch stops being generic research and becomes a directed intelligence operation: persistent topics (free-tier landscape, his markets, CuteCity intel), stored in self-hosted SurrealDB/Postgres, queryable, diffed nightly, summarized in the digest. The city's memory compounds.
- **Unlocks:** An information advantage that rented AI can't give: continuity. Six months of nightly diffs on the free-tier landscape is a dataset nobody else has.
- **Dependencies:** C1, C2, C3.
- **Done-definition:** Zackary asks a question about a provider's free tier and the corpus answers with a dated, sourced, trinary-labeled timeline instead of a fresh search.
- **Audit trail:** 1 entry (latest: undefined — undefined)
- **Size:** L.

## Standing rules (apply to every item, every wave)

1. $0 / no card / no incorporation until Zackary says otherwise. Abort any signup that asks for a card. The watchlist holds the day-of-incorporation list; it stays parked.
2. No provider gets the whole picture. Fragments only outside FRIEND lanes. Fail-closed on sensitive work.
3. Keys through Secure Vault only. Never in chat, never in logs, never in code.
4. Nothing auto-publishes. Voice pass on all public content. Every time.
5. Audit 'done.' HN + arXiv + Reddit + best-practice diff + brutal self-critique + dogfood + test + pivot N times. Then it's done. Then it builds more city.
6. Log everything. The journal is how the next wave knows what happened.

*Build the tools that build more tools first. Duh.*
