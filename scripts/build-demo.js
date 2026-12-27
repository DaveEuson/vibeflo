// Builds the browser demo into demo/dist/: the page from demo/, plus fresh copies of the app's own engine, mood, look,
// mascot and packs, so the page can't drift from the app. The output is static: any web server or GitHub Pages can host it.
// Run: node scripts/build-demo.js   (needs ffmpeg, and packs/ and samples/ on disk)
const fs = require("fs"), path = require("path"), { execFile } = require("child_process"), { promisify } = require("util");
const run = promisify(execFile);
const root = path.join(__dirname, ".."), src = path.join(root, "demo"), out = path.join(src, "dist");
const PACKS = ["lofi", "ambient", "dnb"];
// The page has one session and no band, so it needs these instruments only (main.js's samples:load, minus the grand and the percussion).
const INSTRUMENTS = { kalimba: "samples/vcsl/kalimba", vibes: "samples/vcsl/vibes", piano: "samples/vcsl/piano", rhodes: "samples/rhodes" };
const ONLY = { rhodes: /_v4\./ };
const NOTE_S = 6;   // seconds kept of each note, with a fade over the last one

const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const cut = (text, re, what) => { const m = re.exec(text); if (!m) throw new Error(`build-demo: ${what} not found in widget.html`); return m[0]; };
const copy = (from, to) => { const f = path.join(out, to); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.copyFileSync(path.join(root, from), f); return fs.statSync(f).size; };

(async () => {
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, "app"), { recursive: true });
  fs.writeFileSync(path.join(out, ".nojekyll"), "");

  // the app's code, byte for byte; mood.js is a CommonJS module, so it gets a wrapper: each call returns a fresh one
  for (const f of ["dj.js", "engine.js", "ui.css", "LICENSE"]) copy(f, `app/${f}`);
  for (const f of ["Tone.js", "Tone.js.LICENSE.txt"]) copy(`node_modules/tone/build/${f}`, `app/${f}`);
  fs.writeFileSync(path.join(out, "app/mood.js"), `window.newMood = () => { const module = { exports: {} };\n${read("mood.js")}\nreturn module.exports; };\n`);

  // Bop, from the widget
  const widget = read("widget.html");
  fs.writeFileSync(path.join(out, "app/bop.css"), `:root { --ink: #2b2930; }\n${cut(widget, /#bop \{[\s\S]*?(?=<\/style>)/, "Bop's styles")}`);
  const bop = cut(widget, /<svg id="bop"[\s\S]*?<\/svg>/, "Bop");
  fs.writeFileSync(path.join(out, "index.html"), read("demo/index.html").replace("<!-- bop -->", () => bop));
  copy("demo/demo.js", "demo.js");

  const data = { packs: {}, samples: {} };   // file -> bytes, for the loading line
  for (const name of PACKS) {
    const dir = `packs/${name}`, manifest = JSON.parse(read(`${dir}/manifest.json`)), files = {};
    for (const f of [...manifest.sections.flatMap((s) => Object.values(s.files)), ...(manifest.fills ?? [])]) if (fs.existsSync(path.join(root, dir, f))) files[f] = copy(`${dir}/${f}`, `${dir}/${f}`);
    copy(`${dir}/manifest.json`, `${dir}/manifest.json`);
    data.packs[name] = files;
  }

  const jobs = [];
  for (const [inst, dir] of Object.entries(INSTRUMENTS)) {
    data.samples[inst] = {};
    fs.mkdirSync(path.join(out, "samples", inst), { recursive: true });
    for (const f of fs.readdirSync(path.join(root, dir))) {
      const note = /_([A-G]#?\d)_/.exec(f)?.[1];
      if (!note || !f.endsWith(".wav") || !(ONLY[inst]?.test(f) ?? true) || data.samples[inst][note]) continue;
      const file = `samples/${inst}/${note.replace("#", "s")}.ogg`;   // "#" can't stand in a URL
      data.samples[inst][note] = { file, size: 0 };
      jobs.push(async () => {
        await run("ffmpeg", ["-v", "error", "-y", "-i", path.join(root, dir, f), "-t", String(NOTE_S), "-af", `afade=t=out:st=${NOTE_S - 1}:d=1`, "-ar", "44100", "-c:a", "libvorbis", "-q:a", "5", path.join(out, file)]);
        data.samples[inst][note].size = fs.statSync(path.join(out, file)).size;
      });
    }
  }
  copy("samples/vcsl/LICENSE", "samples/LICENSE-VCSL.txt");
  copy("samples/rhodes/LICENSE", "samples/rhodes/LICENSE.txt");
  await Promise.all([0, 1, 2, 3].map(async () => { while (jobs.length) await jobs.shift()(); }));
  fs.writeFileSync(path.join(out, "data.json"), JSON.stringify(data));

  const mb = (n) => (n / 1e6).toFixed(1), total = fs.readdirSync(out, { recursive: true }).map((f) => fs.statSync(path.join(out, f))).filter((s) => s.isFile()).reduce((a, s) => a + s.size, 0);
  const notes = Object.values(data.samples).flatMap((o) => Object.values(o));
  console.log(`demo/dist: ${mb(total)} MB in all; instruments ${mb(notes.reduce((a, n) => a + n.size, 0))} MB (${notes.length} notes)`);
})().catch((e) => { console.error(e.message); process.exit(1); });
