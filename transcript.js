// Token burn from the transcripts hooks point us at (transcript_path), tailed incrementally.
// Line handling adapted from Good Day Sunshine's claudecode.js: one reply is written as several lines
// repeating the same message.id + usage, so only the change since the last copy counts.
const fs = require("fs");

const WINDOW_MS = 60000;
const FULL_SCALE = 1500;   // output tokens/min that reads as full energy; tune by ear
const FORGET_MS = 15 * 60 * 1000;   // a transcript with no hooks and no new lines this long is dropped

const MAX_READ = 8 * 1024 * 1024;   // bytes read from one transcript per poll, at most
const files = new Map();   // path -> { offset, carry (Buffer), lastId, lastOut, samples: [{ t, n }], model, seen }

function watch(file, now = Date.now()) {
  if (!file) return;
  const known = files.get(file);
  if (known) { known.seen = now; return; }
  let size = 0;
  try { size = fs.statSync(file).size; } catch {}
  files.set(file, { offset: size, carry: Buffer.alloc(0), lastId: null, lastOut: 0, samples: [], seen: now });   // start at the end: history isn't current burn
}

// You pressed Esc: Claude Code writes exactly this as your turn (a sub-agent's own is marked isSidechain).
const ESC = /^\[Request interrupted by user(?: for tool use)?\]$/;
function escAt(line) {
  if (!line.includes("[Request interrupted by user")) return null;
  let o; try { o = JSON.parse(line); } catch { return null; }
  const c = o.message?.content;
  if (o.type !== "user" || o.isSidechain || !Array.isArray(c) || c.length !== 1 || !ESC.test(c[0]?.text)) return null;
  return Date.parse(o.timestamp) || null;
}

function handleLine(ent, line, now) {
  ent.esc = escAt(line) ?? ent.esc;
  if (!line.includes('"type":"assistant"') || !line.includes('"usage"')) return;
  let o; try { o = JSON.parse(line); } catch { return; }
  if (o.message?.model) ent.model = o.message.model;   // e.g. "claude-opus-5-5": feeds intensity
  const out = o.message?.usage?.output_tokens ?? 0, id = o.message?.id;
  const n = id && id === ent.lastId ? out - ent.lastOut : out;
  ent.lastId = id; ent.lastOut = out;
  if (n > 0) ent.samples.push({ t: now, n });
}

// Reads new lines from every watched transcript. Returns a lookup: transcript path -> energy 0..1.
function poll(now = Date.now()) {
  for (const [file, ent] of files) {
    if (now - ent.seen > FORGET_MS) { files.delete(file); continue; }   // session's gone: stop polling it
    while (ent.samples.length && now - ent.samples[0].t > WINDOW_MS) ent.samples.shift();
    let size;
    try { size = fs.statSync(file).size; } catch { continue; }
    if (size < ent.offset) { ent.offset = size; ent.carry = Buffer.alloc(0); }   // rewritten shorter
    if (size === ent.offset) continue;
    ent.seen = now;
    if (size - ent.offset > MAX_READ) { ent.offset = size; ent.carry = Buffer.alloc(0); continue; }   // a huge jump isn't live burn: skip to the end
    let fd;
    try { fd = fs.openSync(file, "r"); } catch { continue; }   // deleted or held since the stat: try again next tick
    try {
      const buf = Buffer.alloc(size - ent.offset);
      fs.readSync(fd, buf, 0, buf.length, ent.offset);
      ent.offset = size;
      // Split on newline bytes, then decode whole lines: a multi-byte character cut by this read stays in carry.
      const data = Buffer.concat([ent.carry, buf]);
      let start = 0, nl;
      while ((nl = data.indexOf(10, start)) !== -1) { handleLine(ent, data.toString("utf8", start, nl), now); start = nl + 1; }
      ent.carry = data.subarray(start);
    } finally { fs.closeSync(fd); }
  }
  return (file) => {
    const perMin = (files.get(file)?.samples ?? []).reduce((s, x) => s + x.n, 0) * (60000 / WINDOW_MS);
    return Math.min(1, perMin / FULL_SCALE);
  };
}

// Every Esc since the last call: [{ file, at }].
function interrupts() {
  const out = [];
  for (const [file, ent] of files) if (ent.esc) { out.push({ file, at: ent.esc }); ent.esc = null; }
  return out;
}

const modelOf = (file) => files.get(file)?.model ?? null;

module.exports = { watch, poll, interrupts, modelOf };
