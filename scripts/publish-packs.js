// Bundles the packs people download from the genre menu: one .vtpack file per pack plus a packs.json catalog, ready
// to upload side by side (a GitHub release, say). The app ships BUNDLED itself and downloads the rest on request.
// `node scripts/publish-packs.js [--out dist-packs] [--packs <dir>]`
//
// .vtpack: "VTPK", a uint32 (LE) header length, the header (JSON: [{ name, size }]), then each file's bytes in order.
// The app checks the whole file's size and SHA-256 against the catalog before it reads it, and every name in it.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const BUNDLED = ["lofi", "ambient", "dnb"];   // shipped inside the app; never in the catalog
const opt = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const SRC = opt("--packs", path.join(__dirname, "..", "packs")), OUT = opt("--out", path.join(__dirname, "..", "dist-packs"));

function bundle(dir) {
  const m = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
  const names = ["manifest.json", ...new Set([...m.sections.flatMap((s) => Object.values(s.files)), ...(m.fills ?? [])])];
  const bodies = names.map((f) => fs.readFileSync(path.join(dir, f)));
  const header = Buffer.from(JSON.stringify(names.map((name, i) => ({ name, size: bodies[i].length }))));
  const len = Buffer.alloc(4); len.writeUInt32LE(header.length);
  return Buffer.concat([Buffer.from("VTPK"), len, header, ...bodies]);
}

fs.mkdirSync(OUT, { recursive: true });
const catalog = [];
for (const name of fs.readdirSync(SRC).sort()) {
  const dir = path.join(SRC, name), mf = path.join(dir, "manifest.json");
  if (BUNDLED.includes(name) || !fs.existsSync(mf)) continue;
  const m = JSON.parse(fs.readFileSync(mf, "utf8")), file = `${name.replace(/\s+/g, "-")}.vtpack`, bytes = bundle(dir);
  fs.writeFileSync(path.join(OUT, file), bytes);
  catalog.push({ name, level: Number.isInteger(m.level) ? m.level : null, bpm: m.bpm, size: bytes.length, sha256: crypto.createHash("sha256").update(bytes).digest("hex"), file });
  console.log(`${file}: ${(bytes.length / 1e6).toFixed(1)} MB`);
}
fs.writeFileSync(path.join(OUT, "packs.json"), JSON.stringify(catalog, null, 2) + "\n");
console.log(`packs.json: ${catalog.length} packs (bundled in the app: ${BUNDLED.join(", ")})`);
