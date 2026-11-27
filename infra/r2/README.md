# infra/r2 — Cloudflare R2 storage lane

The R2 API token is verified working (bucket `cute-city-production` exists).
Scope is **R2 S3-API only** — it can never cover Workers/D1/KV (separate account
token still parked). Credential values live in Secure Vault → env vars on the host.
Nothing in this directory contains a secret.

| File | What it does |
|---|---|
| `rclone.conf.template` | rclone S3 remote for R2; `${VAR}` expanded from env at runtime. Point `RCLONE_CONFIG` at it. |
| `backup.sh` | Weekly encrypted backup: postgres dump + n8n volume + D1 export (optional) + compose `.env` (inside the encrypted archive) → age/gpg → `r2:cute-city-production/backups/<UTC-ts>/`, retention-pruned to 8. |
| `restore.sh` | Destructive restore: `<ts> <postgres\|n8n\|d1\|env\|all> --i-understand-this-destroys-data`. Verifies sha256 manifest before touching anything. |
| `apk-distribution.md` | Plan for hosting the heartbeat APK: public bucket on custom domain, immutable versioned paths, `latest.json` pointer, keystore never on R2. |
| `storage-conventions.md` | Prefix map, lifecycle rules, and the NEVER list (no plaintext secrets, no raw PII/location, ciphertext-only backups). |

**Deploy:** copy this dir to `/opt/tentacle-corp/infra/r2/` on the host, `chmod +x *.sh`,
export the env vars (see `backup.sh` header), and either wire the n8n workflow
`free-stack/n8n/r2-backup.json` (see its sticky note re: the container boundary)
or run `backup.sh` from host cron.

**Encryption choice:** `AGE_RECIPIENTS` (age public key — preferred, no secret on host)
or `BACKUP_PASSPHRASE` (gpg symmetric fallback). The decryption identity/passphrase
stays offline; whoever holds it holds the kingdom — treat accordingly.
