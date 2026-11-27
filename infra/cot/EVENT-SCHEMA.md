# CoT — the canonical event language of Cute Tentacle Cloud City
v1 · 2026-10-05 · `subagent:cot-architect`

Cursor on Target (CoT) is a US-government standard event schema (MITRE docs,
ATAK ecosystem). The schema is freely implementable — we implement the schema,
we do NOT copy ATAK-CIV application code (GPLv3). Every stream in the city
speaks this one envelope: heartbeat positions, lifelog visits, entity-graph
changes, build/audit events, geofence alerts.

## 1. The envelope (JSON)

Our wire format is JSON, field-for-field mappable to CoT 2.0 XML (mapping in
§8 — a future ATAK interop or `FreeTAKServer` bridge serializes without loss).

```json
{
  "version": "2.0",
  "uid": "odin:position:pixel8:42:7",
  "type": "a-f-G",
  "how": "m-g",
  "time": "2026-10-06T03:00:00Z",
  "start": "2026-10-06T03:00:00Z",
  "stale": "2026-10-06T03:10:00Z",
  "point": { "lat": 49.2827, "lon": -123.1207, "hae": null, "ce": 8.5, "le": 8.5 },
  "detail": { "odin:kind": "position", "odin:device": "pixel8" },
  "meta": { "source": "heartbeat", "received_ts": "2026-10-06T03:00:04Z" }
}
```

### Field semantics — required vs optional

| Field | Req | Semantics |
|---|---|---|
| `version` | req | CoT version. Always `"2.0"` today. |
| `uid` | req | Writer-owned unique event id. Grammar: `odin:{kind}:{source}:{key…}` — segments lowercase `[a-z0-9._:-]`, no spaces. The server dedupes on `uid`: re-ingest is a no-op, never a fork. Uniqueness is the writer's contract. |
| `type` | req | CoT type string, e.g. `a-f-G`. Taxonomy in §3. |
| `how` | opt | How the observation was produced. `m-g` = GPS fix (standard). `m-c` = machine-computed/derived — OUR extension, documented here, for lifelog-matcher / graph-writer / wave-agent output. `h-g-i-g-o` = human input (standard) for Zackary-entered waypoints. `null` = unstated; never invent a `how` that lies about provenance. |
| `time` | req | Observation/event time, UTC ISO-8601. When the thing happened in the world. |
| `start` | req | Validity start. Defaults to `time` when the writer omits it. |
| `stale` | opt | Stale-after: the instant this event stops being *current* and becomes *last-known-good*. `null` = unstated. See §5 — the whole freshness/geofence model keys off this one field. |
| `point` | opt | `{lat, lon, hae, ce, le}`. `lat`/`lon` required when present (finite, valid ranges). `hae` = height above ellipsoid (m). `ce`/`le` = circular/linear error (m). `null` field = unknown, never zero-as-unknown. `point: null` = the event has no geography (build/audit/logical entity events). |
| `detail` | opt | Writer payload object, ≤64KB. Keys under the `odin:` namespace are RESERVED (registry in §4) — writers must not invent new `odin:` keys without documenting them here. Non-`odin:` keys are writer-private. |
| `meta` | opt | Server-added on read: `{source, received_ts}`. JSON-only extension — dropped in XML serialization. Writers submit `source` at ingest; the read path echoes it here. |

## 2. The `odin:` detail registry (reserved — do not freestyle)

