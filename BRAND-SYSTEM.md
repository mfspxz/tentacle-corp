# CTCC BRAND SYSTEM — "Neon Cross Riff"
v1 · 2026-10-05 · Child of the creative brief (`brief-2026-10-05.md`). Anchored on the chosen logo: **Neon Cross Riff** — pink neon tentacle-cloud mark (`brand/logo-final.webp`).

The ODIN map is this system's first application. Everything below is normative for all CTCC surfaces.

## 0. Private by Default (binding, Zackary 2026-10-05)

Everything tentacle deploys is PRIVATE — Zackary + Lucidota only, never the public. The public web gets nothing.
- Every surface ships behind a gate (secret lock screen, `?key=` interim gate, or Cloudflare Access email-allowlist) before it ships at all.
- No public routes, no exceptions. Marketing surfaces, if any ever exist, are separate builds with separate review — never the operational console.
- R2 private, presigned URLs only, no public buckets.
- This section outranks every aesthetic rule below it. Pretty never beats private.

## 1. Palette (exact hexes)

| Name | Hex | Role |
|---|---|---|
| Neon Pink | `#FF2E88` | Primary. The mark, live positions, primary actions, anything that must cut through rain. |
| Asphalt | `#141417` | Backgrounds. Wet pavement at night. Default canvas. |
| Crane Teal | `#0E7C7B` | Secondary. Trails, industrial paint, secondary data series. |
| Rust | `#B5431F` | Accent. Warnings, degraded states, chain-link details. Use sparingly. |
| Concrete | `#8A8D91` | Neutrals. Secondary text, borders, inactive UI. |
| Sticker White | `#F2EFE9` | Primary text on dark. Off-white, never pure #FFF. |
| Signal Red | `#FF3B3B` | Reserved for true alerts (tamper, outage). Not decoration. |

**Banned:** corporate blue, startup pastels, default SaaS gradients, pure white on pure black.

## 2. Typography (all free, Google Fonts)

- **Display:** Anton (fallback Archivo Black) — condensed industrial signage. ALL CAPS headlines, HUD titles.
- **Body:** Space Grotesk — technical but warm. UI labels, descriptions.
- **Data/mono:** JetBrains Mono — the "cute spreadsheets" voice. Coordinates, timestamps, stats, readouts, logs. Always mono for numbers.
- **Tag script:** one hand-drawn style for margin annotations only. Never body text.

## 3. The Tentacle-Cloud Mark — usage rules

- **Primary lockup:** Neon Cross Riff (pink neon tentacle-cloud) on Asphalt. This is the default everywhere.
- **One-color versions (mandatory):** neon pink on asphalt; sticker white on asphalt. Use when color is unavailable (favicon, print, engraving).
- **Clear space:** height of the cloud glyph on all sides. Nothing enters it.
- **Minimum size:** 32px digital (favicon floor), 15mm print.
- **Don'ts:** no gradients inside the mark, no drop shadows, no rotation, no recoloring outside the palette, no placing on busy photography without an asphalt scrim at 70%+ opacity.
- **The mark on the map:** 32px favicon + HUD corner wordmark ("ODIN" in Anton, pink). No watermark over the basemap — the map is a tool, not a billboard.

## 4. Map Symbology (ODIN standard)

Dark basemap is the law. All map surfaces follow this:

- **Basemap:** CARTO dark_matter. Nothing lighter. Ever.
- **Live position:** pulsing neon pink `#FF2E88` dot with soft glow (CSS radial pulse). One per device.
- **Trails:** crane teal `#0E7C7B`, 2px, 70% opacity, fading to transparent at the tail. Glow via slight blur layer underneath.
- **Selected device:** white `#F2EFE9` ring around the pink dot.
- **Stale device** (no update > 10 min): dot desaturates to concrete `#8A8D91`, stops pulsing.
- **HUD:** corner brackets (thin `#F2EFE9` 2px L-shapes, 24px arms) framing the viewport; crosshair at map center (hairline, concrete, 40% opacity).
- **Readouts:** JetBrains Mono, 11–12px, concrete labels + sticker-white values. Format: `LAT 49.2827 LON -123.1207`, `AGE 00:00:42`, `BATCHES 1,208`.
- **Panels:** asphalt at 85% opacity, 1px concrete border, 8px radius. No blur-backdrop excess (performance on phones).
- **Empty states:** honest, dry. `AWAITING FEED — nothing here yet.` Never fake data, never spinners that lie.

## 5. Voice (East Van dry, blunt)

From the brief, enforced on every surface including the map's microcopy:

- Name exact things. Short sentences. Numbers in mono.
- The map's offline banner says `OFFLINE — LAST KNOWN`, not "You're offline! Check your connection!"
- Errors say what happened: `401 — WRONG SECRET`, not "Authentication failed. Please try again."
- Swearing is seasoning, not the meal. HUD copy stays clean; release notes can bite.

## 6. Motion

- Pulses, fades, blinks only. No slides, no bounces, no parallax.
- Live marker pulse: 2s ease-in-out infinite. Trail redraw: fade, never pop.
- Respect `prefers-reduced-motion`: kill the pulse, keep the dot.

## 7. The Pillar Test (applies to the map too)

Does it look like it cost nothing AND work like it cost a million? The map runs on free tiles, a free Worker, and a phone — and it had better feel like a NORAD console.
