#!/usr/bin/env node
/**
 * scaffold-workflow.mjs — generate a valid n8n workflow JSON skeleton.
 *
 * Usage:
 *   node scaffold-workflow.mjs --name="Price Tracker" [--out=price-tracker.json]
 *                              [--schedule="0 9 * * 1"] [--alert=https://hooks.example.com/x]
 *
 * Produces an INACTIVE workflow: Schedule Trigger → Config (code) →
 * Fetch (HTTP) → Process (code) → Alert (HTTP POST), plus a Sticky Note
 * with setup docs. Follows the conventions of tos-watcher.json:
 * ships inactive, placeholder alert URL, zero-changes = no-op.
 */
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = a.match(/^--([^=]+)=(.*)$/);
    return m ? [m[1], m[2]] : [a.replace(/^--/, ""), true];
  })
);

const name = args.name;
if (!name) {
  console.error('usage: node scaffold-workflow.mjs --name="Price Tracker" [--out=out.json]');
  process.exit(2);
}
const out =
  args.out ||
  name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") + ".json";
const alertUrl = args.alert || "https://alerts.example.com/webhook/freestack";
// --schedule="MIN HOUR * * DOW" (cron) — default Monday 09:00
const [min = "0", hour = "9", , , dow = "1"] = (args.schedule || "0 9 * * 1").split(" ");

const ids = () => randomUUID();
const id = { sched: ids(), config: ids(), fetch: ids(), proc: ids(), alert: ids(), note: ids() };

const wf = {
  name,
  active: false, // ship inactive — activate only after wiring the alert URL
  settings: { executionOrder: "v1", timezone: "America/Vancouver" },
  pinData: {},
  nodes: [
    {
      id: id.sched,
      name: "Schedule Trigger",
      type: "n8n-nodes-base.scheduleTrigger",
      typeVersion: 1.2,
      position: [240, 420],
      parameters: {
        rule: {
          interval: [
            {
              field: "cronExpression",
              cronExpression: `${min} ${hour} * * ${dow}`,
            },
          ],
        },
      },
    },
    {
      id: id.config,
      name: "Config",
      type: "n8n-nodes-base.code",
      typeVersion: 2,
      position: [460, 420],
      parameters: {
        mode: "runOnceForAllItems",
        jsCode: [
          "// CONFIG: edit this array — one item per thing to check.",
          "var items = [",
          "  { name: 'example', url: 'https://example.com/pricing', note: 'what to look for' },",
          "];",
          "return items.map(function (i) { return { json: i }; });",
        ].join("\n"),
      },
    },
    {
      id: id.fetch,
      name: "Fetch",
      type: "n8n-nodes-base.httpRequest",
      typeVersion: 4.2,
      position: [680, 420],
      onError: "continueRegularOutput", // one dead page must not kill the run
      parameters: {
        method: "GET",
        url: "={{ $json.url }}",
        sendHeaders: true,
        headerParameters: {
          parameters: [{ name: "User-Agent", value: "Mozilla/5.0 (compatible; FreeStack-Bot/1.0)" }],
        },
        options: { timeout: 30000 },
      },
    },
    {
      id: id.proc,
      name: "Process",
      type: "n8n-nodes-base.code",
      typeVersion: 2,
      position: [900, 420],
      parameters: {
        mode: "runOnceForAllItems",
        jsCode: [
          "// Process — runs once for all items.",
          "// Return ONLY actionable items. Zero items = no-op (nothing reaches Alert).",
          "var actionable = [];",
          "for (const item of $input.all()) {",
          "  const j = item.json || {};",
          "  if (j.error) {",
          '    actionable.push({ json: { name: j.name, status: "fetch_error", error: String(j.error) } });',
          "    continue;",
          "  }",
          "  // TODO: your comparison / transform logic here.",
          "}",
          "return actionable;",
        ].join("\n"),
      },
    },
    {
      id: id.alert,
      name: "Alert",
      type: "n8n-nodes-base.httpRequest",
      typeVersion: 4.2,
      position: [1120, 420],
      parameters: {
        method: "POST",
        url: alertUrl,
        sendBody: true,
        specifyBody: "json",
        jsonBody:
          "={{ JSON.stringify({ workflow: '" +
          name.replace(/'/g, "\\'") +
          "', status: $json.status, item: $json, detectedAt: new Date().toISOString() }) }}",
        options: { timeout: 15000 },
      },
    },
    {
      id: id.note,
      name: "Sticky Note",
      type: "n8n-nodes-base.stickyNote",
      typeVersion: 1,
      position: [240, 80],
      parameters: {
        color: 4,
        height: 480,
        width: 720,
        content: [
          `## ${name}`,
          ``,
          `Scaffolded by scaffold-workflow.mjs. Ships INACTIVE.`,
          ``,
          `**Flow:** Schedule → Config → Fetch → Process → Alert.`,
          `Zero actionable items = zero items reach Alert = no-op.`,
          ``,
          `**Setup**`,
          `1. Replace the Alert URL (\`${alertUrl}\`) with a real endpoint.`,
          `2. Edit the array in Config.`,
          `3. Implement your comparison logic in Process.`,
          `4. Test with "Execute Workflow", then activate.`,
          ``,
          `**Compartmentation:** this workflow fetches PUBLIC data only.`,
          `No keys, credentials, or internal data ever leave n8n here.`,
        ].join("\n"),
      },
    },
  ],
  connections: {
    "Schedule Trigger": { main: [[{ index: 0, node: "Config", type: "main" }]] },
    Config: { main: [[{ index: 0, node: "Fetch", type: "main" }]] },
    Fetch: { main: [[{ index: 0, node: "Process", type: "main" }]] },
    Process: { main: [[{ index: 0, node: "Alert", type: "main" }]] },
  },
};

await writeFile(out, JSON.stringify(wf));
console.log(`wrote ${out} (${wf.nodes.length} nodes, active=false)`);
console.log("next: set a real Alert URL, edit Config, implement Process, test, activate.");