| Key | Used by | Meaning |
|---|---|---|
| `odin:kind` | all | `position` \| `visit` \| `entity-node` \| `entity-edge` \| `build` \| `audit` \| `alert` \| `stale` |
| `odin:verdict` | entity, audit | trinary: `proven` \| `disproven` \| `unknown`. First-class, never metadata. |
| `odin:source` | all | writer stream: `heartbeat` \| `lifelog` \| `graph` \| `wave` \| `geofence` \| `router` |
| `odin:device` | position, visit, alert | device id, e.g. `pixel8` |
| `odin:batch_index`, `odin:point_index` | position | provenance into the Merkle-chained `heartbeat_log` |
| `odin:batch_root` | position-derived | the Merkle root covering this point (integrity link) |
| `odin:visit_id`, `odin:place_label`, `odin:dwell_s` | visit | lifelog visit identity + label + dwell seconds |
| `odin:node_id`, `odin:node_kind` | entity-node | graph node identity |
| `odin:edge_id`, `odin:edge_kind`, `odin:src`, `odin:dst` | entity-edge | graph edge identity + endpoints |
| `odin:prev_uid` | entity, audit | supersession link — the `uid` this event supersedes. ADD-only at the event level, mirroring the graph's ADD-only discipline. |
| `odin:service`, `odin:version`, `odin:deployment` | build | what was deployed, which version, where |
| `odin:wave`, `odin:run_id` | build, audit | wave number / run that produced the event |
| `odin:geofence` | alert | fence name for enter/exit alerts |
| `odin:alert_kind` | alert | `geofence-enter` \| `geofence-exit` \| `stale` |
| `odin:refs` | audit | array of edge/claim ids this verdict rests on |

## 3. Event taxonomy — the whole city in one table

CoT type strings follow the standard `a-f-G` grammar (message-affiliation-dimension,
extended with category codes). Where the military taxonomy has no honest fit for a
*logical* event, we use `a-u-G` (affiliation unknown, ground) as the documented
logical-event carrier — it is a schema slot, not a military claim.

| Kind | `type` | `how` | point | uid shape | Notes |
|---|---|---|---|---|---|
| position | `a-f-G` | `m-g` | required | `odin:position:{device}:{batch}:{idx}` | friendly ground, GPS. Materialized at read time from `heartbeat_points` — zero write cost. |
| visit | `a-f-G-U-C-I` | `m-c` | required | `odin:visit:{device}:{visit_id}` | friendly ground unit, civilian installation — the standard's "a place" slot. `how=m-c`: derived by the lifelog matcher from the track. |
| entity-node | `a-u-G` | `m-c` | optional | `odin:entity-node:{node_id}:{created_at}` | node created/updated; `odin:verdict` carries proven/disproven/unknown; `odin:prev_uid` on supersede. |
| entity-edge | `a-u-G` | `m-c` | optional | `odin:edge:{edge_id}:{created_at}` | edge asserted/closed; bi-temporal `valid_from/valid_to` maps to `start`/`stale`. |
| build | `a-u-G` | `m-c` | omitted | `odin:build:{service}:{version}` | deploy / wave completion. |
| audit | `a-u-G` | `m-c` | omitted | `odin:audit:{run_id}:{seq}` | verdict events; `odin:verdict` + `odin:refs`. |
| alert | `a-f-G` | `m-c` | required for geo alerts | `odin:alert:{alert_kind}:{device}:{ts}` | geofence enter/exit, stale-device. See §5. |

Standard-fit vs extension, honestly labeled: `a-f-G`, `m-g`, `h-g-i-g-o`,
`a-f-G-U-C-I` are standard slots used as intended. `a-u-G`-as-logical-carrier
and `how=m-c` are OUR extensions, documented here — any future ATAK interop
must map them explicitly, never silently.

## 4. Integrity: what CoT is and is not

