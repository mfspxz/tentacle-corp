# E1 — The City OS: multi-agent orchestration layer
v2026-10-06 · status: SPEC + skeleton (full build starts when Tiers 0-3 are green and boring)

## What
Lucidota as dispatcher: worker waves running 24/7 against the ai-router,
coordinated through n8n + the build journal, with the audit kit as QA.
The Geppetto loop becomes infrastructure instead of a session.

## Architecture (95/5: deterministic DAG, AI only at judgment points)
```
cron (every 30 min) ──> wave-runner.sh
  1. read DAG next-todo (tentacle-build-order.dag.json, status=todo, deps met)
  2. append wave-start to journal (free-stack/hour-log-YYYY-MM-DD.md)
  3. dispatch: build prompt -> dogfood-call.sh (router) -> capture output
  4. artifact lands in workspace; run audit-kit run-kit.sh (mechanical)
  5. append wave-end + audit line to journal
  6. update DAG node status
```
Deterministic: steps 1,2,4,5,6 are scripts. AI judgment: step 3 (the build
itself) and any audit-kit RED-TEAM judgment call. Fail-closed: a wave that
errors leaves the DAG node `todo` and logs the failure — never marks done.

## Done-definition (from BUILD-ORDER)
A full build wave (research → build → audit → pivot) executes with zero human
prompts and its output passes the audit kit. Then it does it again the next day.

## Anti-patterns (explicit)
- No agent armies: ONE wave at a time (token triage). Parallelism comes from
  cron cadence, not concurrent agents.
- No auto-publish: waves build and stage; public content still needs the
  voice-pass gate.
- No unbounded loops: each wave has a 55-min hard timeout; the cron is the loop.

## Skeleton
tools/wave-runner.sh implements steps 1,2,4,5,6. Step 3 is the dispatch —
tonight it stages the prompt and logs "dispatch: manual (Tier 4 not green)";
when Tier 3 goes boring, step 3 becomes the router call.
