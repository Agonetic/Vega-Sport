/**
 * A personal key of the MCP server: `agonetic_<12 hex>_<43 base64url>`. The first half names it, the second is 32 random
 * bytes. The base holds the SHA-256 of that second half alone (sql/006): a leak of the base gives no key, and 256
 * random bits need no slow hash. The prefix lets a secret scanner find one left in a public place.
 */
import { createHash, randomBytes } from "node:crypto";

const KEY = /^agonetic_([a-f0-9]{12})_([A-Za-z0-9_-]{43})$/;
const hashOf = (secret) => createHash("sha256").update(secret).digest("hex");

/** A new key: the text shown once, and what the store keeps of it. */
export function createKey(random = randomBytes) {
  const keyId = random(6).toString("hex"),
    secret = random(32).toString("base64url");
  return { text: `agonetic_${keyId}_${secret}`, keyId, secretHash: hashOf(secret) };
}

/** What the store is asked about a text given as a key, or null when it is not one. */
export function readKey(text) {
  const found = typeof text === "string" ? KEY.exec(text) : null;
  return found && { keyId: found[1], secretHash: hashOf(found[2]) };
}
