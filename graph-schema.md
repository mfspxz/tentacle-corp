# TENTACLE OPERATIONAL GRAPH - temporal property-graph schema
v1 - 2026-10-05 - G2-B

Decision D1 (graph-recalibration PLAN): ONE temporal property-graph schema everywhere.
This file ports the lifelog bi-temporal pattern (lifelog-temporal-schema.sql,
Graphiti 0.30.0 lineage) to tentacle OPERATIONAL data: the AI router's
lane-health/failover event stream and the ToS-watcher's findings stream.

Why a graph, not log tables: the router's lane order IS a graph (PLAN D5 -
lanes as nodes, FAILOVER_TO edges with priority; drill results update edge
weights). ToS findings are claims about pages that get triaged, contradicted,
and re-verified over time. Both are time-travel queries ("what did we believe
about lane X on Tuesday?"), which is exactly what bi-temporal edges are for.

## Conventions (inherited from the lifelog DDL)

- Bi-temporal edges: valid_from/valid_to = valid time (when the fact was true
  in the world); created_at/expired_at = transaction time (when the edge
  entered/died in the graph). expired_at = NULL means live.
- ADD-only (D2): never UPDATE/DELETE rows. Supersede = write a new edge, set
  valid_to/expired_at on the old one. (The single allowed UPDATE is setting
  those two close-out fields - history stays.)
- verdict is first-class: proven | disproven | unknown on every edge, not
  metadata. Unknowns stay unknown instead of becoming fake facts.
- provenance_json: {source, actor, device, chat, refs[]} - same shape as lifelog.
- Read-time rule: recency-wins. When live edges disagree, latest created_at
  wins unless its verdict is disproven. No write-time contradiction resolution.
- One deliberate extension: lifelog edges have no property bag. Tentacle edges
  add props_json - lane priority, latency, hashes are first-class queryable
  data, not provenance notes. Documented here, not hidden.

## Node kinds

kind=router: a router deployment (Worker or local stub). attrs: deployment, url, version.
kind=lane: one AI lane. attrs: provider, tier (keyed|keyless), model, trust_class.
kind=provider: the vendor behind lane(s). attrs: hq, training_policy.
kind=check: episodic - one observation run. attrs: run_id, kind (drill|heartbeat|tos-scan), duration_ms.
kind=page: a watched ToS/pricing page. attrs: url, provider.
kind=episode: a source document (audit report, alert payload, wave log). attrs: path_or_ref.

## Edge kinds

SERVES (provider -> lane): provider backs this lane. verdict proven = confirmed.
FAILOVER_TO (lane -> lane): failover order, try src then dst. props: {priority, conditions}. verdict proven = current order.
HEALTH (check -> lane): lane health observation. props: {latency_ms, http_status, model, attempts}. verdict: proven = healthy, disproven = down/degraded, unknown = inconclusive.
SERVED (check -> lane): a request was served by this lane (failover evidence). props: {attempt_n, hedged, winner}. verdict proven.
HASHED (check -> page): page fetched + hashed. props: {sha256, bytes, fetch_ms}. verdict: proven = fetch ok, disproven = fetch failed.
CHANGED (check -> page): content differs from baseline. props: {old_hash, new_hash}. verdict proven = change is real.
TRIAGED (episode -> page): assessment of a CHANGED finding. props: {changed_edge_id}. verdict: proven = material ToS change (act), disproven = false positive (cosmetic churn), unknown = needs review.
ASSERTS (episode -> edge): provenance primitive (lifelog convention): this source claims this edge; asserted edge id in provenance_json.refs[].

### The failover graph (D5)
The router's lane order lives here, not just in code. FAILOVER_TO edges chain
lane to lane with priority in props. Reprioritization (e.g. SambaNova delisted
at signup so the lane drops) = supersede the old edges, write new ones. Drill
results update edge weights: a drill that finds Groq flaky writes a new
FAILOVER_TO edge with adjusted priority and provenance {source: failover-drill,
refs: [check-id]}. The router config is then renderable from the graph - code
and graph cannot drift because the graph is the record of what the code does.

### Bi-temporal semantics per stream
- Router health: every drill/heartbeat run = one check node + one HEALTH edge
  per lane probed. Observation instant: valid_from = run ts (valid_to = NULL
  while it is the latest belief). Lane flips state -> new edge supersedes the
  old. Current health = live HEALTH edges, latest created_at per lane.
- ToS watcher: every scan = check node + HASHED edges (append-only hash history,
  never summarized away). Hash differs from baseline -> CHANGED edge (verdict
  proven: the bytes really changed). Triage writes TRIAGED with the materiality
  verdict. A CHANGED later judged cosmetic gets TRIAGED {verdict: disproven} -
  the alarm stays in history, the belief updates at read time. This is the
  trinary discipline paying off: the graph distinguishes "page changed" (proven)
  from "change matters" (triaged).

## SQLite DDL (ships first - current stores are SQLite)

CREATE TABLE top_nodes (
  id          TEXT PRIMARY KEY,
  kind        TEXT NOT NULL CHECK (kind IN ('router','lane','provider','check','page','episode')),
  label       TEXT NOT NULL,
  attrs_json  TEXT NOT NULL DEFAULT '{}',
  created_at  TEXT NOT NULL
);
CREATE INDEX idx_top_nodes_kind  ON top_nodes(kind);
CREATE INDEX idx_top_nodes_label ON top_nodes(label);

CREATE TABLE top_edges (
  id              TEXT PRIMARY KEY,
  src             TEXT NOT NULL REFERENCES top_nodes(id),
  dst             TEXT NOT NULL REFERENCES top_nodes(id),
  kind            TEXT NOT NULL,
  valid_from      TEXT,
  valid_to        TEXT,
  created_at      TEXT NOT NULL,
  expired_at      TEXT,
  provenance_json TEXT NOT NULL DEFAULT '{}',
  props_json      TEXT NOT NULL DEFAULT '{}',
  confidence      REAL CHECK (confidence IS NULL OR (confidence >= 0.0 AND confidence <= 1.0)),
  verdict         TEXT NOT NULL DEFAULT 'unknown'
                       CHECK (verdict IN ('proven','disproven','unknown'))
);
CREATE INDEX idx_top_edges_src          ON top_edges(src);
CREATE INDEX idx_top_edges_dst          ON top_edges(dst);
CREATE INDEX idx_top_edges_kind         ON top_edges(kind);
CREATE INDEX idx_top_edges_valid_window ON top_edges(valid_from, valid_to);
CREATE INDEX idx_top_edges_verdict      ON top_edges(verdict);
CREATE INDEX idx_top_edges_txn          ON top_edges(created_at, expired_at);

## Seed: the 11 router lanes (illustrative)

Router node: ('router-worker-1','router','ai-router (cloudflare)',
  '{"deployment":"cloudflare-worker","version":"g1-a"}','2026-10-05T20:00:00Z').
Keyed lanes: lane-gemini, lane-groq, lane-mistral, lane-zai, lane-nim,
  lane-openrouter, lane-sambanova.
Keyless lanes: lane-pollinations, lane-kilo, lane-ovh, lane-llm7.
Failover chain: FAILOVER_TO edges lane-gemini -> lane-groq (priority 1->2), etc.
SambaNova chain edge props: {"priority":7,"conditions":"skipped when
  SAMBANOVA_KEY absent; free tier DISPUTED 2026-09-23"}.

## Example queries

Q1. Current lane health - latest live HEALTH edge per lane:
  SELECT l.label, e.verdict, e.props_json, e.created_at
  FROM top_edges e JOIN top_nodes l ON l.id = e.dst
  WHERE e.kind='HEALTH' AND e.expired_at IS NULL
    AND e.created_at = (SELECT MAX(created_at) FROM top_edges
                        WHERE kind='HEALTH' AND dst=e.dst AND expired_at IS NULL);

Q2. Failover order valid at time T (time-travel the lane chain):
  SELECT s.label AS from_lane, d.label AS to_lane, e.props_json
  FROM top_edges e
  JOIN top_nodes s ON s.id=e.src JOIN top_nodes d ON d.id=e.dst
  WHERE e.kind='FAILOVER_TO' AND e.expired_at IS NULL
    AND (e.valid_from IS NULL OR e.valid_from <= 'T')
    AND (e.valid_to   IS NULL OR e.valid_to   >  'T')
  ORDER BY json_extract(e.props_json,'$.priority');

Q3. 7-day lane reliability (proven HEALTH fraction per lane):
  SELECT l.label,
    SUM(CASE WHEN e.verdict='proven' THEN 1 ELSE 0 END)*1.0/COUNT(*) AS reliability,
    COUNT(*) AS probes
  FROM top_edges e JOIN top_nodes l ON l.id=e.dst
  WHERE e.kind='HEALTH' AND e.created_at >= datetime('now','-7 days')
  GROUP BY l.label ORDER BY reliability;

Q4. ToS change timeline for a provider, with triage verdicts:
  SELECT p.label AS page, c.kind AS finding, c.verdict, c.created_at,
         t.verdict AS triage, c.props_json
  FROM top_edges c JOIN top_nodes p ON p.id=c.dst
  LEFT JOIN top_edges t ON t.kind='TRIAGED' AND t.dst=c.dst AND t.expired_at IS NULL
  WHERE c.kind='CHANGED' AND c.expired_at IS NULL
  ORDER BY c.created_at DESC;

Q5. What did we believe about lane X at time T (two-axis time travel):
  same pattern as lifelog EXAMPLE QUERY 2 - created_at<=T, expired_at>T,
  valid_from<=T, valid_to>T on HEALTH edges for dst='lane-X'.

## SurrealQL port sketch (Rust/SurrealDB 3.3 endgame, D3)

DEFINE TABLE top_node SCHEMAFULL;
DEFINE FIELD kind ON top_node TYPE string
  ASSERT $value IN ['router','lane','provider','check','page','episode'];
DEFINE FIELD label ON top_node TYPE string;
DEFINE FIELD attrs_json ON top_node TYPE object DEFAULT {};
DEFINE FIELD created_at ON top_node TYPE datetime;

DEFINE TABLE top_edge SCHEMAFULL;
DEFINE FIELD in ON top_edge TYPE record<top_node>;
DEFINE FIELD out ON top_edge TYPE record<top_node>;
DEFINE FIELD kind ON top_edge TYPE string;
DEFINE FIELD valid_from ON top_edge TYPE option<datetime>;
DEFINE FIELD valid_to ON top_edge TYPE option<datetime>;
DEFINE FIELD created_at ON top_edge TYPE datetime;
DEFINE FIELD expired_at ON top_edge TYPE option<datetime>;
DEFINE FIELD provenance_json ON top_edge TYPE object DEFAULT {};
DEFINE FIELD props_json ON top_edge TYPE object DEFAULT {};
DEFINE FIELD confidence ON top_edge TYPE option<float>;
DEFINE FIELD verdict ON top_edge TYPE string DEFAULT 'unknown'
  ASSERT $value IN ['proven','disproven','unknown'];

Traversal replaces JOINs; SurrealDB ISO GQL endpoint covers text-to-GQL (D6).

## Writers (who creates these edges)

failover-drill (GHA): check + HEALTH per lane + SERVED on failover. On schedule + manual.
heartbeat (n8n): check + HEALTH per lane. Every 5 min.
tos-watcher (n8n): check + HASHED per page, CHANGED on diff. Weekly.
wave agent (triage): TRIAGED per CHANGED finding. As findings land.
wave agent (reprioritize): supersede FAILOVER_TO. When drills justify it.

Self-hosted SurrealDB (per Zackary 2026-10-05: "Surrealdb self hosted on
CloudFlare would be nice") is the target home for this graph; SQLite DDL above
is the ship-first store. SurrealDB on Cloudflare Workers = the Workers binding
story (D3 eval item) - tracked, not assumed.
