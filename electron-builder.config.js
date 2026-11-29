// The "build" block of package.json, plus the one thing it can't say: leave out the sample files nothing reads.
// build/unused-samples.json comes from `npm run samples:trace`; without it the installer simply carries every sample.
const fs = require("fs");
const path = require("path");

const base = require("./package.json").build;
let unused = [];
try { unused = JSON.parse(fs.readFileSync(path.join(__dirname, "build", "unused-samples.json"), "utf8")); }
catch { console.warn("build/unused-samples.json not found: packaging every sample (run `npm run samples:trace`)"); }

module.exports = { ...base, files: [...base.files, "!electron-builder.config.js", ...unused.map((f) => `!samples/${f}`)] };
