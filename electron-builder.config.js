// The "build" block of package.json, plus the one thing it can't say: leave out the sample files nothing reads.
// build/unused-samples.json comes from `npm run samples:trace`; without it the installer simply carries every sample.
const fs = require("fs");
const path = require("path");

const base = require("./package.json").build;
let unused = [];
try { unused = JSON.parse(fs.readFileSync(path.join(__dirname, "build", "unused-samples.json"), "utf8")); }
catch { console.warn("build/unused-samples.json not found: packaging every sample (run `npm run samples:trace`)"); }

// The bundled packs are gitignored (big binaries), so a fresh checkout (the Mac build on GitHub) has none unless they're
// put in place first. Without them the app installs fine and plays nothing: refuse to build instead.
const bundled = base.files.map((f) => /^packs\/([^/]+)\/\*\*\/\*$/.exec(f)?.[1]).filter(Boolean);
const missingPacks = bundled.filter((p) => !fs.existsSync(path.join(__dirname, "packs", p, "manifest.json")));
if (missingPacks.length) throw new Error(`bundled packs missing: ${missingPacks.join(", ")} (packs/ is gitignored; the Mac workflow downloads bundled-packs.tar.gz from the release)`);

module.exports = { ...base, files: [...base.files, "!electron-builder.config.js", ...unused.map((f) => `!samples/${f}`)] };
