#!/usr/bin/env node
// Verifies that the locked settings code still matches the SHA-256 hashes in security/settings.lock.json.
// `node scripts/settings-lock.js` checks; `--write` re-seals and must only be run in an owner-approved change.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const root = path.join(__dirname, "..");
const lockPath = path.join(root, "security", "settings.lock.json");

const TARGETS = [
  { id: "api/settings.js", file: "api/settings.js" },
  { id: "app/index.html#settings-html", file: "app/index.html", begin: "<!-- SETTINGS-LOCK:HTML:BEGIN -->", end: "<!-- SETTINGS-LOCK:HTML:END -->" },
  { id: "app/index.html#settings-js", file: "app/index.html", begin: "// SETTINGS-LOCK:JS:BEGIN", end: "// SETTINGS-LOCK:JS:END" },
];

function content(t) {
  const text = fs.readFileSync(path.join(root, t.file), "utf8").replace(/\r\n/g, "\n");
  if (!t.begin) return text;
  const a = text.indexOf(t.begin);
  const b = text.indexOf(t.end);
  if (a < 0 || b < a) throw new Error(`${t.id}: lock markers missing`);
  return text.slice(a, b + t.end.length);
}

const sha256 = s => crypto.createHash("sha256").update(s).digest("hex");
const current = Object.fromEntries(TARGETS.map(t => [t.id, sha256(content(t))]));

if (process.argv.includes("--write")) {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  const prev = fs.existsSync(lockPath) ? JSON.parse(fs.readFileSync(lockPath, "utf8")) : null;
  const chain = sha256(JSON.stringify({ prev: prev?.seal || null, hashes: current }));
  fs.writeFileSync(lockPath, JSON.stringify({ version: (prev?.version || 0) + 1, previous: prev?.seal || null, seal: chain, hashes: current }, null, 2) + "\n");
  console.log("Sealed:", chain);
  process.exit(0);
}

const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
const expectedSeal = sha256(JSON.stringify({ prev: lock.previous, hashes: lock.hashes }));
let failed = expectedSeal !== lock.seal;
if (failed) console.error("Lock file seal does not match its hashes (lock file was edited by hand).");
for (const [id, hash] of Object.entries(lock.hashes)) {
  if (current[id] !== hash) {
    failed = true;
    console.error(`Locked settings changed: ${id}`);
  }
}
if (failed) process.exit(1);
console.log("Settings lock intact:", lock.seal);
