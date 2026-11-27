#!/usr/bin/env python3
"""ops-graph bootstrap — create the SQLite operational graph DB and seed the
router/provider/lane inventory from the live router config.

Usage: bootstrap.py [--db PATH] [--seed]
ADD-only discipline: this script creates tables and inserts seed nodes;
it never updates or deletes. Re-running with --seed skips existing ids.
"""
import argparse, json, sqlite3, datetime, os

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_DB = os.path.join(HERE, "ops-graph.db")

LANES = [  # mirrors the edge router's lane registry (v2.1+)
    ("lane-gemini", "lane", "gemini", {"provider": "google", "tier": "keyed"}),
    ("lane-groq", "lane", "groq", {"provider": "groq", "tier": "keyed"}),
    ("lane-mistral", "lane", "mistral", {"provider": "mistral", "tier": "keyed"}),
    ("lane-nvidia", "lane", "nvidia-nim", {"provider": "nvidia", "tier": "keyed"}),
    ("lane-openrouter", "lane", "openrouter", {"provider": "openrouter", "tier": "keyed"}),
    ("lane-deepseek", "lane", "deepseek", {"provider": "deepseek", "tier": "keyed"}),
    ("lane-zai", "lane", "zai", {"provider": "zai", "tier": "keyed-optional"}),
    ("lane-sambanova", "lane", "sambanova", {"provider": "sambanova", "tier": "keyed-optional"}),
    ("lane-pollinations", "lane", "pollinations", {"provider": "pollinations", "tier": "keyless"}),
    ("lane-kilo", "lane", "kilo", {"provider": "kilo", "tier": "keyless"}),
    ("lane-ovh", "lane", "ovhcloud", {"provider": "ovhcloud", "tier": "keyless"}),
    ("lane-llm7", "lane", "llm7", {"provider": "llm7", "tier": "keyless"}),
]
PROVIDERS = [
    ("prov-google", "Google"), ("prov-groq", "Groq"), ("prov-mistral", "Mistral"),
    ("prov-nvidia", "NVIDIA"), ("prov-openrouter", "OpenRouter"),
    ("prov-deepseek", "DeepSeek"), ("prov-zai", "ZAI"), ("prov-sambanova", "SambaNova"),
    ("prov-pollinations", "Pollinations"), ("prov-kilo", "Kilo"), ("prov-ovh", "OVHcloud"),
    ("prov-llm7", "LLM7"),
]
FAILOVER = [  # priority chain (must match router config; graph is the record)
    ("lane-gemini", "lane-groq", 1), ("lane-groq", "lane-mistral", 2),
    ("lane-mistral", "lane-nvidia", 3), ("lane-nvidia", "lane-openrouter", 4),
    ("lane-openrouter", "lane-deepseek", 5), ("lane-deepseek", "lane-zai", 6),
    ("lane-zai", "lane-sambanova", 7), ("lane-sambanova", "lane-pollinations", 8),
    ("lane-pollinations", "lane-kilo", 9), ("lane-kilo", "lane-ovh", 10),
    ("lane-ovh", "lane-llm7", 11),
]
PAGES = [  # ToS watcher pages (B5) as graph nodes
    ("page-google-pricing", "https://ai.google.dev/pricing"),
    ("page-groq-pricing", "https://groq.com/pricing"),
    ("page-mistral-pricing", "https://mistral.ai/pricing"),
    ("page-nvidia-terms", "https://build.nvidia.com/terms"),
    ("page-cf-workers-pricing", "https://developers.cloudflare.com/workers/platform/pricing/"),
    ("page-supabase-pricing", "https://supabase.com/pricing"),
    ("page-neon-pricing", "https://neon.com/pricing"),
    ("page-gha-billing", "https://docs.github.com/en/billing/managing-billing-for-github-actions"),
    ("page-n8n-pricing", "https://n8n.io/pricing/"),
    ("page-openrouter-docs", "https://openrouter.ai/docs"),
    ("page-cohere-pricing", "https://cohere.com/pricing"),
    ("page-brevo-pricing", "https://www.brevo.com/pricing/"),
]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default=DEFAULT_DB)
    ap.add_argument("--seed", action="store_true")
    a = ap.parse_args()
    now = datetime.datetime.now(datetime.timezone.utc).isoformat()
    con = sqlite3.connect(a.db)
    con.executescript(open(os.path.join(HERE, "schema.sql")).read())

    def node(i, kind, label, attrs):
        con.execute(
            "INSERT OR IGNORE INTO top_nodes(id,kind,label,attrs_json,created_at) VALUES(?,?,?,?,?)",
            (i, kind, label, json.dumps(attrs), now))

    def edge(i, src, dst, kind, props, verdict, prov):
        con.execute(
            """INSERT OR IGNORE INTO top_edges
               (id,src,dst,kind,valid_from,valid_to,created_at,expired_at,provenance_json,props_json,verdict)
               VALUES(?,?,?,?,NULL,NULL,?,NULL,?,?,?)""",
            (i, src, dst, kind, now, json.dumps(prov), json.dumps(props), verdict))

    if a.seed:
        node("router-1", "router", "tentacle-ai-router (cloudflare)",
             {"deployment": "cloudflare-worker", "url": "https://ai-router.cutecity.workers.dev"})
        prov = {"source": "ops-graph bootstrap", "actor": "subagent:city-1-c",
                "refs": ["~/workspace/tentacle-corp/graph-schema.md"]}
        for pid, label in PROVIDERS:
            node(pid, "provider", label, {})
        for lid, kind, label, attrs in LANES:
            node(lid, kind, label, attrs)
            edge(f"serves-{lid}", "prov-" + attrs["provider"], lid, "SERVES",
                 {}, "proven", prov)
        for n, (s, d, pri) in enumerate(FAILOVER):
            edge(f"failover-{n:02d}", s, d, "FAILOVER_TO",
                 {"priority": pri}, "proven", prov)
        for pid, url in PAGES:
            node(pid, "page", url, {"url": url})
    con.commit()
    nodes = con.execute("SELECT COUNT(*) FROM top_nodes").fetchone()[0]
    edges = con.execute("SELECT COUNT(*) FROM top_edges").fetchone()[0]
    print(f"db={a.db} nodes={nodes} edges={edges}")
    con.close()


if __name__ == "__main__":
    main()
