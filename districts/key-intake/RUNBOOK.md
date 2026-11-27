# B1 — Key acquisition + vault intake automation
v1 · 2026-10-06 · workstream CITY-1 · DAG item: B1 · status: in_play

## Division of labor (standing)
- **Zackary (human):** acquires the keys per `~/workspace/free-stack/key-acquisition-2026-10-05.md`
  (~75–90 min, all no-card) and hands them to main chat via Secure Vault.
- **This district:** the intake side. One command — vault bundle in, lanes verified.

## The command
`key-intake.sh` (this district):
1. Reads the vault bundle from stdin (never argv, never a file — stdin is not
   visible in `ps`; nothing is persisted to disk).
2. For each key: `wrangler secret put <ENV_NAME> --name tentacle-ai-router`
   (via the Cloudflare skill's `set-secret.py`, vault auth).
3. Verifies each lane with a live test prompt through the router.
4. Prints: lanes verified (>=6 keyed lanes @ 200 = DONE per DAG), failures by name.

## Mapping (vault field → worker secret → lane)
| vault field | worker secret | lane |
|---|---|---|
| gemini | GEMINI_KEY | gemini |
| groq | GROQ_KEY | groq |
| mistral | MISTRAL_KEY | mistral |
| nvidia | NVIDIA_KEY | nvidia |
| openrouter | OPENROUTER_KEY | openrouter |
| deepseek | DEEPSEEK_KEY | deepseek |
| zai | ZAI_KEY | zai (optional) |
| sambanova | SAMBANOVA_KEY | sambanova (optional, keep only if no-card signup holds) |

Bundle format (stdin): `NAME=value` lines, `#` comments allowed.
`key-intake.sh --dry-run` prints the plan without touching anything.

## Status
Script scaffolded. Blocked on the human half: Zackary's key acquisition
via Secure Vault (main chat's lane). Nothing to verify until keys land.
