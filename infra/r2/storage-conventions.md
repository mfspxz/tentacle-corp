# R2 asset-storage conventions — Tentacle City

**Bucket:** `cute-city-production` (verified 2026-10-05; token scope: R2 S3-API only).
**Prime directive:** R2 is a stage and a ciphertext vault — never the place of record
for secrets, identity, or raw private data.

## Prefix map

| Prefix | Contents | Visibility | Lifecycle |
|---|---|---|---|
| `backups/<UTC-ts>/` | Encrypted stack backups (`backup.sh` output) | private | keep last 8 (script-pruned) |
| `apk/heartbeat/<ver>/` | Release APKs + `.sha256` + `latest.json` | public (custom domain) | immutable, keep all versions |
| `apk/heartbeat/debug/` | Dev builds (if ever uploaded) | private | delete after 30d |
| `assets/brand/` | Logos, palettes, templates (public artifacts) | public | keep; version by filename |
| `assets/content/` | Published videos/images for embeds | public | keep; version by filename |
| `staging/` | Scratch uploads (migrations, handoffs) | private | 7-day TTL — delete anything older |

Enforce the staging TTL: `rclone delete r2:cute-city-production/staging/ --min-age 7d`
from a weekly cron (or an R2 lifecycle rule via the API when convenient).

## Lifecycle rules

1. **Immutable beats mutable.** Versioned files are never overwritten; only pointer
   files (`latest.json`) mutate, with short cache TTLs.
2. **UTC timestamps, lowercase, no spaces** in object names: `20251006T030000Z`.
3. **One writer per prefix.** `backup.sh` owns `backups/`; the release process owns
   `apk/`; humans own `assets/`. No two processes write the same key.
4. **Verify after write.** `rclone check` post-upload for backups (script does this);
   checksum re-download for APK releases (see `apk-distribution.md`).

## What NEVER goes to R2

Per compartmentation (security-review-2026-10-05.md): **no single provider ever gets
the complete picture.**

- **Plaintext secrets of any kind:** `.env` files, API keys, router keys
  (`ROUTER_KEY`, lane keys), `wrangler` state, Cloudflare tokens, age identities,
  Android signing keystores. (The compose `.env` IS in backups — *inside* the
  encrypted archive. Ciphertext only.)
- **Decryption keys/passphrases** for the backups. They live offline. If the key and
  the ciphertext ever share a provider, the encryption is theater.
- **Raw private data:** heartbeat GPS tracks, lifelog rows, PII. Raw location data
  stays on self-hosted Postgres/SurrealDB. Only *aggregates* (counts, tiles) may
  become public assets, and only deliberately.
- **Anything that reconstructs the whole stack alone.** R2 holds ciphertext backups
  and public artifacts; the keys, the runbooks' secrets, and the live state live
  elsewhere. An R2 compromise must yield: encrypted blobs + public brand assets.

## Cost hygiene (free tier awareness)

R2 free tier: 10 GB storage, 1M Class A / 10M Class B ops per month, zero egress fees.
Stay inside it: backups are small (DB dumps compress well); don't use R2 as a build
cache or log sink; `rclone` with `--fast-list` for listings to keep Class B ops down.
If usage approaches the tier edge, the ToS watcher + weekly review catches it.
