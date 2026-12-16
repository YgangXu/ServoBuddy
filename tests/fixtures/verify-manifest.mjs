import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

// Independent reference for these JSON fixtures using ECMAScript number and UTF-16 ordering.
function canonical(value) {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value !== null && typeof value === "object") {
    return "{" + Object.keys(value).sort().map(
      (key) => JSON.stringify(key) + ":" + canonical(value[key]),
    ).join(",") + "}";
  }
  return JSON.stringify(value);
}

const path = new URL("./manifest-v0.json", import.meta.url);
const manifest = JSON.parse(readFileSync(path, "utf8"));
const expected = manifest.manifest_hash.value;
delete manifest.manifest_hash.value;
const actual = createHash("sha256").update(canonical(manifest)).digest("hex");
if (expected !== actual) throw new Error("Manifest hash mismatch: " + actual);

for (const { name, input, canonical: expected } of JSON.parse(
  readFileSync(new URL("./jcs-vectors.json", import.meta.url), "utf8"),
)) {
  if (canonical(input) !== expected) throw new Error("Canonical vector mismatch: " + name);
}
