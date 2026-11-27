# Heartbeat APK distribution via R2

**Status:** plan (2026-10-05). Bucket `cute-city-production` verified; R2 token is S3-API scope only.

## Decision: PRIVATE bucket, presigned URLs only (privacy directive 2026-10-05)

R2 buckets are private by default and **stay that way** — Zackary's directive: everything
tentacle deploys is private (Zackary + Lucidota only). No public buckets, no public
`r2.dev` links, no custom-domain public serving.

- The APK contains zero secrets (audit every release build: no API keys, no tokens baked
  in), but distribution is still gated — obscurity of the download URL is part of the posture.
- **Presigned URLs, time-limited** (e.g. 15 minutes), minted by a tiny Worker (or locally via
  `aws s3 presign` against the R2 S3 endpoint) and handed to the installer out-of-band.
- Versioned immutable paths stay (never overwrite a release), but every read goes through
  a fresh presigned URL. `latest.json` lives in the private bucket too — resolve it with a
  presigned URL, never a public one.

## Layout (immutable — never overwrite a versioned file)

```
apk/
  heartbeat/
    1.2.3/
      heartbeat-1.2.3.apk
      heartbeat-1.2.3.apk.sha256
    1.2.4/
      heartbeat-1.2.4.apk
      heartbeat-1.2.4.apk.sha256
    latest.json            # ONLY mutable pointer: {"version":"1.2.4","path":"apk/heartbeat/1.2.4/heartbeat-1.2.4.apk","sha256":"…","minSdk":34,"releasedAt":"…"}
```

Consumers (phone, CI, docs) resolve `latest.json` → download → verify sha256 → install.
Rollback = point `latest.json` at the previous version (the old files are still there).

## Publish procedure (per release)

```bash
export R2_ACCOUNT_ID=… R2_ACCESS_KEY_ID=… R2_SECRET_ACCESS_KEY=…
export RCLONE_CONFIG=/opt/tentacle-corp/infra/r2/rclone.conf.template
V=1.2.3
sha256sum heartbeat-$V.apk | awk '{print $1}' > heartbeat-$V.apk.sha256
rclone copyto heartbeat-$V.apk           r2:cute-city-production/apk/heartbeat/$V/heartbeat-$V.apk \
  --header "Content-Type: application/vnd.android.package-archive" \
  --header "Cache-Control: public, max-age=31536000, immutable"
rclone copyto heartbeat-$V.apk.sha256   r2:cute-city-production/apk/heartbeat/$V/heartbeat-$V.apk.sha256 \
  --header "Content-Type: text/plain" --header "Cache-Control: public, max-age=31536000, immutable"
# update latest.json locally, verify it, then upload (short cache: it is the mutable pointer)
rclone copyto latest.json r2:cute-city-production/apk/heartbeat/latest.json \
  --header "Content-Type: application/json" --header "Cache-Control: public, max-age=300"
# sanity: download latest.json + apk back and re-verify the checksum
```

Also run `apksigner verify --print-certs` on the artifact before upload and record the
certificate fingerprint in the release notes (first-install trust anchor).

## What NEVER goes here

- The **release signing keystore** and its passwords — offline only, never on R2,
  never in the repo, never in the same bucket as the APKs.
- Debug builds with dev endpoints/keys → private prefix `apk/heartbeat/debug/` (not
  public) or don't upload them at all.
- Anything that isn't a public install artifact. R2 public prefixes are a stage,
  not a vault (see `storage-conventions.md`).