- The `heartbeat_log` Merkle chain stays the **integrity layer** ("can't lie,
  can't hide"). CoT is the **interchange layer** — events are NOT hash-chained.
- Position events carry `odin:batch_index` (+ `odin:batch_root` when the reader
  wants it) so any CoT position can be traced back into the chained log and
  handshake-verified. The trail is: CoT event → batch → Merkle proof.
- Never claim a CoT event is tamper-evident. It is a language, not a ledger.

## 5. `stale` semantics — the freshness model (load-bearing)

One field, three rules, everything else falls out:

1. **Position events go stale 10 minutes after `time`.** This matches ODIN's
   existing ">10min = desaturate" rule — the map can compute freshness
   client-side from `stale` with no server help: fresh = `now < stale`,
   last-known-good = `now >= stale`.
2. **Geofence evaluation runs ONLY on fresh events.** Enter/exit is computed
   from a fresh position against the previous fresh position. A gap (no event
   before the old one went stale) does NOT synthesize an enter/exit — it emits
   a `stale` alert instead (kind `stale`, point = last known position). No
   phantom crossings, ever.
3. **Entity edges use `stale` as `valid_to`.** A belief superseded at T gets its
   replacement event with `start=T` and the old event's logical close is
   readable as its `stale`. Bi-temporal time travel works directly on the event
   stream: belief-at-T = event with `start <= T < stale` (or `stale` null).

## 6. Writers — who emits what

| Writer | Events | Endpoint |
|---|---|---|
| heartbeat read path (server) | `position` — materialized at read time, zero writes | `GET /positions?format=cot` |
| lifelog matcher (future) | `visit` | `POST /events` |
| entity-graph writer (future) | `entity-node`, `entity-edge` | `POST /events` |
| wave agent | `build`, `audit` | `POST /events` |
| geofence evaluator (future) | `alert` | `POST /events` |
| APK (optional, future) | `position` natively — see §9 | `POST /events` |

D1 write budget note: positions are deliberately NOT written as events —
a 60s sync cadence as event writes would 10x D1 write volume against the
100k/day free tier. Read-time materialization is the design, not a shortcut.

## 7. Readers — ODIN consumption paths

| ODIN layer | Query | Renders |
|---|---|---|
| LIVE | `GET /positions?format=cot&latest=1` | pulsing marker per device at `event.point`; stale devices desaturate via `now >= event.stale` |
| TIME (replay) | `GET /positions?format=cot&device=X&since=A&until=B` | teal trail + scrubber from ordered events |
| LIFELOG (future) | `GET /events?type=a-f-G-U-C-I&since=…` | visit markers; `odin:dwell_s` sizes the glyph |
| ENTITIES (future) | `GET /events?type_prefix=a-u-G&source=graph&since=…` | overlays colored by `odin:verdict` (proven teal / disproven rust / unknown concrete) |
| CITY STATUS (future) | `GET /events?type_prefix=a-u-G&source=wave&limit=20` | build/audit feed |

All read endpoints are secret-gated (`x-heartbeat-secret`), fail-closed, same
as every other heartbeat route. No public surface.

## 8. CoT 2.0 XML mapping (for future ATAK interop)

```xml
<event version="2.0" uid="{uid}" type="{type}" how="{how}"
       time="{time}" start="{start}" stale="{stale}">
  <point lat="{lat}" lon="{lon}" hae="{hae}" ce="{ce}" le="{le}"/>
  <detail>
    <odin:kind>position</odin:kind>
    ...
  </detail>
</event>
```

Rules: omit attributes whose value is null (never emit empty strings);
`meta` is JSON-only and dropped; `detail` keys become child elements of
`<detail>`; `odin:` keys keep their prefix (mirrors the GPX `odin:`
extension-namespace convention from the benchmark). No XML serializer ships
yet — JSON is the wire format today; this mapping is the contract a future
serializer must honor.

## 9. APK option: emitting CoT natively

The APK does NOT have to change — the server translates (`/positions?format=cot`).
If the APK ever emits CoT natively (v2+), the contract is:

- `POST /events` with `{events: [{version:"2.0", uid:"odin:position:{device}:{client_batch_id}:{i}", type:"a-f-G", how:"m-g", time, start:time, point:{lat,lon,hae,ce,le}, detail:{"odin:kind":"position","odin:device":device}}]}`.
- The Merkle `/ingest` path stays as-is regardless — it is the integrity layer.
  A native-CoT APK would dual-write: `/ingest` for the chain, `/events` for
  interchange. Or keep single-write to `/ingest` and let the server materialize.
  Recommendation: keep single-write. The translation is cheap and the chain
  stays the single source of truth.
