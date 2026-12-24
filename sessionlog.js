// Session log: a compact per-second record of each work block, so it can be turned into a session song.
// Music state and event timing only (energy, vibe, which sounds played, how many keys): never prompts, code or
// tool input. Transcript paths are noted (paths only) so lyrics can find the words later. One JSONL file per block in userData/sessions; the oldest are deleted past KEEP.
const fs = require("fs");
const path = require("path");

const KEEP = 50;

let dir = null, file = null, start = 0, hits = [], keys = 0, lastPack = null, lastLead = null, seen = new Set(), newTr = [];

function init(d) { dir = d; fs.mkdirSync(dir, { recursive: true }); }

function begin(now = Date.now()) {
  start = now; hits = []; keys = 0; lastPack = lastLead = null; seen = new Set(); newTr = [];
  file = path.join(dir, `${new Date(now).toISOString().replace(/[:.]/g, "-")}.jsonl`);
  fs.writeFileSync(file, JSON.stringify({ start: now }) + "\n");
  const old = fs.readdirSync(dir).filter((f) => f.endsWith(".jsonl")).sort();
  for (const f of old.slice(0, Math.max(0, old.length - KEEP))) fs.rmSync(path.join(dir, f), { force: true });
  return file;
}

// Carry on logging into a block that was running before a restart.
function resume(f) {
  try { start = JSON.parse(fs.readFileSync(f, "utf8").split("\n", 1)[0]).start; file = f; lastPack = lastLead = null; seen = new Set(); newTr = []; }
  catch { file = null; }
  return file;
}

const hit = (kind, voice) => { if (file) hits.push([kind, voice]); };
const key = () => { if (file) keys++; };
const transcript = (p) => { if (file && typeof p === "string" && !seen.has(p)) { seen.add(p); newTr.push(p); } };

// Once a second. Only active seconds are written, so idle time doesn't stretch the song.
function tick(now, m, pack, lead) {
  if (!file || !m.active) { hits = []; keys = 0; return; }
  const e = { t: Math.round((now - start) / 1000), e: m.energy, x: m.tension, v: m.vibe };
  if (keys) e.k = keys;
  if (hits.length) e.h = hits;
  if (pack && pack !== lastPack) e.p = lastPack = pack;
  if (lead && lead !== lastLead) e.l = lastLead = lead;
  if (newTr.length) { e.tr = newTr; newTr = []; }
  fs.appendFile(file, JSON.stringify(e) + "\n", () => {});
  hits = []; keys = 0;
}

// { start, entries } for a block file (a torn last line from a crash is skipped).
function read(f) {
  const lines = fs.readFileSync(f, "utf8").split("\n").filter(Boolean), entries = [];
  let head = {};
  lines.forEach((l, i) => { try { const o = JSON.parse(l); if (i === 0) head = o; else entries.push(o); } catch {} });
  return { start: head.start ?? 0, entries };
}

// The blocks still on disk: [{ file, start }]. Reads only each file's first bytes.
function starts() {
  const out = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".jsonl"))) {
    const file = path.join(dir, f), buf = Buffer.alloc(200);
    let fd;
    try { fd = fs.openSync(file, "r"); const n = fs.readSync(fd, buf, 0, 200, 0); const { start: s } = JSON.parse(buf.toString("utf8", 0, n).split("\n", 1)[0]); if (Number.isFinite(s)) out.push({ file, start: s }); }
    catch {} finally { if (fd !== undefined) fs.closeSync(fd); }
  }
  return out;
}

// Every transcript seen in a block.
const transcriptsOf = (entries) => [...new Set(entries.flatMap((e) => e.tr || []))];

module.exports = { init, begin, resume, hit, key, transcript, tick, read, starts, transcriptsOf };
