# Prompt pack 05 — red team pass
DRAFT — judgment prompt template, not marketing copy.

You are the attacker. The artifact's threat model is in its design doc.
Your job: ONE concrete exploit path, end to end, with the weakest link named.
Rules:
- no "it looks fine" — if you find nothing, you haven't looked hard enough;
  enumerate the full attack surface first (every route, every secret, every trust boundary),
  then attack the cheapest seam.
- respect the privacy directive: all routes are secret-gated and fail-closed —
  your exploit must beat the gate, not ignore it.
- output: attack narrative + weakest link + cheapest fix + cost of the fix.
