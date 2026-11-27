# G2 — The Audit Kit: reusable 'you think you're done' checklist
v1 · 2026-10-06 · workstream CITY-1
BUILD-ORDER item: G2 · status: in_play

Canonical location: `~/workspace/tentacle-corp/districts/audit-kit/`
(BRIDGE: `~/workspace/free-stack/audit-kit` is a symlink to this directory —
BUILD-ORDER.md says the kit lives at free-stack/audit-kit; both paths resolve.)

## The gate

No artifact is **done** until it passes this kit. The kit is mechanical first,
judgment second. If the kit cannot find flaws in real work, the kit is broken.

## Phase 0 — Static audit (deterministic, run `audit-static.sh <target>`)
1. **Auth-literal scan** — no hardcoded credentials: `Bearer <token-ish>`,
   `sk-`, `xoxb-`, `ghp_`, `AKIA`, raw 32+ char hex/base64 that isn't a test fixture.
2. **Secret-shaped strings** — `*_KEY = "..."`, `password = "..."` outside
   `env.`/`process.env` reads.
3. **TODO/FIXME/HACK/XXX** — every hit is either fixed or moved to a tracked
   item before done.
4. **Fail-closed defaults** — every auth gate has an explicit deny path;
   no bare `catch {}` swallowing auth errors.
5. **Failover semantics** — 401/403 (auth) must NOT be retried as transient;
   429 must backoff; 5xx may retry with a bound.
6. **Body caps** — any request/response body parsing has an explicit size cap.
7. **Abort handling** — async loops, SSE streams, and retries honor abort signals.
8. **`eval`/`Function(`/`child_process`** — flagged, justified or removed.
9. **Plain-HTTP URLs** — `http://` literals to external hosts are flagged
   (localhost exempt).

## Phase 1 — Research diff (judgment, prompt pack in `prompt-pack/`)
1. HN search (site:hackernews via search) — what breaks in prod for this shape.
2. arXiv — any paper that falsifies an assumption in the design.
3. Reddit — operator war stories for this tech.
4. Best-practice diff — the artifact's README claims vs current provider docs.

## Phase 2 — Red team (`prompt-pack/05-red-team.md`)
One attacker session. Must produce >=1 concrete exploit path or a written
argument why the surface is minimal. "It looks fine" is not an output.

## Phase 3 — Dogfood
The artifact gets used for its real purpose on a non-toy input. Record what
broke. If nothing broke, the input was a toy — pick a harder one.

## Phase 4 — Test
Harness green on the real artifact, not a copy. `node --check` at minimum,
real suite where one exists.

## Phase 5 — Pivot decision (`prompt-pack/07-pivot.md`)
Brutal self-critique → keep / fix / pivot / kill. Written, not vibes.
Every pivot gets a ledger entry.

## Phase 6 — Evidence
REPORT-TEMPLATE.md filled, audit_trail appended to the DAG node,
ledger entry written. Done-definition re-checked verbatim.
