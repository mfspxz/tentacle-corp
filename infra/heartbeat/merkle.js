/**
 * Cascading Merkle trees for the Cute Tentacle heartbeat log.
 *
 * Construction (per Zackary's spec):
 *   leaf_i        = SHA-256(canonicalJson(entry_i))            (hex)
 *   batch leaves  = [ prev_root ] ++ [ leaf_1 .. leaf_k ]      (bytes)
 *   batch_root[i] = MerkleRoot(batch leaves)                  (hex)
 *
 * batch 0 uses prev_root = 32 zero bytes ("genesis"). Every batch root
 * therefore commits to the entire history before it — a cascade.
 *
 * Binary tree: level n+1 = pairwise SHA-256(left || right); an odd trailing
 * node is duplicated (standard Bitcoin-style). Empty leaf list → SHA-256 of
 * empty input (defined, never crashes).
 *
 * Pure JS + WebCrypto. No dependencies. Works in Workers and Node 19+.
 */

const GENESIS_PREV_ROOT_HEX = "00".repeat(32);

/** Recursively key-sorted JSON. Stable across field orderings. */
function canonicalJson(v) {
  if (v === null || v === undefined) return "null";
  if (Array.isArray(v)) return "[" + v.map(canonicalJson).join(",") + "]";
  if (typeof v === "object") {
    const keys = Object.keys(v).sort();
    return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonicalJson(v[k])).join(",") + "}";
  }
  return JSON.stringify(v);
}

function hexToBytes(hex) {
  if (typeof hex !== "string" || hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) {
    throw new Error("bad hex");
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function concat(a, b) {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

async function sha256Bytes(data) {
  const digest = await crypto.subtle.digest("SHA-256", data);
  return new Uint8Array(digest);
}

async function sha256Hex(data) {
  return bytesToHex(await sha256Bytes(data));
}

const enc = new TextEncoder();

/** leaf hash for one log entry (hex). */
async function leafHash(entry) {
  return sha256Hex(enc.encode(canonicalJson(entry)));
}

/**
 * Merkle root over an array of leaf hashes (hex strings).
 * The FIRST element should be the previous batch root (hex) for cascading.
 */
async function merkleRoot(leafHexes) {
  let level = leafHexes.map(hexToBytes);
  if (level.length === 0) return sha256Hex(new Uint8Array(0));
  while (level.length > 1) {
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i];
      const right = i + 1 < level.length ? level[i + 1] : left; // duplicate odd
      next.push(await sha256Bytes(concat(left, right)));
    }
    level = next;
  }
  return bytesToHex(level[0]);
}

/** Full cascading batch computation: leaves + root from entries + prev root. */
async function cascadeBatch(entries, prevRootHex) {
  const prev = prevRootHex || GENESIS_PREV_ROOT_HEX;
  const leaves = [];
  for (const e of entries) leaves.push(await leafHash(e));
  const root = await merkleRoot([prev, ...leaves]);
  return { leaves, root, prevRoot: prev };
}

/**
 * Inclusion proof for leaf `index` within a leaf-hex array.
 * Returns [{ sibling: hex, left: boolean }] from leaf up to (not incl.) root.
 * `left` = true means the PROVEN node was the left child at that level.
 */
async function merkleProof(leafHexes, index) {
  if (index < 0 || index >= leafHexes.length) throw new Error("leaf index out of range");
  let level = leafHexes.map(hexToBytes);
  let idx = index;
  const proof = [];
  while (level.length > 1) {
    const isRight = idx % 2 === 1;
    const sibIdx = isRight ? idx - 1 : idx + 1 < level.length ? idx + 1 : idx;
    // `left` = the proven node was the LEFT child at this level
    // (so the sibling sits on the right when hashing up).
    proof.push({ sibling: bytesToHex(level[sibIdx]), left: !isRight });
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i];
      const right = i + 1 < level.length ? level[i + 1] : left;
      next.push(await sha256Bytes(concat(left, right)));
    }
    level = next;
    idx = Math.floor(idx / 2);
  }
  return proof;
}

/** Verify a proof: returns true iff it resolves to expectedRootHex. */
async function verifyProof(leafHex, proof, expectedRootHex) {
  let cur = hexToBytes(leafHex);
  for (const { sibling, left } of proof) {
    const sib = hexToBytes(sibling);
    cur = await sha256Bytes(left ? concat(cur, sib) : concat(sib, cur));
  }
  return bytesToHex(cur).toLowerCase() === expectedRootHex.toLowerCase();
}

export {
  GENESIS_PREV_ROOT_HEX,
  canonicalJson,
  hexToBytes,
  bytesToHex,
  sha256Hex,
  leafHash,
  merkleRoot,
  cascadeBatch,
  merkleProof,
  verifyProof,
};
