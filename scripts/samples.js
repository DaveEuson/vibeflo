// Real instrument recordings for the pack generator: CC0 samples from the Versilian Community Sample Library
// (samples/vcsl, see its LICENSE). Each file is read once, mixed to mono, resampled to 44.1 kHz. Tuned instruments
// play any note by re-pitching the nearest recorded one; drums cycle through their takes (round robin).
const fs = require("fs");
const path = require("path");

const SR = 44100, ROOT = path.join(__dirname, "..", "samples");
// VCSL sets live in samples/vcsl; the others (Rhodes, grand, basses, strings, kits) in samples/<name>, each with its LICENSE
const dirOf = (name) => (fs.existsSync(path.join(ROOT, "vcsl", name)) ? path.join(ROOT, "vcsl", name) : path.join(ROOT, name));
const NOTE = { C: 0, "C#": 1, D: 2, "D#": 3, E: 4, F: 5, "F#": 6, G: 7, "G#": 8, A: 9, "A#": 10, B: 11 };

// 16/24-bit PCM or 32-bit float WAV -> mono Float32Array at SR.
function loadWav(file) {
  const b = fs.readFileSync(file);
  let o = 12, fmt = null, data = null;
  while (o + 8 <= b.length) {
    const id = b.toString("latin1", o, o + 4), n = b.readUInt32LE(o + 4);
    if (id === "fmt ") {
      fmt = { tag: b.readUInt16LE(o + 8), ch: b.readUInt16LE(o + 10), sr: b.readUInt32LE(o + 12), bits: b.readUInt16LE(o + 22) };
      if (fmt.tag === 0xfffe && n >= 40) fmt.tag = b.readUInt16LE(o + 32);   // WAVE_FORMAT_EXTENSIBLE: the real format is in its sub-format GUID
    }
    if (id === "data") data = b.subarray(o + 8, o + 8 + n);   // keep going: fmt may come after data
    if (fmt && data) break;
    o += 8 + n + (n & 1);
  }
  if (!fmt || !data) throw new Error(`${file}: not a WAV`);
  const bps = fmt.bits / 8, frames = Math.floor(data.length / (bps * fmt.ch)), mono = new Float32Array(frames);
  if (![1, 3].includes(fmt.tag) || ![8, 16, 24, 32].includes(fmt.bits) || (fmt.tag === 3 && fmt.bits !== 32)) throw new Error(`${file}: unsupported WAV (format ${fmt.tag}, ${fmt.bits}-bit)`);
  const read = fmt.tag === 3 ? (i) => data.readFloatLE(i) : bps === 4 ? (i) => data.readInt32LE(i) / 2147483648
    : bps === 3 ? (i) => data.readIntLE(i, 3) / 8388608 : bps === 2 ? (i) => data.readInt16LE(i) / 32768 : (i) => (data[i] - 128) / 128;
  for (let f = 0; f < frames; f++) { let s = 0; for (let c = 0; c < fmt.ch; c++) s += read((f * fmt.ch + c) * bps); mono[f] = s / fmt.ch; }
  if (fmt.sr === SR) return mono;
  const out = new Float32Array(Math.floor(frames * SR / fmt.sr)), r = fmt.sr / SR;   // linear resample
  for (let i = 0; i < out.length; i++) { const p = i * r, k = Math.floor(p), f = p - k; out[i] = (mono[k] ?? 0) * (1 - f) + (mono[k + 1] ?? 0) * f; }
  return out;
}

const cache = {};
// name: a folder in samples/vcsl; only: a filter on file names. -> [{ midi (from the name, or null), data }]
function load(name, only = /./) {
  if (cache[`${name}|${only}`]) return cache[`${name}|${only}`];
  const set = fs.readdirSync(dirOf(name)).filter((f) => f.endsWith(".wav") && only.test(f)).sort().map((f) => {
    const m = /_([A-G]#?)(\d)_/.exec(f);
    return { midi: m ? 12 * (+m[2] + 1) + NOTE[m[1]] : null, data: loadWav(path.join(dirOf(name), f)) };
  });
  // one gain for the whole set, so its loudest take peaks at 1 (keeps differences between its takes). A filtered set (one
  // velocity layer, say) gets its own gain: layers come out equally loud and the caller's vel sets the strength.
  let peak = 0;
  for (const s of set) for (const v of s.data) peak = Math.max(peak, Math.abs(v));
  for (const s of set) for (let i = 0; i < s.data.length; i++) s.data[i] /= peak || 1;
  return (cache[`${name}|${only}`] = set);
}

// A voice function for the generator's L.voice: sample value at t seconds after the note starts.
// Cubic (Hermite) interpolation between samples: re-pitched notes stay smooth instead of turning grainy.
const play = (data, ratio, vel, dur, rel) => (t) => {
  const p = t * SR * ratio, k = Math.floor(p), f = p - k;
  if (k + 2 >= data.length) return 0;
  const g = rel && t > dur - rel ? Math.max(0, (dur - t) / rel) : 1;   // release: fade over the last `rel` seconds
  const y0 = data[k - 1] ?? data[k], y1 = data[k], y2 = data[k + 1], y3 = data[k + 2];
  const c1 = 0.5 * (y2 - y0), c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3, c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
  return vel * g * (((c3 * f + c2) * f + c1) * f + y1);
};

// Tuned: the nearest recorded note, re-pitched to `midi`.
// only: a filter on file names (a velocity layer, say), so the nearest note comes from that layer
function note(name, midi, dur, vel = 1, rel = 0.15, only = /./) {
  const set = load(name, only).filter((s) => s.midi !== null);
  const s = set.reduce((a, b) => (Math.abs(b.midi - midi) < Math.abs(a.midi - midi) ? b : a));
  return play(s.data, 2 ** ((midi - s.midi) / 12), vel, dur, rel);
}

// Drums: the next take of a kind, round robin, so repeated hits don't sound copy-pasted.
const turn = {};
function hit(name, only, vel = 1, dur = 4, ratio = 1) {
  const set = load(name, only), k = (turn[`${name}|${only}`] = ((turn[`${name}|${only}`] ?? -1) + 1) % set.length);
  return play(set[k].data, ratio, vel, dur, dur < 4 ? 0.03 : 0);
}

module.exports = { note, hit, load, SR };
