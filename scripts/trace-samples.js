// Finds the sample files the app never reads, so the installer can leave them out (electron-builder.config.js reads
// the result). Renders every pack once through the real generator with file reads recorded, adds what the live engine
// loads (main.js "samples:load"), and writes build/unused-samples.json: every .wav under samples/ that neither reads.
//
//   npm run samples:trace        takes a few minutes (it is a full render); run it after changing the generator or
//                                the live sample list, or after adding samples, then commit build/unused-samples.json
//
// Which files the generator reads does not depend on the seed (the filters are fixed), so one render is enough.
const fs = require("fs");
const os = require("os");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const SAMPLES = path.join(ROOT, "samples");
const OUT = path.join(ROOT, "build", "unused-samples.json");
const norm = (p) => path.resolve(p).split(path.sep).join("/");

const used = new Set();
const realRead = fs.readFileSync;
fs.readFileSync = function (p, ...rest) {
  if (typeof p === "string" && norm(p).startsWith(norm(SAMPLES) + "/")) used.add(norm(p));
  return realRead.call(this, p, ...rest);
};

// What the live engine loads: keep in step with ipcMain.handle("samples:load") in main.js.
function addLive() {
  const ONLY = { rhodes: /_v4\./, grand: /_[A-G]#?[2-6]_/ };
  for (const inst of ["kalimba", "vibes", "piano", "rhodes", "grand"]) {
    const vcsl = path.join(SAMPLES, "vcsl", inst), dir = fs.existsSync(vcsl) ? vcsl : path.join(SAMPLES, inst);
    const seen = new Set();
    for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
      const m = /_([A-G]#?\d)_/.exec(f);
      if (m && f.endsWith(".wav") && (ONLY[inst]?.test(f) ?? true) && !seen.has(m[1])) { seen.add(m[1]); used.add(norm(path.join(dir, f))); }
    }
  }
  for (const [inst, file] of [["hihat", "HiHat_HitC_v3_rr1_Mid.wav"], ["shaker", "Mid_Shaker_Slap_rr1.wav"], ["shaker", "Mid_ShakerDouble_Down_rr1.wav"], ["hihat", "HiHat_HitC_v2_rr2_Mid.wav"]]) {
    used.add(norm(path.join(SAMPLES, "vcsl", inst, file)));
  }
}

process.on("exit", (code) => {
  if (code) return;   // the render failed: write nothing
  addLive();
  const all = [];
  (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); e.isDirectory() ? walk(p) : all.push(p); } })(SAMPLES);
  const wavs = all.filter((p) => p.endsWith(".wav")), unused = wavs.filter((p) => !used.has(norm(p)));
  const mb = (list) => (list.reduce((s, p) => s + fs.statSync(p).size, 0) / 1048576).toFixed(1);
  if (used.size < 100) { console.error(`only ${used.size} sample files were read: the render looks wrong, so nothing was written`); process.exitCode = 1; return; }
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(unused.map((p) => path.relative(SAMPLES, p).split(path.sep).join("/")).sort(), null, 1) + "\n");
  console.log(`samples: ${used.size} read (${mb(wavs.filter((p) => used.has(norm(p))))} MB), ${unused.length} never read (${mb(unused)} MB) -> ${path.relative(ROOT, OUT)}`);
});

// Run the generator exactly as the app does for "your own mix", into a throwaway folder.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vibeflo-trace-"));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
process.argv = [process.argv[0], path.join(__dirname, "make-placeholder-pack.js"), "--seed", "1", "--out", tmp];
require("./make-placeholder-pack.js");
