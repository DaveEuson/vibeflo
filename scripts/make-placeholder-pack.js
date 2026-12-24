// Renders placeholder vibe packs with plain math: `npm run pack:placeholder`.
// A pack = layers (ambient bed -> keys -> beat as energy rises, plus resolve) x sections.
// Each section is its own chord progression with its own drum/comp/melody patterns, all in one key and BPM.
// The engine picks a new section at every loop boundary (never the same twice in a row), so no fixed song order.
// Files run one loop plus a few seconds of tail; the tail rings over the next section's start instead of cutting off.
// To use your own FL Studio exports: one WAV per layer per section, at the pack's BPM/key/bar count, plus the manifest.
// chisle: mono 16-bit, crude synthesis; placeholders until real packs exist.
const fs = require("fs");
const { spawnSync } = require("child_process");
const path = require("path");
const S = require("./samples");

const SR = 44100, TAU = 2 * Math.PI, TAIL = 3;
// Everything below is written in D; TR moves it to the pack's home key while that pack renders.
let TR = 0;
const hz = (m) => 440 * 2 ** ((m + TR - 69) / 12);
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
const pick = (arr, i) => arr[i % arr.length];

let LAST = null;   // the latest loop, so the writer can read the kicks a section placed
function loop(bpm, bars) {
  const beat = 60 / bpm, len = Math.round(bars * 4 * beat * SR), total = len + TAIL * SR;
  return LAST = {
    beat, len, bars, kicks: [],   // kicks: in beats from the start, for the engine's pump (soft feathered kicks don't count)
    buf: () => new Float32Array(total),
    voice(b, start, dur, fn) {
      if (fn.kick >= 0.5 && start < len / SR) this.kicks.push(+(start / beat).toFixed(3));
      const s0 = Math.round(start * SR), n = Math.min(Math.round(dur * SR), total - s0); for (let i = 0; i < n; i++) b[s0 + i] += fn(i / SR); },
  };
}

// Room: a Freeverb-style reverb (8 damped combs into 4 allpasses), mixed in at `wet`. Dry synths are what makes
// generated music sound like MIDI; a room around them is most of the difference. The loop tail lets it ring on.
function reverb(b, wet, room = 0.84, damp = 0.3) {
  const out = new Float32Array(b.length);
  for (const n of [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617]) {
    const buf = new Float32Array(n); let i = 0, store = 0;
    for (let k = 0; k < b.length; k++) { const y = buf[i]; store = y * (1 - damp) + store * damp; buf[i] = b[k] * 0.015 + store * room; out[k] += y; if (++i === n) i = 0; }
  }
  for (const n of [556, 441, 341, 225]) {
    const buf = new Float32Array(n); let i = 0;
    for (let k = 0; k < b.length; k++) { const y = buf[i], x = out[k]; buf[i] = x + y * 0.5; out[k] = y - x; if (++i === n) i = 0; }
  }
  for (let k = 0; k < b.length; k++) b[k] = b[k] * (1 - wet * 0.5) + out[k] * wet;
  return b;
}
// How much room per pack, for its [ambient, keys, resolve] layers (drums and bass stay dry and tight).
const ROOM = { ambient: [0.5, 0.45, 0.5], "extreme focus": [0.45, 0.4, 0.5], lofi: [0.25, 0.2, 0.3], house: [0.3, 0.3, 0.35], bass: [0.3, 0.25, 0.35], liquid: [0.35, 0.3, 0.4], dnb: [0.25, 0.15, 0.35], jazz: [0.35, 0.3, 0.4], neoclassical: [0.5, 0.4, 0.5], synthwave: [0.4, 0.25, 0.4], "boom bap": [0.25, 0.2, 0.3], techno: [0.35, 0.2, 0.4], botanica: [0.45, 0.35, 0.45] };

// Tape wow: a slowly wobbling delay line, so the pitch drifts ~7 cents like a worn cassette.
function wow(b, rate = 0.55, depth = 0.0012) {
  const out = new Float32Array(b.length), d = depth * SR;
  for (let i = 0; i < b.length; i++) {
    const p = i - d * (1 + Math.sin(TAU * rate * i / SR)) - 1, k = Math.floor(p), f = p - k;
    out[i] = k < 0 ? 0 : b[k] * (1 - f) + (b[k + 1] ?? 0) * f;
  }
  return out;
}
// Tremolo: the slow amplitude wobble of a Rhodes.
function tremolo(b, rate, depth) { for (let i = 0; i < b.length; i++) b[i] *= 1 - depth / 2 + (depth / 2) * Math.sin(TAU * rate * i / SR); return b; }

function lowpass(b, fc) {   // one-pole
  const a = 1 - Math.exp(-TAU * fc / SR); let y = 0;
  for (let i = 0; i < b.length; i++) { y += a * (b[i] - y); b[i] = y; }
  return b;
}
const mixInto = (dst, src, g = 1) => { for (let i = 0; i < dst.length; i++) dst[i] += src[i] * g; return dst; };

// ---- instruments (t = seconds since the note started) ----
const fade = (t, dur, rel) => Math.min(1, Math.max(0, (dur - t) / rel));
function pad(f, dur, atk = 2, rel = 2.5) {   // detuned soft-saw pad
  const parts = [];
  for (const d of [-0.006, 0, 0.007]) for (let k = 1; k <= 4; k++) parts.push([f * (1 + d) * k, k ** -1.6, (rnd() + 1) * Math.PI]);
  return (t) => {
    let s = 0; for (const [pf, a, p] of parts) s += a * Math.sin(TAU * pf * t + p);
    return s * Math.min(1, t / atk) * fade(t, dur, rel) * (1 + 0.15 * Math.sin(TAU * 0.13 * t));
  };
}
// Kick: a fast pitch drop (2x f0 down to f1) for the punch, a short filtered click for the attack, and a little
// saturation so it sits like a produced kick rather than a sine wave.
const kick = (f0, f1, decay, vel = 1) => {
  let ph = 0, n = 0;
  const fn = (t) => {
    const f = f1 + (2 * f0 - f1) * Math.exp(-t / 0.03);
    ph += TAU * f / SR;
    n = 0.6 * n + 0.4 * rnd();   // softened noise for the click
    const body = Math.sin(ph) * Math.exp(-t / decay) * Math.min(1, t / 0.0015), click = n * Math.exp(-t / 0.004) * 0.5;
    return vel * Math.tanh(1.8 * (body + click)) / Math.tanh(1.8);
  };
  fn.kick = vel;
  return fn;
};
const subBass = (f, dur) => (t) => Math.min(1, t / 0.01) * Math.exp(-t / 0.9) * fade(t, dur, 0.08) * (Math.sin(TAU * f * t) + 0.2 * Math.sin(2 * TAU * f * t));
const sawish = (f, dur, decay, n = 8) => (t) => { let s = 0; for (let k = 1; k <= n; k++) s += Math.sin(TAU * k * f * t) / k; return s * Math.min(1, t / 0.003) * Math.exp(-t / decay) * fade(t, dur, 0.02); };

// ---- real recordings (CC0, samples/vcsl): hats, snares, claps, shakers, piano, vibraphone, kalimba.
// Pads, bass, kicks and stabs stay synthesized, as they would in a real track of these genres. ----
const hat = (vel, open = false) => S.hit("hihat", open ? /HitO/ : /HitC_|Close/, vel, open ? 1 : 0.2);
const shake = (vel) => S.hit("shaker", /Double|Faster/, vel, 0.25);
const snareS = (vel = 1) => S.hit("snare", /HitSN/, vel, 0.5);
const clapS = (vel = 1) => S.hit("clap", /^Clap_rr/, vel, 0.45);
const fold = (m, top) => { while (m > top) m -= 12; return m; };   // keep the kalimba in a range it can really play
const piano = (m, dur, vel = 1) => S.note("piano", m + TR, dur, vel, 0.3);
const vibes = (m, dur, vel = 1) => S.note("vibes", m + TR, dur, vel, 0.4);
const kalimba = (m, vel = 1) => S.note("kalimba", fold(m + TR, 80), 3, vel, 0.2);
// VCSL's pipe organ (bass music's stabs) and orchestral bass drum (under the house, bass and liquid kicks)
const organStab = (m, dur, vel = 1) => { const f = S.note("organ", m + TR, dur, vel, 0.15); return (t) => f(t) * Math.min(1, t / 0.03); };   // the same organ, cut short
const BD = (v) => (v > 0.75 ? /v7/ : v > 0.5 ? /v5/ : v > 0.3 ? /v3/ : /v2/);   // the take recorded nearest that strength
// kickK: the recorded bass drum, re-tuned (ratio) and trimmed (dur), with a synth layer (syn: [f0, f1, decay, gain]) for the weight a style wants
function kickK(vel, { ratio = 1, dur = 0.3, real = 1, syn = null } = {}) {
  const r = S.hit("bassdrum", BD(vel), vel, dur, ratio), y = syn ? kick(syn[0], syn[1], syn[2], vel) : null, g = syn ? syn[3] : 0;
  const fn = (t) => real * r(t) + (y ? g * y(t) : 0);
  fn.kick = vel;
  return fn;
}
// ---- the better sets (see CREDITS.md): jRhodes3d Rhodes, Salamander grand, Karoryfer upright and electric basses,
// VSCO-2 strings, the Virtuosity kit (two mic sounds, "lofi" and "mid") and Swirly Drums brushes. Velocity picks the
// take recorded nearest that strength. ----
const layerOf = (vel, n) => Math.max(1, Math.min(n, Math.round(1 + vel * (n - 1))));
const rhodes = (m, dur, vel = 1) => S.note("rhodes", m + TR, dur, vel, 0.25, new RegExp(`_v${[2, 4, 5][layerOf(vel, 3) - 1]}\\.`));   // v1 and v3 skip notes: only the full layers
const grand = (m, dur, vel = 1) => S.note("grand", m + TR, dur, vel, 0.3);
const dbass = (m, dur, vel = 1) => S.note("upright", m + TR, dur, vel, 0.06);
const ebass = (m, dur, vel = 1) => S.note("ebass", m + TR, dur, vel, 0.05);
const strings = (m, dur, vel = 1) => { const f = S.note(m + TR >= 55 ? "violins" : "cellos", m + TR, dur, vel, 1.2); return (t) => f(t) * Math.min(1, t / 0.6); };
const kitKick = (mic, vel = 1) => { const f = S.hit("kit", new RegExp(`^${mic}_kick_snoff_vl${layerOf(vel, 4)}_`), vel, 0.6); f.kick = vel; return f; };
const kitSnare = (mic, vel = 1) => S.hit("kit", new RegExp(`^${mic}_snare_center_vl${23 + layerOf(vel, 13)}\\.`), vel, 0.6);
const kitHat = (mic, vel = 1, open = false) => S.hit("kit", new RegExp(`^${mic}_hh_${open ? "open" : "closed"}_vl${layerOf(vel, 4)}_`), vel, open ? 1 : 0.25);
const brushStir = (vel, dur) => S.hit("brushes", /^stir_dl/, vel, dur);
const brushSnare = (vel) => S.hit("brushes", new RegExp(`^snare_hit_vl${layerOf(vel, 12)}_`), vel, 0.6);
const brushRide = (vel) => S.hit("brushes", new RegExp(`^ride_vl${layerOf(vel, 15)}_`), vel, 1.6, 1 + 0.01 * rnd());
const brushHat = (vel) => S.hit("brushes", new RegExp(`^hh_tight_vl${layerOf(vel, 15)}_`), vel, 0.2);

function crackle(L) {   // vinyl: faint hiss + sparse clicks
  const b = L.buf();
  for (let i = 0; i < b.length; i++) b[i] = rnd() * 0.012;
  lowpass(b, 3500);
  for (let i = 0; i < b.length - 40; i++) if (rnd() > 1 - 12 / SR) for (let j = 0; j < 40; j++) b[i + j] += rnd() * 0.35 * Math.exp(-j / 6);
  return b;
}

// ---- chords: bass note first, then four upper voices ----
const C = {
  Gm9: [43, 53, 58, 62, 69], C9: [36, 52, 58, 62, 67], Fmaj9: [41, 52, 57, 60, 67], Dm9: [38, 53, 60, 64, 69],
  Bbmaj7: [46, 53, 57, 62, 65], Gm7: [43, 53, 58, 62, 65], A7sus4: [45, 55, 62, 64, 69], Bbmaj9: [46, 57, 60, 62, 65],
  Am7: [45, 55, 60, 64, 67], Fmaj7: [41, 52, 57, 60, 64], Dm7: [38, 53, 57, 60, 65], Cadd9: [36, 52, 55, 62, 67],
};
const DK = {   // plain dark voicings: root, then fifths and octaves around a minor third (no jazz extensions)
  Dm: [38, 50, 57, 62, 65], F: [41, 53, 57, 60, 65], Gm: [43, 50, 55, 58, 62], Bb: [46, 50, 58, 62, 65],
  Eb: [39, 51, 55, 58, 63], A5: [45, 52, 57, 64, 69], C5: [36, 48, 55, 60, 67],
};
// Major (brighter) chords in D, for the sections that play when things resolve or right after a win.
const M = {
  Dmaj9: [38, 54, 57, 61, 64], Gmaj9: [43, 54, 57, 59, 62], Bm9: [47, 54, 57, 61, 62], A69: [45, 52, 57, 59, 61],
  Em9: [40, 55, 59, 62, 66], A7sus4: C.A7sus4,
};
const BRIGHT = [[M.Dmaj9, M.Gmaj9, M.Bm9, M.A69], [M.Gmaj9, M.A7sus4, M.Dmaj9, M.Em9]];
// Drum & bass lifts with the relative major instead: the minor key's own notes, warm rather than bright.
const WARM = [[C.Fmaj9, C.C9, C.Bbmaj9, C.Dm9], [C.Bbmaj9, C.Fmaj7, C.Gm9, C.Am7]];
const PENTS = { minor: [74, 77, 79, 81, 84], major: [74, 76, 78, 81, 83] };
let PENT = PENTS.minor;   // the bell/melody notes of the section being rendered
let ALT = 0;   // 1 in the variant sections: two-bar patterns start on their second bar

// ---- shared layer builders ----
function ambientPad(L, chords, cutoff, v, bells = true) {
  const b = L.buf(), seg = (L.bars * 4 / chords.length) * L.beat;
  chords.forEach((c, i) => { for (const m of c.slice(1)) L.voice(b, i * seg, seg + 2.5, pad(hz(m), seg + 2.5)); });
  lowpass(b, cutoff);
  const gap = pick([5, 3, 7, 4], v);   // sparse bells, different spacing and notes per section
  if (bells) for (let beat = 1 + v; beat < L.bars * 4; beat += gap) L.voice(b, beat * L.beat, 3, kalimba(PENT[(beat * (v + 3)) % 5] - 12, 0.35));
  return b;
}
function resolveLayer(L, chords, v, dark = false) {
  const b = L.buf(), seg = (L.bars * 4 / chords.length) * L.beat;
  chords.forEach((c, i) => {
    for (const m of c.slice(2)) L.voice(b, i * seg, seg + 2.5, pad(hz(m + (dark ? 0 : 12)), seg + 2.5, 1.2));
    if (dark) { c.slice(1).forEach((m, k) => L.voice(b, i * seg + k * 0.03, seg, vibes(m, seg, 0.35))); return; }   // dark: a low, soft chord instead of bells
    const arp = v % 2 ? c.slice(1).reverse() : c.slice(1);   // rising or falling arpeggio as each chord lands
    arp.forEach((m, k) => L.voice(b, i * seg + k * L.beat / 2, 3, kalimba(m + 12, 0.5)));
  });
  return lowpass(b, 6000);
}

// ---- lofi: 80 BPM, swung, dusty ----
const LOFI_SECTIONS = [
  [C.Gm9, C.C9, C.Fmaj9, C.Dm9], [C.Dm9, C.Bbmaj7, C.Gm7, C.A7sus4],
  [C.Bbmaj9, C.Am7, C.Gm9, C.Fmaj7], [C.Dm7, C.Fmaj7, C.Cadd9, C.Gm9],
];
const LOFI_KICKS = [[[0, 10], [0, 7, 10]], [[0, 6, 10], [0, 10, 13]], [[0, 3, 10], [0, 10]], [[0, 8, 10], [0, 7, 11]]];
const LOFI_COMP = [[0, 10], [0, 6], [0, 8, 12], [0, 3, 10]];   // keys hits per bar (16th steps)

function lofiSection(CH, v) {
  const L = loop(80, 8), B = L.beat, step = (s) => s * B / 4 + (s % 2 ? 0.18 * B / 4 : 0);   // swung 16ths

  const ambient = mixInto(ambientPad(L, CH, 2200, v), crackle(L), 1);

  // Lofi keys: a Rhodes, strummed a hair late, each note its own strength, softly filtered, with tremolo and tape wow.
  let keys = L.buf();
  for (let bar = 0; bar < 8; bar++) {
    const c = CH[bar >> 1], t0 = bar * 4 * B;
    LOFI_COMP[v].forEach((s, n) => {
      const notes = n ? c.slice(2) : c.slice(1), vel = n ? 0.35 : 0.6, dur = n ? 2 * B : 4 * B;
      if (n && bar % 2 === 0 && v % 2) return;   // some sections comp lighter on even bars
      notes.forEach((m, k) => L.voice(keys, t0 + step(s) + k * 0.018 + 0.006 * (rnd() + 1), dur, rhodes(m, dur, vel * 1.1)));   // strummed, on Rhodes
    });
    if (v === 2 && bar % 2) c.slice(1).forEach((m, k) => L.voice(keys, t0 + step(8 + 2 * k), B, rhodes(m + 12, B, 0.25)));   // high arpeggio
  }
  keys = tremolo(wow(lowpass(lowpass(keys, 3400), 4200)), 4.5, 0.2);

  // Lofi drums: lofi one-shots (samples/lofikit, CC0 from Freesound), placed by a lazy hand (a little late, the
  // snare further back), soft ghost notes, kept soft and under the keys.
  // Kick: deep, boomy and muffled: a low synth body under the sampled kick, everything above ~800 Hz filtered off.
  // Hats: one hat on the off-beats only (the odd one left out), dark. Then a little sampler crunch over the kit.
  const lofi = (kind, vel, len = 4) => S.hit("lofikit", new RegExp(`^${kind}`), vel, len);
  const lk = (vel) => { const r = lofi("kick_a", vel), y = kick(60, 45, 0.3, vel), fn = (t) => 0.3 * r(t) + y(t); fn.kick = vel; return fn; };
  const beat = L.buf(), drums = L.buf(), kicks = L.buf(), hats = L.buf(), hand = (s) => step(s) + humanize(), vary = (v0, d) => Math.min(1, v0 + d * rnd());
  for (let bar = 0; bar < 8; bar++) {
    const t0 = bar * 4 * B;
    LOFI_KICKS[v][(bar + ALT) % 2].forEach((s, n) => L.voice(kicks, t0 + hand(s), 0.5, lk(n ? vary(0.65, 0.06) : 0.8)));
    for (const s of [4, 12]) L.voice(drums, t0 + hand(s) + 0.022, 0.55, lofi("snare_a", vary(0.6, 0.05)));
    for (const s of [3, 7, 11, 15]) if (rnd() > (v % 2 ? 0.3 : 0.6)) L.voice(drums, t0 + hand(s), 0.2, lofi("snare_b", vary(0.25, 0.05)));
    for (const s of [2, 6, 10, 14]) if (rnd() < 0.8) L.voice(hats, t0 + hand(s), 0.25, lofi("hat_b2", 0.35, 0.2));
    L.voice(beat, t0, 1.5 * B, dbass(CH[bar >> 1][0], 1.5 * B, 1));   // upright bass
    L.voice(beat, t0 + step(10), B, dbass(CH[bar >> 1][0], B, 0.8));
  }
  mixInto(drums, lowpass(lowpass(kicks, 800), 1120));
  mixInto(drums, lowpass(lowpass(hats, 3500), 4200), 0.8);
  for (let i = 0; i < drums.length; i++) drums[i] = i % 2 ? drums[i - 1] : Math.round(drums[i] * 2048) / 2048;   // a little sampler crunch
  mixInto(lowpass(beat, 7000), lowpass(drums, 6000), 0.8);

  return { ambient, keys, beat, resolve: resolveLayer(L, CH, v) };
}

// ---- house: 122 BPM, four on the floor ----
const HOUSE_SECTIONS = [
  [C.Dm9, C.Bbmaj9, C.Gm9, C.Am7], [C.Gm9, C.Am7, C.Bbmaj7, C.C9],
  [C.Dm9, C.Gm9, C.Dm7, C.A7sus4], [C.Fmaj7, C.Am7, C.Bbmaj9, C.C9],
];
const HOUSE_STABS = [[[2, 7, 10, 14], [3, 6, 10]], [[3, 6, 11, 14], [2, 10]], [[2, 6, 10, 14], [2, 6, 10, 14]], [[0, 7, 10], [3, 7, 11, 14]]];
const HOUSE_BASS = [[2, 6, 10, 14], [3, 6, 11, 14], [2, 5, 10, 13], [2, 6, 7, 10, 14]];

// Round, plucked bass: sine plus a little 2nd and 3rd harmonic.
const houseBass = (f, dur) => (t) =>
  Math.min(1, t / 0.004) * Math.exp(-t / 0.25) * fade(t, dur, 0.03) * (Math.sin(TAU * f * t) + 0.35 * Math.sin(2 * TAU * f * t) + 0.12 * Math.sin(3 * TAU * f * t));

function houseSection(CH, v) {
  const L = loop(122, 8), B = L.beat, step = (s) => s * B / 4 + (s % 2 ? 0.1 * B / 4 : 0);   // a touch of house swing

  const ambient = ambientPad(L, CH, 1500, v);   // dark bed under the stabs, not a bright lead pad

  // Keys, piano house style: short swung grand piano chord stabs, syncopated, the second of each pair softer.
  const keys = L.buf();
  for (let bar = 0; bar < 8; bar++) {
    const c = CH[bar >> 1], t0 = bar * 4 * B;
    HOUSE_STABS[v][(bar + ALT) % 2].forEach((s, n) => { for (const m of c.slice(1)) L.voice(keys, t0 + step(s), 0.3, grand(m, 0.3, n % 2 ? 0.45 : 0.65)); });
  }
  lowpass(lowpass(keys, 3600), 5000);

  const beat = L.buf(), bass = L.buf();
  for (let bar = 0; bar < 8; bar++) {
    const t0 = bar * 4 * B, root = hz(CH[bar >> 1][0]);
    for (const s of [0, 4, 8, 12]) L.voice(beat, t0 + step(s), 0.5, kickK(1, { ratio: 1.45, dur: 0.22, syn: [150, 50, 0.22, 0.8] }));   // house: punch on top of a round synth body
    for (const s of [4, 12]) L.voice(beat, t0 + step(s), 0.45, clapS(0.6));
    for (const s of [2, 6, 10, 14]) L.voice(beat, t0 + step(s), v === 1 ? 0.5 : 0.25, hat(0.7, v === 1));
    for (let s = 1; s < 16; s += v === 2 ? 1 : 2) L.voice(beat, t0 + step(s), 0.2, shake(0.3));
    if (v === 3 && bar % 4 === 3) L.voice(beat, t0 + step(15), 0.45, clapS(0.35));
    HOUSE_BASS[v].forEach((s, n) => L.voice(bass, t0 + step(s), B / 2, ebass(CH[bar >> 1][0] + (n === 3 && bar % 2 ? 12 : 0), B / 2, 0.9)));
  }
  mixInto(beat, bass, 1.4);

  return { ambient, keys, beat, resolve: resolveLayer(L, CH, v) };
}

// ---- jazz: 104 BPM, swung 8ths. Ride and brushes, a walking upright bass, vibraphone comping, ii-V-I changes ----
const J = { Em7b5: [40, 55, 58, 62, 64], A7b9: [45, 55, 58, 61, 64] };   // rootless voicings, as a pianist would
const JAZZ_SECTIONS = [
  [J.Em7b5, J.A7b9, C.Dm9, C.Gm9], [C.Gm9, C.C9, C.Fmaj9, C.Bbmaj9],
  [C.Dm9, C.Gm9, J.Em7b5, J.A7b9], [C.Bbmaj9, J.Em7b5, J.A7b9, C.Dm9],
];
// comping hits per bar, in swung 8ths (0..7): Charleston and its cousins
const JAZZ_COMP = [[0, 3], [1, 4], [0, 3, 6], [3, 7]];

// ride patterns per bar, in swung 8ths: the classic ding ding-a ding ding-a, and the ways a drummer bends it
const RIDE_BARS = [[0, 2, 3, 4, 6, 7], [0, 2, 4, 6, 7], [0, 2, 3, 4, 6], [0, 2, 4, 5, 6], [0, 1, 2, 4, 6, 7]];
const chick = (vel) => S.hit("hihat", /Close_/, vel, 0.15);   // the foot-pedal close, not a stick hit
const brush = (dur, vel) => (t) => vel * rnd() * Math.sin(Math.PI * Math.min(1, t / dur)) ** 2;   // a sweep: noise swelling and fading

// Walking line: four notes a bar, chord tones climbing from the root, the last beat a half step into the next chord.
function walk(CH, bar, beatN) {
  const c = CH[bar >> 1], next = CH[((bar >> 1) + 1) % CH.length];
  const into = (m) => { while (m > 50) m -= 12; while (m < 33) m += 12; return m; };
  const root = into(c[0]), tones = [...new Set(c.slice(1).map((m) => into(root + ((m - root) % 12 + 12) % 12)))].sort((a, b) => a - b);
  if (bar % 2 && beatN === 3) { const n = into(next[0]); return n + (n > root ? -1 : 1); }   // chromatic approach
  if (beatN === 0) return bar % 2 ? into(root + 7) : root;
  return tones[(beatN - 1 + (bar % 2) * 2) % tones.length];
}

function jazzSection(CH, v) {
  const L = loop(104, 8), B = L.beat, e8 = (e) => (e >> 1) * B + (e % 2 ? 2 * B / 3 : 0);   // triplet swing

  const ambient = ambientPad(L, CH, 1200, v, false);   // a soft held chord under the room, no bells

  // Keys: vibraphone comping, motor on (tremolo), with the odd soft piano voicing under it on the downbeat.
  const keys = L.buf();
  for (let bar = 0; bar < 8; bar++) {
    const c = CH[bar >> 1], t0 = bar * 4 * B;
    JAZZ_COMP[(v + bar) % 4].forEach((e, n) => c.slice(1).forEach((m, k) =>
      L.voice(keys, t0 + e8(e) + k * 0.01 + 0.005 * (rnd() + 1), 1.5 * B, soften(vibes(m, 1.5 * B, (n ? 0.38 : 0.5) * (0.85 + 0.15 * rnd())), 0.008))));
    if (bar % 2 === 0 && v % 2) c.slice(1, 3).forEach((m, k) => L.voice(keys, t0 + k * 0.02, 3 * B, grand(m - 12, 3 * B, 0.3)));
  }
  tremolo(lowpass(keys, 3600), 5.5, 0.25);

  // Drums: the even sections ride the cymbal (pattern and accents change bar to bar); the odd ones stay on brushes
  // alone, so the ride comes and goes like a drummer switching.
  const beat = L.buf(), bass = L.buf(), cym = L.buf(), onRide = v % 2 === 0;
  for (let bar = 0; bar < 8; bar++) {
    const t0 = bar * 4 * B;
    if (onRide) for (const e of RIDE_BARS[Math.floor((rnd() + 1) * 2.5) % RIDE_BARS.length]) L.voice(cym, t0 + e8(e) + 0.004 * (rnd() + 1), 1.6, brushRide((e % 2 ? 0.4 : e % 4 === 2 ? 0.8 : 0.6) * (0.8 + 0.2 * rnd())));
    for (const e of [2, 6]) {   // on 2 and 4: the hat closed by the foot (soft, dark, never quite the same) and a brush tap
      L.voice(cym, t0 + e8(e) + 0.006 * (rnd() + 1), 0.2, brushHat(0.3 * (0.75 + 0.25 * rnd())));
      L.voice(beat, t0 + e8(e), 0.5, brushSnare(onRide ? 0.3 : 0.4));
    }
    for (let q = 0; q < 4; q++) { if (q % 2 === 0) L.voice(beat, t0 + q * B, 2 * B, brushStir(onRide ? 0.35 : 0.6, 2 * B)); L.voice(beat, t0 + q * B, 0.5, kitKick("mid", 0.2)); }   // sweeps, feathered kick
    if (v >= 2 && bar % 4 === 3) L.voice(beat, t0 + e8(7), 0.5, brushSnare(0.5));   // a comp on the snare into the next phrase
    for (let q = 0; q < 4; q++) L.voice(bass, t0 + q * B + 0.004 * (rnd() + 1), B * 1.05, dbass(walk(CH, bar, q), B * 1.05, q ? 0.8 : 1));
  }
  mixInto(beat, lowpass(bass, 1100), 1.3);   // the walking bass carries the groove
  mixInto(beat, lowpass(lowpass(cym, 5000), 6500), 0.8);   // ride and hat sit back, darker

  return { ambient, keys, beat, resolve: resolveLayer(L, CH, v, true) };
}

// ---- ambient: 70 BPM, no drums. Pads, wind, a wandering electric piano, a soft pulse when building ----
const AMBIENT_SECTIONS = [
  [C.Dm9, C.Bbmaj9, C.Gm9, C.Fmaj9], [C.Bbmaj7, C.Fmaj7, C.Dm9, C.Cadd9],
  [C.Gm9, C.Dm9, C.Bbmaj9, C.A7sus4], [C.Fmaj9, C.Gm7, C.Dm7, C.Bbmaj7],
];
function wind(L, v) {   // slow swelling filtered noise
  const b = L.buf();
  for (let i = 0; i < b.length; i++) b[i] = rnd() * 0.05 * (0.6 + 0.4 * Math.sin(TAU * (0.04 + 0.01 * v) * i / SR));
  return lowpass(lowpass(b, 700), 900);
}

function ambientSection(CH, v) {
  const L = loop(70, 8), B = L.beat;
  const ambient = mixInto(ambientPad(L, CH, 1500, v), wind(L, v), 1);
  const organ = L.buf(), seg = (L.bars * 4 / CH.length) * B;   // the real bed: strings, violins over cellos
  CH.forEach((c, i) => c.slice(0, 4).forEach((m) => L.voice(organ, i * seg, seg + 3, strings(m, seg + 3, 0.6))));
  mixInto(ambient, organ, 0.9 * rms(ambient.subarray(0, L.len)) / rms(organ.subarray(0, L.len)));

  const keys = L.buf();   // sparse melody, on a soft Rhodes: a random walk over the pentatonic, an octave down
  let deg = 2 + v;
  for (let beat = v % 2; beat < 32; beat += pick([3, 2, 4, 3, 5], beat + v)) {
    deg = Math.max(0, Math.min(9, deg + pick([-2, -1, 1, 2, -1, 1], beat * 7 + v)));
    const m = PENT[deg % 5] - 12 + (deg >= 5 ? 12 : 0);
    L.voice(keys, beat * B, 3 * B, rhodes(m, 3 * B, 0.3 + 0.15 * ((beat + v) % 2)));
  }
  lowpass(keys, 4000);

  const beat = L.buf();   // "pulse": a long soft sub on each chord root and a faint shaker
  CH.forEach((c, i) => L.voice(beat, i * 8 * B, 8 * B, subBass(hz(c[0]), 8 * B)));
  for (let s = 0; s < 64; s++) L.voice(beat, s * B / 2, 0.25, shake(s % 2 ? 0.3 : 0.55));
  lowpass(beat, 5000);

  return { ambient, keys, beat, resolve: resolveLayer(L, CH, v) };
}

// ---- extreme focus: 60 BPM, nothing to catch your ear. Brown noise over a low, dark drone, a faint 16 Hz flutter
// (noise swelling 16 times a second, no pitch) and the odd soft vibraphone note. Two chords a section, no drums. ----
const FOCUS_SECTIONS = [[C.Dm9, C.Dm9, C.Bbmaj9, C.Bbmaj9], [C.Bbmaj9, C.Bbmaj9, C.Gm9, C.Gm9], [C.Dm9, C.Dm9, C.Gm9, C.Gm9], [C.Fmaj9, C.Fmaj9, C.Dm9, C.Dm9]];
const FOCUS_BRIGHT = [[M.Dmaj9, M.Dmaj9, M.Gmaj9, M.Gmaj9], [M.Gmaj9, M.Gmaj9, M.Dmaj9, M.Dmaj9]];
const PULSE_HZ = 16;
const rms = (b) => { let s = 0; for (const x of b) s += x * x; return Math.sqrt(s / b.length) || 1; };
function brownNoise(L) {   // equal-power fades over the tail, so one section's noise crossfades into the next's
  const b = L.buf(), end = L.len / SR; let y = 0;
  for (let i = 0; i < b.length; i++) {
    const t = i / SR; y = 0.997 * y + 0.03 * rnd();
    b[i] = y * (t < TAIL ? Math.sin((Math.PI / 2) * t / TAIL) : t > end ? Math.cos((Math.PI / 2) * Math.min(1, (t - end) / TAIL)) : 1);
  }
  return lowpass(b, 1200);
}
function focusSection(CH, v) {
  const L = loop(60, 8), B = L.beat;
  const ambient = ambientPad(L, CH, 600, v, false);   // the drone: low and dark, under the noise
  const organ = L.buf(), seg = (L.bars * 4 / CH.length) * B;   // low cellos hold the drone, root and fifth
  CH.forEach((c, i) => [c[0], c[0] + 7].forEach((m) => L.voice(organ, i * seg, seg + 3, strings(m, seg + 3, 0.6))));
  lowpass(organ, 700);
  mixInto(ambient, organ, 1.6 * rms(ambient.subarray(0, L.len)) / rms(organ.subarray(0, L.len)));
  const noise = brownNoise(L);
  mixInto(ambient, noise, 1.1 * rms(ambient.subarray(0, L.len)) / rms(noise));

  const keys = L.buf();   // a soft vibraphone note every 5-8 beats
  for (let beat = 2 + v; beat < 32; beat += pick([6, 5, 7, 8], beat + v)) L.voice(keys, beat * B, 4 * B, vibes(PENT[(beat * (v + 2)) % 5] - 12, 4 * B, 0.3));
  lowpass(keys, 2500);

  // the flutter: its own brown noise, swelling (half depth) at PULSE_HZ; no pitch, so nothing to hear as a note
  const beat = brownNoise(L);
  for (let i = 0; i < beat.length; i++) beat[i] *= 0.75 - 0.25 * Math.cos(TAU * PULSE_HZ * i / SR);
  lowpass(beat, 800);

  return { ambient, keys, beat, resolve: resolveLayer(L, CH, v, true) };
}

// ---- bass music: 140 BPM half-time. Kick on 1, snare on 3, wobble bass, dark stabs ----
const BASS_SECTIONS = [
  [DK.Dm, DK.Bb, DK.Gm, DK.A5], [DK.Dm, DK.Gm, DK.Bb, DK.C5],
  [DK.Gm, DK.Dm, DK.Gm, DK.A5], [DK.Dm, DK.F, DK.Bb, DK.A5],
];
const BASS_KICKS = [[[0], [0, 10]], [[0, 3], [0, 11]], [[0], [0, 6, 10]], [[0, 10], [0, 3, 14]]];
const BASS_WOB = [2, 3, 4, 6];   // wobbles per two beats, per section

// saw + detuned saw + sub through a two-pole lowpass swept by an LFO
function wobble(f, dur, rate, vel = 1) {
  let y1 = 0, y2 = 0;
  return (t) => {
    let s = 0;
    for (let k = 1; k <= 10; k++) s += Math.sin(TAU * k * f * t + k) / k;
    s += 0.6 * Math.sin(TAU * f * 1.006 * t);
    const lfo = 0.5 - 0.5 * Math.cos(TAU * rate * t), fc = 110 + 2400 * lfo * lfo, a = 1 - Math.exp(-TAU * fc / SR);
    y1 += a * (s - y1); y2 += a * (y1 - y2);
    return vel * (y2 * 0.8 + 0.5 * Math.sin(TAU * f / 2 * t)) * Math.min(1, t / 0.01) * fade(t, dur, 0.05);
  };
}

// Bass music lives on its bass: a wobble whose speed changes inside the phrase (quarters, eighths, triplets, sixteenths)
// with octave and fifth jumps, ducked by every kick. Per section, two bars of [step, length, wobbles per beat, interval].
const BASS_SEQ = [
  [[[0, 6, 2, 0], [6, 2, 4, 0], [8, 8, 1, 0]], [[0, 4, 2, 0], [4, 4, 3, 0], [8, 4, 2, 12], [12, 4, 4, 0]]],
  [[[0, 8, 1, 0], [8, 4, 4, 0], [12, 4, 2, 7]], [[0, 3, 4, 0], [3, 3, 4, 0], [6, 2, 2, 12], [8, 8, 3, 0]]],
  [[[0, 4, 4, 0], [4, 4, 2, 0], [8, 6, 1, 0], [14, 2, 4, 12]], [[0, 8, 3, 0], [8, 8, 2, 0]]],
  [[[0, 2, 4, 0], [2, 2, 4, 12], [4, 4, 2, 0], [8, 8, 4, 0]], [[0, 6, 1, 0], [6, 2, 4, 7], [8, 4, 3, 0], [12, 4, 4, 0]]],
];
// the wobble, a little driven so it growls (not clipped: tanh on a lowpassed signal)
const growl = (f, dur, rate, vel) => { const w = wobble(f, dur, rate, 1); return (t) => vel * Math.tanh(1.6 * w(t)) / Math.tanh(1.6); };
// a producer's sidechain: the bass dips on each kick and swells back
function duck(b, times, depth = 0.7, tau = 0.09) {
  const ks = times.map((t) => Math.round(t * SR)).sort((x, y) => x - y);
  let k = -1;
  for (let i = 0; i < b.length; i++) {
    while (k + 1 < ks.length && ks[k + 1] <= i) k++;
    if (k >= 0) b[i] *= 1 - depth * Math.exp(-(i - ks[k]) / SR / tau);
  }
  return b;
}
// a noise riser into the next phrase: filtered noise swelling and opening up over `dur`
const riser = (dur, vel) => { let lp = 0; return (t) => { const x = t / dur, a = 1 - Math.exp(-TAU * (300 + 5000 * x * x) / SR); lp += a * (rnd() - lp); return vel * lp * x * x; }; };
function bassSection(CH, v) {
  const L = loop(140, 8), B = L.beat, step = (s) => s * B / 4, seg = 8 * B;
  const ambient = ambientPad(L, CH, 1100, v, false);   // a low, dark bed for the intro

  // keys: string swells under the drop, an organ stab only where a phrase turns, a riser into the next one
  const keys = L.buf();
  CH.forEach((c, i) => c.slice(1, 4).forEach((m) => L.voice(keys, i * seg, seg + 2, strings(m - 12, seg + 2, 0.5))));
  for (let bar = 0; bar < 8; bar++) {
    const c = CH[bar >> 1], t0 = bar * 4 * B;
    if (bar % 4 === 3) { for (const m of c.slice(1)) L.voice(keys, t0 + step(14), 0.3, organStab(m, 0.3, 0.6)); L.voice(keys, t0, 4 * B, riser(4 * B, 0.25)); }
  }
  lowpass(keys, 1800);

  const beat = L.buf(), bass = L.buf(), kicks = [];
  for (let bar = 0; bar < 8; bar++) {
    const t0 = bar * 4 * B, c = CH[bar >> 1], root = c[0] < 40 ? c[0] + 12 : c[0];
    for (const s of BASS_KICKS[v][(bar + ALT) % 2]) { L.voice(beat, t0 + step(s), 0.6, kickK(1, { ratio: 0.9, dur: 0.45, real: 0.6, syn: [160, 45, 0.25, 1] })); kicks.push(t0 + step(s)); }
    L.voice(beat, t0 + step(8), 0.6, kitSnare("mid", 1));
    L.voice(beat, t0 + step(8), 0.45, clapS(0.4));
    for (let s = 0; s < 16; s += 2) L.voice(beat, t0 + step(s), 0.2, hat(s % 4 ? 0.4 : 0.6));
    if (bar % 4 === 3) for (let k = 0; k < 6; k++) L.voice(beat, t0 + step(12) + k * B / 6, 0.12, hat(0.4));   // triplet hat roll
    for (const [s, len, per, iv] of BASS_SEQ[v][(bar + ALT) % 2]) L.voice(bass, t0 + step(s), step(len), growl(hz(root + iv), step(len), per / B, 0.75));
  }
  duck(lowpass(bass, 3000), kicks);

  return { ambient, keys, beat, bass, resolve: resolveLayer(L, CH, v, true) };
}

// ---- drum & bass / jungle: 174 BPM, 16 bars. Two-step and broken beats, reese + sub, liquid keys ----
const DNB_SECTIONS = [
  [C.Dm9, C.Bbmaj9, C.Gm9, C.A7sus4], [C.Gm9, C.C9, C.Fmaj9, C.Dm9],
  [C.Bbmaj9, C.Am7, C.Dm9, C.Gm9], [C.Dm7, C.Bbmaj7, C.Fmaj7, C.Cadd9],
];
// per section: [kicks, snares, ghost snares] in 16th steps of a bar; sections 3 and 4 lean jungle
const DNB_BEATS = [
  [[0, 10], [4, 12], []],
  [[0, 10, 11], [4, 12], [7, 15]],
  [[0, 6, 10], [4, 12], [3, 7, 9, 14]],
  [[0, 2, 10], [4, 12, 15], [6, 9]],
];
// DnB bass: a clean sine sub under a growl an octave up. The growl is FM driven into saturation, bright on each hit and
// closing over half a beat, with a ripple every 8th from the note's start: all its movement is on the beat. (A reese of
// detuned saws drifts in and out of phase about once a second, off the beat, and sounds right only now and then.)
// New notes only on the two-step anchors (beat 1 and the "and" of 3), held between them: a note on every extra kick
// stumbles. Every kick ducks the bass for a moment (a producer's sidechain), so kick and sub don't smear into each
// other. growl: how much growl over the sub, and how hard it's driven (liquid soft, dnb up front).
// pat: per bar [step, length, interval] notes (16ths; interval in semitones above the chord root), one bar or a
// two-bar [A, B]; skip(bar): bars left silent (a drop-out). Default: liquid's two held anchors.
// soft (dnb): the sub plus a quiet second harmonic (so it reads as a note on small speakers), gentler note edges and a shallower kick duck.
// No tanh: saturating the sub filled 100-140 Hz and turned the whole mix into one wall of bass.
function dnbBass(L, CH, K, growl, pat = [[0, 10, 0], [10, 6, 0]], skip = () => false, soft = false) {
  const sub = L.buf(), mid = L.buf(), B = L.beat, notes = [], drive = 1.5 + 4 * growl;
  const bars = Array.isArray(pat[0][0]) ? pat : [pat, pat];
  for (let bar = 0; bar < L.bars; bar++) if (!skip(bar)) for (const [s, len, iv] of bars[bar % 2]) notes.push([bar * 16 + s, len, iv]);
  notes.forEach(([s, len, iv]) => {
    const t0 = s * B / 4, dur = len * B / 4;
    let m = CH[Math.floor(s / 16 / (L.bars / CH.length))][0] + TR;
    while (m > 40) m -= 12; while (m < 28) m += 12;   // sub range: E1..E2
    const f = 440 * 2 ** ((m + iv - 69) / 12);
    L.voice(sub, t0, dur, (t) => (soft ? (Math.sin(TAU * f * t) + 0.22 * Math.sin(TAU * 2 * f * t)) / 1.1 : Math.sin(TAU * f * t)) * Math.min(1, t / (soft ? 0.014 : 0.005)) * fade(t, dur, soft ? 0.06 : 0.03));
    L.voice(mid, t0, dur, (t) => {
      const idx = 0.8 + 3.5 * Math.exp(-t / (0.5 * B)) + 1.2 * (0.5 - 0.5 * Math.cos(TAU * t / (B / 2)));
      const x = Math.sin(TAU * 2 * f * t + idx * Math.sin(TAU * 2 * f * t));
      return Math.tanh(drive * x) / Math.tanh(drive) * Math.min(1, t / 0.004) * fade(t, dur, 0.03);
    });
  });
  const under = lowpass(Float32Array.from(mid), 140);   // the growl stays above the sub (one low end, no phase mud)
  for (let i = 0; i < mid.length; i++) mid[i] -= under[i];
  lowpass(lowpass(mid, 2800), 3500);                     // and loses the fizz on top
  const out = mixInto(sub, mid, GROWL_GAIN * growl), hits = [];
  const KB = Array.isArray(K[0]) ? K : [K, K];   // kicks: one bar, or two
  for (let bar = 0; bar < L.bars; bar++) if (!skip(bar)) for (const s of KB[bar % 2]) hits.push(Math.round((bar * 16 + s) * B / 4 * SR));
  for (let h = 0; h < hits.length; h++) for (let i = hits[h], end = hits[h + 1] ?? out.length; i < end; i++) out[i] *= 1 - (soft ? 0.4 : 0.75) * Math.exp(-(i - hits[h]) / SR / (soft ? 0.06 : 0.035));
  return out;
}
const GROWL_GAIN = 2;   // sets the growl level against the sub
// Softened mallet: a sampled note with its hard attack faded in, so a vibraphone chord swells like a Rhodes.
const soften = (fn, atk = 0.025) => (t) => fn(t) * Math.min(1, t / atk);

function liquidSection(CH, v) {
  const L = loop(174, 16), B = L.beat, step = (s) => s * B / 4;
  // Dark liquid: a low, filtered pad and no bells; Rhodes-like chords (low vibraphone, darkly filtered, tremolo)
  // held for two bars, with a soft re-strike half way that drifts down an octave on some sections.
  const ambient = ambientPad(L, CH, 1400, v, false);

  const keys = L.buf();
  for (let bar = 0; bar < 16; bar += 2) {
    const c = CH[bar >> 2], t0 = bar * 4 * B, low = (m) => (m > 62 ? m - 12 : m);
    c.slice(1).forEach((m, k) => L.voice(keys, t0 + k * 0.03 + 0.008 * rnd(), 8 * B, rhodes(low(m), 8 * B, 0.5 + 0.08 * rnd())));
    if (v % 2) c.slice(2, 4).forEach((m, k) => L.voice(keys, t0 + step(22 + k * 3), 2 * B, rhodes(low(m) - 12, 2 * B, 0.3)));
  }
  tremolo(lowpass(lowpass(keys, 2800), 3600), 4.2, 0.3);

  const beat = L.buf();
  const [K, Sn, G] = DNB_BEATS[v];
  for (let bar = 0; bar < 16; bar++) {
    const t0 = bar * 4 * B;
    for (const s of K) L.voice(beat, t0 + step(s), 0.35, kickK(1, { ratio: 1.4, dur: 0.16, syn: [190, 58, 0.15, 1.3] }));   // liquid: short and tight, with enough body to stand out of the sub
    for (const s of Sn) L.voice(beat, t0 + step(s), 0.5, kitSnare("mid", s === 15 ? 0.5 : 1));
    for (const s of G) L.voice(beat, t0 + step(s), 0.4, kitSnare("mid", 0.25));
    for (let s = 0; s < 16; s += 2) L.voice(beat, t0 + step(s), 0.15, hat(s % 4 ? 0.95 : 0.65));
    for (let s = 1; s < 16; s += 2) L.voice(beat, t0 + step(s), 0.1, hat(v >= 2 ? 0.42 : 0.3));   // rolling 16ths underneath
  }
  // liquid: mostly sub, a soft growl; it makes room for every kick
  const hits = Array.from({ length: 16 }, (_, bar) => K.map((s) => bar * 4 * B + step(s))).flat();
  mixInto(beat, duck(dnbBass(L, CH, K, 0.25), hits, 0.6, 0.09), 0.6);

  return { ambient, keys, beat, resolve: resolveLayer(L, CH, v, true) };
}

// ---- drum & bass: 174 BPM, 16 bars. Built like the real thing: a tight two-step on a punchy kit with a chopped,
// high-passed break rolling underneath; a growl bass that rolls with the kick; dark, plain minor chords held as
// atmosphere, with the odd low stab. Patterns per section: roller, stepper (half-time), jungle, skippy roller.
// Variant sections drop the kick and bass out on bars 8 and 16, before the phrase turns. ----
const DNB_HARD_SECTIONS = [[DK.Dm, DK.Dm, DK.Bb, DK.A5], [DK.Dm, DK.Eb, DK.Dm, DK.C5], [DK.Gm, DK.Dm, DK.Bb, DK.A5], [DK.Dm, DK.Bb, DK.Gm, DK.A5]];
const DNB_HARD_BRIGHT = [[DK.F, DK.C5, DK.Bb, DK.Dm], [DK.Bb, DK.F, DK.C5, DK.Dm]];   // the relative major: lifts, still dark
// per pattern: two bars of [kicks, snares, ghost snares] (16th steps), the break under it, and the bass rhythm
const DNB_KITS = [
  { name: "roller", k: [[0, 10], [0, 10]], s: [[4, 12], [4, 12]], g: [[7], [7, 15]], brk: [2, 6, 9, 11, 14], bass: [[0, 6, 0], [6, 2, 0], [8, 2, 12], [10, 6, 0]] },
  { name: "stepper", k: [[0, 11], [0, 6, 11]], s: [[8], [8]], g: [[14], [3, 14]], brk: [3, 6, 10, 13], bass: [[0, 11, 0], [11, 5, 7]] },
  { name: "jungle", k: [[0, 10], [0, 2, 10]], s: [[4, 12], [4, 7, 12, 15]], g: [[6, 9, 14], [1, 9]], brk: [1, 3, 6, 9, 11, 13, 14], bass: [[[0, 3, 0], [3, 3, 0], [6, 4, 12], [10, 3, 0], [13, 3, -2]], [[0, 6, 0], [6, 4, 0], [10, 6, 3]]] },
  { name: "skippy", k: [[0, 10], [0, 3, 10]], s: [[4, 12], [4, 12]], g: [[9, 15], [7]], brk: [2, 7, 9, 14], bass: [[0, 4, 0], [4, 2, 0], [6, 4, 3], [10, 6, 0]] },
];
// The kit: a tight kick (fast sweep, hard click, driven); a layered snare (the recorded crack, a noise burst for the
// snap, a short 185 Hz body), and closed hats with a slight shuffle.
// the kick: a fast sweep down to 52 Hz, driven gently, the top rolled off so it isn't sharp, and everything below 120 Hz
// taken out (two poles) so it doesn't boom over the bass
const dnbKick = (vel = 1) => {
  const a = 1 - Math.exp(-TAU * 120 / SR), CLICK = 0.15, FC = 3000, DRIVE = 2.2, ATK = 0.003, af = 1 - Math.exp(-TAU * FC / SR);   // a soft front: little click, driven gently, top rolled off at 3 kHz
  let ph = 0, lp = 0, lp2 = 0, sm = 0;
  const fn = (t) => {
    ph += TAU * (52 + 260 * Math.exp(-t / 0.012)) / SR;
    const body = Math.sin(ph) * Math.exp(-t / 0.13) * Math.min(1, t / ATK), click = rnd() * Math.exp(-t / 0.002) * CLICK;
    let y = vel * Math.tanh(DRIVE * (body + click)) / Math.tanh(DRIVE);
    sm += af * (y - sm); y = sm;   // a lowpass takes the edge off the front
    lp += a * (y - lp); y -= lp; lp2 += a * (y - lp2); y -= lp2;
    return y;
  };
  fn.kick = vel;
  return fn;
};
const dnbSnare = (vel = 1) => {
  const crack = snareAt(vel); let lp = 0;
  return (t) => {
    const r = rnd(); lp += 0.25 * (r - lp);
    return 0.8 * crack(t) + vel * (0.55 * (r - lp) * Math.exp(-t / 0.09) + 0.5 * Math.sin(TAU * 185 * t) * Math.exp(-t / 0.05));
  };
};
const highpass = (b, fc) => { const lo = lowpass(Float32Array.from(b), fc); for (let i = 0; i < b.length; i++) b[i] -= lo[i]; return b; };

function dnbSection(CH, v) {
  const L = loop(174, 16), B = L.beat, kit = DNB_KITS[v], swing = (s) => (s % 2 ? 0.06 * B / 4 : 0), step = (s) => s * B / 4 + swing(s);
  const drop = (bar) => ALT === 1 && bar % 8 === 7;   // variants: kick and bass out for the bar before the phrase turns
  const ambient = ambientPad(L, CH, 900, v, false);   // the atmosphere: the chords held, dark

  const beat = L.buf(), brk = L.buf(), snr = L.buf();
  for (let bar = 0; bar < 16; bar++) {
    const t0 = bar * 4 * B, ab = bar % 2;
    if (!drop(bar)) for (const s of kit.k[ab]) L.voice(beat, t0 + step(s), 0.4, dnbKick(1));
    for (const s of kit.s[ab]) L.voice(snr, t0 + step(s), 0.5, dnbSnare(1));
    for (const s of kit.g[ab]) L.voice(snr, t0 + step(s), 0.3, dnbSnare(0.3));
    for (let s = 0; s < 16; s++) L.voice(beat, t0 + step(s), 0.1, hat(s % 4 === 2 ? 0.7 : s % 2 ? 0.28 : 0.45));
    for (let s = 1; s < 16; s += 2) L.voice(beat, t0 + step(s), 0.2, shake(0.25));
    for (const s of kit.brk) L.voice(brk, t0 + step(s), 0.25, s % 4 === 0 || s % 3 === 0 ? dnbSnare(0.25) : dnbKick(0.35));
    if (bar % 4 === 3 && bar < 15) for (const s of [13, 14, 15]) L.voice(snr, t0 + step(s), 0.3, dnbSnare(0.4 + s * 0.03));   // edit into the next phrase
  }
  reverb(snr, 0.18, 0.7, 0.4);                 // the snare's room
  mixInto(beat, snr, 0.9);
  mixInto(beat, highpass(brk, 350), 0.55);     // the break: no low end, it only adds roll
  const bass = dnbBass(L, CH, kit.k, 0, kit.bass, drop, true);   // its own layer: the engine sets how loud, and you can turn it down in the mixer
  return { ambient, keys: L.buf(), beat, bass, resolve: resolveLayer(L, CH, v, true) };   // no keys layer in dnb: the chords are the pad
}

// level: where the pack sits on the harder/softer dial (-4 extreme focus ... +3 drum & bass); several packs can share a level
// home: the pack's key. Each pack has its minor sections plus BRIGHT (major) ones in that key.
// ---- Fills: one bar of drums the engine lays over a section's last bar, some of the time, into the beat layer,
// with a crash on the next section's downbeat. Three per pack: a snare roll, a tom run, a build. [step, drum, vel] ----
const tom = (f, vel) => kick(f, f * 0.7, 0.2, vel);
const crash = (vel) => { let lp = 0; return (t) => { const n = rnd(); lp += 0.35 * (n - lp); return vel * (n - lp) * Math.exp(-t / 1.4) * Math.min(1, t / 0.002); }; };
const TOMS = { hi: 210, mid: 160, lo: 120 };
// a snare take recorded at about that strength (soft, medium, hard), so a roll really swells instead of cycling takes
const snareAt = (v) => S.hit("snare", v > 0.6 ? /HitSN_v9/ : v > 0.35 ? /HitSN_v7/ : /HitSN_v5/, Math.min(1, 0.5 + v), 0.5);
const FILLS = {
  straight: [   // 16ths
    [8, 10, 12, 13, 14, 15].map((s, k) => [s, "sn", 0.35 + k * 0.11]),
    [[8, "sn", 0.7], [10, "sn", 0.5], [12, "hi", 0.8], [13, "hi", 0.7], [14, "mid", 0.8], [15, "lo", 0.9]],
    [...[0, 2, 4, 6, 8, 10].map((s) => [s, "sn", 0.15 + s * 0.035]), ...[12, 13, 14, 15].map((s) => [s, "sn", 0.15 + s * 0.045])],
  ],
  triplet: [   // jazz: triplet 8ths, 12 a bar; the last one a kick "bomb" into the next chorus
    [...[6, 7, 8, 9, 10].map((k, n) => [k, "sn", 0.35 + n * 0.12]), [11, "kick", 0.9]],
    [[5, "sn", 0.6], [8, "hi", 0.6], [9, "hi", 0.5], [10, "mid", 0.6], [11, "lo", 0.7]],
    [[2, "sn", 0.4], [5, "sn", 0.5], [8, "sn", 0.6], [9, "sn", 0.5], [10, "sn", 0.7], [11, "kick", 0.9]],
  ],
};
function makeFills(bpm, f) {
  return FILLS[f.triplet ? "triplet" : "straight"].map((hits) => {
    const L = loop(bpm, 1), B = L.beat, b = L.buf();
    const at = f.triplet ? (k) => k * B / 3 : (s) => s * B / 4 + (s % 2 ? (f.swing ?? 0) * B / 4 : 0);
    for (const [s, drum, v] of hits) L.voice(b, at(s) + 0.003 * (rnd() + 1), 0.5,
      drum === "sn" ? snareAt(v * f.vel) : drum === "kick" ? kick(90, 45, 0.15, v * f.vel) : tom(TOMS[drum], v * f.vel));
    if (f.crash) L.voice(b, 4 * B, 2.8, f.triplet ? brushRide(f.crash) : crash(f.crash));   // jazz crashes the ride
    return lowpass(b, 9000);
  });
}

// ---- more genres: neoclassical, synthwave, boom bap, techno, botanica (on the dial between the first eight) ----
// echo: a feedback delay (dub stabs, synth arps). The repeats are darkened a little each time.
function echo(b, time, fb = 0.4, fc = 3000) {
  const d = Math.round(time * SR), out = new Float32Array(b.length), a = 1 - Math.exp(-TAU * fc / SR); let lp = 0;
  for (let i = 0; i < b.length; i++) { lp += a * ((i >= d ? out[i - d] : 0) - lp); out[i] = b[i] + lp * fb; }
  b.set(out);
  return b;
}
const humanize = () => 0.006 * (rnd() + 1);
const feltPiano = (m, dur, vel) => soften(grand(m, dur, vel * (0.8 + 0.3 * (rnd() + 1) / 2)), 0.012);

// neoclassical: 66 BPM, solo piano. A rolling arpeggio, a slow melody over it, strings underneath, a low pulse when building.
const NEO_SECTIONS = [
  [C.Dm7, C.Bbmaj7, C.Gm7, C.A7sus4], [C.Bbmaj7, C.Fmaj7, C.Gm7, C.Dm7],
  [C.Gm7, C.Dm7, C.Bbmaj7, C.Am7], [C.Dm7, C.Am7, C.Bbmaj7, C.Fmaj7],
];
const NEO_ARP = [[0, 2, 3, 2, 4, 2, 3, 2], [0, 3, 2, 4, 2, 3, 1, 2], [0, 2, 4, 3, 2, 4, 3, 2], [0, 1, 2, 3, 4, 3, 2, 1]];
function neoSection(CH, v) {
  const L = loop(66, 8), B = L.beat;
  const ambient = ambientPad(L, CH, 1800, v, false);   // a slow, dark bed, with real strings over it
  const bed = L.buf(), seg = 2 * 4 * B;
  CH.forEach((c, i) => c.slice(0, 4).forEach((m) => L.voice(bed, i * seg, seg + 3, strings(m, seg + 3, 0.6))));
  mixInto(ambient, bed, 1.2 * rms(ambient.subarray(0, L.len)) / rms(bed.subarray(0, L.len)));
  const keys = L.buf();
  for (let bar = 0; bar < 8; bar++) {
    const c = CH[bar >> 1], t0 = bar * 4 * B, pat = NEO_ARP[(v + (bar >= 4 ? ALT : 0) + (bar % 2 && v > 1 ? 1 : 0)) % 4];
    pat.forEach((idx, k) => L.voice(keys, t0 + k * B / 2 + humanize(), 2.2 * B, feltPiano(c[idx], 2.2 * B, (k % 4 ? 0.34 : 0.5) * (0.85 + 0.15 * rnd()))));
    if (bar % 2 === (v % 2)) L.voice(keys, t0 + pick([0, 1, 2], bar + v) * B, 4 * B, feltPiano(PENT[(bar * 3 + v) % 5] + (bar % 4 === 3 ? 12 : 0), 4 * B, 0.5));   // the melody, every other bar
  }
  lowpass(keys, 4800);
  const beat = L.buf();   // a low pulse: root, fifth, root, fifth
  for (let bar = 0; bar < 8; bar++) { const c = CH[bar >> 1], t0 = bar * 4 * B; for (let q = 0; q < 4; q++) L.voice(beat, t0 + q * B, 2 * B, feltPiano(c[0] + (q % 2 ? 7 : 0), 2 * B, q % 2 ? 0.22 : 0.34)); }
  lowpass(beat, 1500);
  const res = resolveLayer(L, CH, v, true);   // the chords land again, with a rising piano arpeggio
  CH.forEach((c, i) => c.slice(1).forEach((m, k) => L.voice(res, i * seg + k * B / 2, 3, feltPiano(m + 12, 3, 0.36))));
  return { ambient, keys, beat, resolve: res };
}

// synthwave: 100 BPM. Saw pad, an echoing 16th arpeggio, a driving 8th bass, gated snare and clap.
const SYNTH_SECTIONS = [[DK.Dm, DK.Bb, DK.F, DK.C5], [DK.Gm, DK.Eb, DK.Bb, DK.A5], [DK.Dm, DK.F, DK.Gm, DK.A5], [DK.Bb, DK.F, DK.Gm, DK.Dm]];
const SYNTH_ARP = [[0, 1, 2, 3, 2, 1, 3, 2, 0, 1, 2, 3, 2, 1, 3, 2], [3, 2, 1, 0, 1, 2, 0, 1, 3, 2, 1, 0, 1, 2, 0, 1], [0, 2, 1, 3, 0, 2, 1, 3, 0, 2, 1, 3, 2, 3, 1, 2], [0, 1, 2, 1, 3, 2, 1, 2, 0, 1, 2, 1, 3, 2, 3, 2]];
const gate = (vel, len = 0.17) => { let lp = 0; return (t) => { const n = rnd(); lp += 0.5 * (n - lp); return vel * (n - lp) * (t < len ? 1 : 0) * Math.min(1, t / 0.002) * Math.exp(-t / 0.2); }; };   // gated-reverb snare tail
// An analogue-style saw (band-limited with polyBLEP, so it doesn't fizz) and a poly pad of five detuned ones per note,
// warmed by a lowpass and widened by chorus: the lush pad synthwave is built on.
function blepSaw(f) {
  let ph = (rnd() + 1) / 2;
  const dt = f / SR;
  return () => {
    ph += dt; if (ph >= 1) ph -= 1;
    let y = 2 * ph - 1;
    if (ph < dt) { const x = ph / dt; y -= x + x - x * x - 1; } else if (ph > 1 - dt) { const x = (ph - 1) / dt; y -= x * x + x + x + 1; }
    return y;
  };
}
const analogPad = (f, dur, vel = 1) => {
  const vs = [-14, -6, 0, 6, 14].map((c) => blepSaw(f * 2 ** (c / 1200)));
  return (t) => { let y = 0; for (const s of vs) y += s(); return vel * y / 5 * Math.min(1, t / 0.6) * fade(t, dur, 1.2); };
};
// chorus: the signal plus a copy through a slowly wobbling 8-14 ms delay
function chorus(b, rate = 0.5, mix = 0.5) {
  const out = new Float32Array(b.length);
  for (let i = 0; i < b.length; i++) {
    const p = i - SR * (0.011 + 0.003 * Math.sin(TAU * rate * i / SR)), k = Math.floor(p), f = p - k;
    out[i] = b[i] * (1 - mix) + (k < 0 ? 0 : b[k] * (1 - f) + (b[k + 1] ?? 0) * f) * mix;
  }
  b.set(out);
  return b;
}
function synthwaveSection(CH, v) {
  const L = loop(100, 8), B = L.beat, st = (s) => s * B / 4, seg = 8 * B;
  const ambient = L.buf();
  CH.forEach((c, i) => c.slice(1).forEach((m) => L.voice(ambient, i * seg, seg + 2.5, analogPad(hz(m), seg + 2.5, 0.5))));
  chorus(lowpass(lowpass(ambient, 2600), 3400), 0.45, 0.5);
  const keys = L.buf();
  for (let bar = 0; bar < 8; bar++) {
    const c = CH[bar >> 1], t0 = bar * 4 * B, pat = SYNTH_ARP[(v + ALT * (bar % 2)) % 4];
    pat.forEach((idx, s) => { const f = sawish(hz(c[1 + idx] + 12), 0.5, 0.16, 12), g = s % 4 ? 0.7 : 1; L.voice(keys, t0 + st(s), 0.5, (t) => g * f(t)); });
  }
  lowpass(keys, 4500); echo(keys, B * 0.75, 0.42, 2800);
  const beat = L.buf(), bass = L.buf(), snr = L.buf();
  for (let bar = 0; bar < 8; bar++) {
    const c = CH[bar >> 1], t0 = bar * 4 * B, root = hz(c[0]);
    for (const q of [0, 2]) L.voice(beat, t0 + q * B, 0.5, kick(110, 48, 0.2, 0.95));
    if (bar % 2) L.voice(beat, t0 + st(14), 0.5, kick(110, 48, 0.2, 0.7));   // a pickup into the next bar
    for (const q of [1, 3]) { L.voice(snr, t0 + q * B, 0.5, snareS(0.9)); L.voice(snr, t0 + q * B, 0.5, clapS(0.5)); L.voice(snr, t0 + q * B, 0.3, gate(0.5)); }
    for (const s of v >= 2 ? [0, 2, 4, 6, 8, 10, 12, 14] : [2, 6, 10, 14]) L.voice(beat, t0 + st(s), 0.2, hat(s % 4 ? 0.6 : 0.4));
    for (let e = 0; e < 8; e++) L.voice(bass, t0 + e * B / 2, B / 2, sawish(root * (e % 4 === 3 ? 2 : 1), B / 2, 0.22, 6));
  }
  mixInto(beat, reverb(snr, 0.55, 0.88), 1);   // the 80s snare: a big room on the snare alone
  mixInto(beat, lowpass(bass, 650), 1.1); lowpass(beat, 9000);
  return { ambient, keys, beat, resolve: resolveLayer(L, CH, v, true) };
}

// boom bap: 88 BPM, swung. A dusty piano chop, hard kick and snare, a round bass, vinyl crackle.
const BAP_SECTIONS = [[C.Dm7, C.Dm7, C.Gm7, C.A7sus4], [C.Gm7, C.Gm7, C.Fmaj7, C.Am7], [C.Dm7, C.Bbmaj7, C.Dm7, C.C9], [C.Am7, C.Dm7, C.Gm7, C.Gm7]];
const BAP_KICKS = [[[0, 6, 10], [0, 7, 10, 14]], [[0, 10, 11], [0, 6, 10]], [[0, 3, 10], [0, 6, 8, 11]], [[0, 7, 10], [0, 4, 10, 15]]];
const BAP_KEYS = [[0, 7], [0, 5, 10], [0, 6, 8], [0, 3, 10]];
function boomBapSection(CH, v) {
  const L = loop(88, 8), B = L.beat, st = (s) => s * B / 4 + (s % 2 ? 0.2 * B / 4 : 0);
  const ambient = mixInto(ambientPad(L, CH, 1800, v, false), crackle(L), 1);
  let keys = L.buf();
  for (let bar = 0; bar < 8; bar++) {
    const c = CH[bar >> 1], t0 = bar * 4 * B;   // the same chop every bar: a looped sample
    BAP_KEYS[v].forEach((s, n) => c.slice(n ? 2 : 1).forEach((m, k) => L.voice(keys, t0 + st(s) + k * 0.015 + humanize(), 1.6 * B, feltPiano(m, 1.6 * B, n ? 0.38 : 0.55))));
  }
  keys = wow(lowpass(lowpass(keys, 2400), 3000));
  const beat = L.buf(), bass = L.buf();
  for (let bar = 0; bar < 8; bar++) {
    const t0 = bar * 4 * B, root = hz(CH[bar >> 1][0]);
    for (const s of BAP_KICKS[v][(bar + ALT) % 2]) { L.voice(beat, t0 + st(s), 0.6, kitKick("lofi", 1)); L.voice(bass, t0 + st(s), B, dbass(CH[bar >> 1][0], B, 1)); }
    for (const s of [4, 12]) { L.voice(beat, t0 + st(s), 0.6, kitSnare("lofi", 1)); L.voice(beat, t0 + st(s), 0.4, clapS(0.2)); }
    if (v % 2 && bar % 2) L.voice(beat, t0 + st(15), 0.4, kitSnare("lofi", 0.3));
    for (let s = 0; s < 16; s += 2) L.voice(beat, t0 + st(s), 0.25, kitHat("lofi", s % 4 ? 0.4 : 0.7));
    if (bar % 4 === 3) L.voice(beat, t0 + st(10), 0.8, kitHat("lofi", 0.55, true));
  }
  mixInto(beat, lowpass(bass, 900), 1.2); lowpass(beat, 7500);
  return { ambient, keys, beat, resolve: resolveLayer(L, CH, v) };
}

// techno: 130 BPM. A steady kick, offbeat hats, a rolling offbeat bass, one dub chord with echo.
const TECHNO_SECTIONS = [[DK.Dm, DK.Dm, DK.Gm, DK.Dm], [DK.Dm, DK.Eb, DK.Dm, DK.Eb], [DK.Gm, DK.Dm, DK.Gm, DK.A5], [DK.Dm, DK.F, DK.Gm, DK.Dm]];
const TECHNO_BRIGHT = [[DK.F, DK.F, DK.Bb, DK.F], [DK.Bb, DK.F, DK.Bb, DK.Dm]];
const TECHNO_STABS = [[3, 10], [3, 7, 10, 14], [2, 6, 11], [3, 10, 13]];
const techKick = () => { const k = kick(82, 47, 0.24, 1), fn = (t) => 1.25 * k(t); fn.kick = 1; return fn; };   // the loudest thing in the low end
function technoSection(CH, v) {
  const L = loop(130, 8), B = L.beat, st = (s) => s * B / 4;
  const dark = lowpass(Float32Array.from({ length: L.buf().length }, () => rnd() * 0.03), 900);   // a dark hiss
  const ambient = mixInto(ambientPad(L, CH, 900, v, false), dark, 1);
  const keys = L.buf();
  for (let bar = 0; bar < 8; bar++) {
    const c = CH[bar >> 1], t0 = bar * 4 * B;
    if (bar % 2 === 1 && v < 2) continue;   // the first two sections stab every other bar
    for (const s of TECHNO_STABS[(v + bar % 4) % 4]) for (const m of c.slice(1, 4)) L.voice(keys, t0 + st(s), 0.3, sawish(hz(m), 0.3, 0.09, 8));
  }
  lowpass(keys, 1700); echo(keys, B * 0.75, 0.55, 2200);
  const beat = L.buf(), bass = L.buf();
  for (let bar = 0; bar < 8; bar++) {
    const c = CH[bar >> 1], t0 = bar * 4 * B, root = hz(c[0]);
    for (let q = 0; q < 4; q++) L.voice(beat, t0 + q * B, 0.6, techKick());
    for (let q = 0; q < 4; q++) L.voice(beat, t0 + q * B + B / 2, 0.4, hat(0.95, true));   // the offbeat open hat
    for (let s = 1; s < 16; s += 2) L.voice(beat, t0 + st(s), 0.2, hat(0.42 + 0.14 * (s % 4 === 3)));   // 16th ghosts
    if (bar % 2) for (const q of [1, 3]) L.voice(beat, t0 + q * B, 0.4, clapS(0.55));
    for (let q = 0; q < 4; q++) L.voice(bass, t0 + q * B + B / 2, B / 2, houseBass(root, B / 2));   // between the kicks
  }
  duck(lowpass(bass, 600), Array.from({ length: 32 }, (_, q) => q * B), 0.9, 0.07);   // under the kick, never level with it
  mixInto(beat, bass, 0.62); lowpass(beat, 17000);
  return { ambient, keys, beat, resolve: resolveLayer(L, CH, v, true) };
}

// botanica: 92 BPM. Kalimba plucks, soft vibraphone answers, airy pads, rain, a shaker and a soft kick.
const BOT_SECTIONS = [[C.Fmaj9, C.Cadd9, C.Dm9, C.Bbmaj9], [C.Bbmaj9, C.Fmaj7, C.Gm9, C.Cadd9], [C.Dm9, C.Bbmaj7, C.Fmaj9, C.Am7], [C.Cadd9, C.Fmaj7, C.Bbmaj9, C.Dm7]];
const BOT_ARP = [[0, 2, 4, 3, 2, 4, 3, 1], [1, 3, 2, 4, 3, 2, 4, 3], [0, 3, 2, 4, 1, 3, 2, 4], [2, 4, 3, 1, 4, 3, 2, 3]];
function rain(L, v) {   // a hush of rain with the odd drop
  const b = L.buf();
  for (let i = 0; i < b.length; i++) b[i] = rnd() * 0.04 * (0.65 + 0.35 * Math.sin(TAU * (0.05 + 0.012 * v) * i / SR));
  const hush = lowpass(Float32Array.from(b), 1400); for (let i = 0; i < b.length; i++) b[i] -= hush[i];
  lowpass(b, 6500);
  for (let i = 0; i < b.length - 3000; i++) if (rnd() > 1 - 5 / SR) { const f = 1400 + 900 * (rnd() + 1), a = 0.05 * (rnd() + 1.2); for (let j = 0; j < 3000; j++) b[i + j] += a * Math.sin(TAU * f * j / SR) * Math.exp(-j / 400); }
  return b;
}
function botanicaSection(CH, v) {
  const L = loop(92, 8), B = L.beat, st = (s) => s * B / 4 + (s % 2 ? 0.08 * B / 4 : 0);
  const ambient = mixInto(ambientPad(L, CH, 3200, v), rain(L, v), 1);
  const keys = L.buf();
  for (let bar = 0; bar < 8; bar++) {
    const c = CH[bar >> 1], t0 = bar * 4 * B, pat = BOT_ARP[(v + ALT * (bar % 2)) % 4];
    pat.forEach((idx, k) => L.voice(keys, t0 + k * B / 2 + humanize(), 3, kalimba(c[idx] + (idx ? 12 : 0), (k % 4 ? 0.4 : 0.6) * (0.85 + 0.15 * rnd()))));
    if (bar % 2) L.voice(keys, t0 + 2.5 * B, B, soften(vibes(PENT[(bar + v) % 5], B, 0.3), 0.01));   // a vibraphone answer
  }
  lowpass(keys, 4800);
  const beat = L.buf(), bass = L.buf();
  for (let bar = 0; bar < 8; bar++) {
    const t0 = bar * 4 * B, root = hz(CH[bar >> 1][0]);
    for (const q of [0, 2]) { L.voice(beat, t0 + q * B, 0.4, kick(80, 45, 0.14, 0.4)); L.voice(bass, t0 + q * B, B, houseBass(root, B)); }
    for (let s = 0; s < 16; s += 2) L.voice(beat, t0 + st(s), 0.25, shake(s % 4 ? 0.28 : 0.5));
    if (bar % 2) L.voice(beat, t0 + st(10), 0.3, hat(0.3));
  }
  mixInto(beat, lowpass(bass, 800), 0.9); lowpass(beat, 6500);
  return { ambient, keys, beat, resolve: resolveLayer(L, CH, v) };
}

const PACKS = [
  {
    name: "ambient", level: -3, home: "E", style: { lead: { inst: "rhodes", octave: 4, level: 0.8 } }, bpm: 70, bars: 8, sections: AMBIENT_SECTIONS, make: ambientSection,
    layers: {
      ambient: { explore: [0.9, 0.8], build: [0.8, 0.7], resolve: [0.6, 0.6] },
      keys: { explore: [0.2, 0.55], build: [0.5, 0.75], resolve: [0.15, 0.15] },
      beat: { explore: [0, 0.1], build: [0.2, 0.6] },
      resolve: { resolve: [0.9, 0.9] },
    },
  },
  {
    // the softest end of the dial (-4, below ambient). The melody barely there, typing low, Claude's hits at half
    // strength, and no live vocal chops (style.chops false; main checks it).
    name: "extreme focus", level: -4, home: "D", style: { lead: { octave: 3, level: 0.15 }, typing: "low", bells: "ep", hitLevel: 0.5, chops: false },
    bpm: 60, bars: 8, sections: FOCUS_SECTIONS, bright: FOCUS_BRIGHT, make: focusSection,
    layers: {
      ambient: { explore: [0.75, 0.75], build: [0.7, 0.7], resolve: [0.65, 0.65] },
      keys: { explore: [0.15, 0.3], build: [0.2, 0.35], resolve: [0.1, 0.1] },
      beat: { explore: [0.15, 0.2], build: [0.18, 0.22] },   // the flutter: felt more than heard
      resolve: { resolve: [0.5, 0.5] },
    },
  },
  {
    name: "bass", level: 1, home: "F", bright: DNB_HARD_BRIGHT, relative: true, style: { lead: { inst: "piano" }, hits: "synth" }, bpm: 140, bars: 8, sections: BASS_SECTIONS, make: bassSection, pump: 0.4, fill: { vel: 0.9, crash: 0.35 },
    layers: {
      ambient: { explore: [0.9, 0.6], build: [0.4, 0.25], resolve: [0.6, 0.6] },
      keys: { explore: [0.2, 0.5], build: [0.5, 0.7] },
      beat: { explore: [0, 0.25], build: [0.55, 1] },
      bass: { explore: [0.15, 0.45], build: [0.6, 0.85] },   // the star of the pack
      resolve: { resolve: [0.9, 0.9] },
    },
  },
  {
    name: "liquid", level: 2, home: "B", bright: WARM, relative: true,
    // dark liquid: the DJ melody an octave down and quieter, typing on low vibraphone, no bells
    style: { lead: { inst: "rhodes", octave: 3, level: 0.55 }, typing: "low", bells: "ep" }, bpm: 174, bars: 16, sections: DNB_SECTIONS, make: liquidSection, pump: 0.15, fill: { vel: 0.7, crash: 0.25 },
    layers: {
      ambient: { explore: [0.9, 0.6], build: [0.45, 0.3], resolve: [0.6, 0.6] },
      keys: { explore: [0.2, 0.6], build: [0.5, 0.75] },
      beat: { explore: [0, 0.25], build: [0.5, 1] },
      resolve: { resolve: [0.9, 0.9] },
    },
  },
  {
    name: "dnb", level: 3, home: "E", bright: DNB_HARD_BRIGHT, relative: true,
    // hard: no DJ melody unless you turn it on, typing a closed hat, Claude's hits a soft tick, the band quieter
    style: { lead: { piano: true, octave: 4, level: 0 }, typing: "hat", bells: "ep", hits: "tick", bandLevel: 0.6 }, bpm: 174, bars: 16, sections: DNB_HARD_SECTIONS, make: dnbSection, pump: 0.15, fill: { vel: 0.9, crash: 0.35 },
    layers: {
      ambient: { explore: [0.8, 0.5], build: [0.35, 0.25], resolve: [0.6, 0.6] },
      beat: { explore: [0, 0.3], build: [0.55, 1] },
      bass: { explore: [0, 0.12], build: [0.2, 0.35] },   // quieter than the drums: the sub carries the weight, not the mix
      resolve: { resolve: [0.9, 0.9] },
    },
  },
  {
    name: "lofi", level: -1, home: "D", style: { lead: { inst: "rhodes" } }, bpm: 80, bars: 8, sections: LOFI_SECTIONS, make: lofiSection, pump: 0.12, fill: { swing: 0.18, vel: 0.55 },
    layers: {
      ambient: { explore: [0.9, 0.7], build: [0.6, 0.45], resolve: [0.6, 0.6] },
      keys: { explore: [0.2, 0.7], build: [0.7, 0.85], resolve: [0.2, 0.2] },
      beat: { explore: [0, 0.12], build: [0.3, 0.8] },   // the drums sit back under the keys
      resolve: { resolve: [0.9, 0.9] },
    },
  },
  {
    name: "house", level: 0, home: "G", style: { lead: { inst: "grand", octave: 4, level: 0.65 } },   // the melody sits back behind the organ stabs
    bpm: 122, bars: 8, sections: HOUSE_SECTIONS, make: houseSection, pump: 0.35, fill: { swing: 0.1, vel: 0.8, crash: 0.3 },
    layers: {
      ambient: { explore: [0.9, 0.6], build: [0.5, 0.35], resolve: [0.6, 0.6] },
      keys: { explore: [0.15, 0.55], build: [0.55, 0.8] },
      beat: { explore: [0, 0.2], build: [0.4, 1] },
      resolve: { resolve: [0.9, 0.9] },
    },
  },
  {
    // jazz: between ambient and lofi on the dial. The trio plays softly even when
    // exploring; the DJ melody and typing go to vibraphone, swung.
    name: "jazz", level: -2, home: "Bb", style: { lead: { octave: 4, level: 0.6 }, typing: "low", bells: "ep", swing: 1 },
    bpm: 104, bars: 8, sections: JAZZ_SECTIONS, make: jazzSection, fill: { triplet: true, vel: 0.45, crash: 0.7 },
    layers: {
      ambient: { explore: [0.7, 0.5], build: [0.45, 0.3], resolve: [0.6, 0.6] },
      keys: { explore: [0.3, 0.7], build: [0.7, 0.85], resolve: [0.25, 0.25] },
      beat: { explore: [0.2, 0.5], build: [0.55, 1] },
      resolve: { resolve: [0.9, 0.9] },
    },
  },
  {
    // the genres below share dial levels with the first eight; on the dial, the slower of two at a level comes first
    name: "neoclassical", level: -3, home: "A", bpm: 66, bars: 8, sections: NEO_SECTIONS, make: neoSection,
    style: { lead: { inst: "grand", octave: 4, level: 0.5 }, typing: "grand", bells: "ep", hitLevel: 0.6, chops: false },
    layers: {
      ambient: { explore: [0.6, 0.5], build: [0.5, 0.45], resolve: [0.45, 0.45] },
      keys: { explore: [0.55, 0.8], build: [0.8, 1], resolve: [0.35, 0.35] },
      beat: { explore: [0, 0.15], build: [0.3, 0.55] },
      resolve: { resolve: [0.9, 0.9] },
    },
  },
  {
    name: "synthwave", level: 1, home: "A", bpm: 100, bars: 8, sections: SYNTH_SECTIONS, bright: DNB_HARD_BRIGHT, relative: true, make: synthwaveSection, pump: 0.35, fill: { vel: 0.9, crash: 0.35 },
    style: { lead: { inst: "rhodes", build: "warmsaw", octave: 4, level: 0.7 }, hits: "synth", bells: "ep" },   // the Rhodes, handing over to a warm saw as it builds
    layers: {
      ambient: { explore: [0.8, 0.6], build: [0.5, 0.4], resolve: [0.6, 0.6] },
      keys: { explore: [0.25, 0.6], build: [0.7, 0.9], resolve: [0.1, 0.1] },
      beat: { explore: [0.2, 0.5], build: [0.7, 1] },
      resolve: { resolve: [0.9, 0.9] },
    },
  },
  {
    name: "boom bap", level: -1, home: "G", bpm: 88, bars: 8, sections: BAP_SECTIONS, make: boomBapSection, pump: 0.2, fill: { swing: 0.18, vel: 0.8, crash: 0.2 },
    style: { lead: { octave: 4, level: 0.65 }, typing: "hat", bells: "ep" },
    layers: {
      ambient: { explore: [0.8, 0.6], build: [0.5, 0.4], resolve: [0.6, 0.6] },
      keys: { explore: [0.35, 0.7], build: [0.7, 0.9], resolve: [0.15, 0.15] },
      beat: { explore: [0.3, 0.6], build: [0.7, 1] },
      resolve: { resolve: [0.9, 0.9] },
    },
  },
  {
    name: "techno", level: 2, home: "A", bpm: 130, bars: 8, sections: TECHNO_SECTIONS, bright: TECHNO_BRIGHT, relative: true, make: technoSection, pump: 0.45, fill: { vel: 0.8, crash: 0.3 },
    style: { lead: { octave: 3, level: 0.5 }, typing: "hat", hits: "tick", bandLevel: 0.6, bells: "ep", chops: false },
    layers: {
      ambient: { explore: [0.7, 0.5], build: [0.4, 0.3], resolve: [0.6, 0.6] },
      keys: { explore: [0, 0.25], build: [0.45, 0.75], resolve: [0.1, 0.1] },
      beat: { explore: [0.4, 0.7], build: [0.8, 1] },
      resolve: { resolve: [0.9, 0.9] },
    },
  },
  {
    name: "botanica", level: 0, home: "F", bpm: 92, bars: 8, sections: BOT_SECTIONS, bright: WARM, relative: true, make: botanicaSection,
    style: { lead: { octave: 4, level: 0.8 } },
    layers: {
      ambient: { explore: [0.85, 0.7], build: [0.6, 0.5], resolve: [0.65, 0.65] },
      keys: { explore: [0.4, 0.8], build: [0.8, 1], resolve: [0.3, 0.3] },
      beat: { explore: [0, 0.25], build: [0.4, 0.8] },
      resolve: { resolve: [0.9, 0.9] },
    },
  },
];

// Soft limiter (tape-style): clean up to 0.7, then peaks round off smoothly towards 1 instead of clipping.
const soft = (x) => { const a = Math.abs(x); return a <= 0.7 ? x : Math.sign(x) * (0.7 + 0.3 * Math.tanh((a - 0.7) / 0.3)); };
// Packs are written as Ogg Vorbis (q6, about a seventh of the WAV, exact sample length so loops stay seamless) when ffmpeg
// with libvorbis is on the PATH, and as plain WAV when it isn't. The engine decodes either.
const VORBIS = spawnSync("ffmpeg", ["-hide_banner", "-encoders"], { encoding: "utf8" }).stdout?.includes("libvorbis") ?? false;
const EXT = VORBIS ? "ogg" : "wav";
function writeAudio(file, buf, g) {
  const data = Buffer.alloc(buf.length * 2);
  for (let i = 0; i < buf.length; i++) data.writeInt16LE(Math.round(soft(buf[i] * g) * 32767), i * 2);
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + data.length, 4); h.write("WAVE", 8); h.write("fmt ", 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(SR, 24);
  h.writeUInt32LE(SR * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(data.length, 40);
  if (!VORBIS) return fs.writeFileSync(file, Buffer.concat([h, data]));
  const r = spawnSync("ffmpeg", ["-v", "error", "-y", "-i", "pipe:0", "-c:a", "libvorbis", "-q:a", "6", file], { input: Buffer.concat([h, data]), maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(`ffmpeg: ${r.stderr}`);
}

// `npm run pack:placeholder` renders all; `npm run pack:placeholder -- dnb bass` only those.
// `-- --manifests-only` rewrites manifests (e.g. after adding a field) without re-rendering any audio.
// `-- --seed 12345 --out <dir>` renders every pack from its own seed into <dir> (the app's "your own mix").
const manifestsOnly = process.argv.includes("--manifests-only");
const opt = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const SEED = opt("--seed") === null ? null : Number(opt("--seed")) >>> 0, OUT = opt("--out") ?? path.join(__dirname, "..", "packs");
const only = process.argv.slice(2).filter((a, i, all) => !a.startsWith("--") && !["--seed", "--out"].includes(all[i - 1]));
if (process.argv.includes("--out") && (!opt("--out") || opt("--out").startsWith("--"))) { console.error("--out needs a folder"); process.exit(1); }
if (SEED !== null && opt("--out") === null) { console.error("--seed needs --out <folder>: a seeded mix must never replace the shipped packs"); process.exit(1); }
// Variant sections: a progression with two of its chords swapped for others that do the same job (tonic, pre-dominant,
// dominant), so it stays in the pack's style but goes somewhere new. The first family holding a chord is used.
const FAMILIES = {
  minor: [[DK.Dm, DK.F], [DK.Gm, DK.Bb, DK.Eb], [DK.A5, DK.C5], [C.Dm9, C.Dm7, C.Fmaj7, C.Fmaj9], [C.Gm9, C.Gm7, C.Bbmaj7, C.Bbmaj9], [C.A7sus4, C.C9, C.Cadd9, C.Am7], [J.Em7b5, C.Gm9], [J.A7b9, C.A7sus4]],
  major: [[M.Dmaj9, M.Bm9], [M.Gmaj9, M.Em9], [M.A69, M.A7sus4]],
};
function mutate(ch, fams, rr) {
  const uniq = [...new Set(ch)], swap = new Map();
  for (let k = 0; k < 2 && uniq.length; k++) {
    const c = uniq.splice(Math.floor(rr() * uniq.length), 1)[0], fam = fams.find((f) => f.includes(c))?.filter((x) => x !== c);
    if (fam?.length) swap.set(c, fam[Math.floor(rr() * fam.length)]);
  }
  return ch.map((c) => swap.get(c) ?? c);
}

const NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
const NOTE = { C: 0, "C#": 1, D: 2, Eb: 3, E: 4, F: 5, "F#": 6, G: 7, Ab: 8, A: 9, Bb: 10, B: 11 };
const unknown = only.filter((n) => !PACKS.some((p) => p.name === n));
// A seeded mix (the app's) is asked for every installed pack, and a pack published after this app version has no recipe
// here: leave it out, so the rest still render and it plays as it was downloaded. By hand, a wrong name is an error.
if (unknown.length && SEED !== null) console.error(`no recipe for ${unknown.join(", ")}: left as downloaded`);
else if (unknown.length) { console.error(`unknown pack: ${unknown.join(", ")} (quote names with spaces, e.g. "extreme focus")`); process.exit(1); }
for (const p of PACKS.filter((x) => !only.length || only.includes(x.name))) {
  // rendered into <name>.part and swapped in at the end, so a failed render (ffmpeg, say) never leaves half a pack
  const final = path.join(OUT, p.name), dir = manifestsOnly ? final : `${final}.part`;
  // --manifests-only keeps what the audio on disk already has: its file type and each section's kick times
  let prev = null;
  if (manifestsOnly) try { prev = JSON.parse(fs.readFileSync(path.join(final, "manifest.json"), "utf8")); } catch {}
  const ext = prev ? (String(Object.values(prev.sections?.[0]?.files ?? {})[0] ?? "").split(".").pop() || EXT) : EXT;
  seed = ([...p.name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, SEED ?? 7) % 2147483646) + 1;   // per pack, so one pack's render never shifts another's
  if (!manifestsOnly) { fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true }); }
  // A seeded render (your own mix) also moves the key up to 2 semitones, re-pairs each progression with another
  // section's patterns (v picks the drum/comp patterns), and starts some progressions halfway through.
  const rr = () => (rnd() + 1) / 2, n = p.sections.length;
  const shift = SEED === null ? 0 : Math.floor(rr() * 5) - 2, home = NAMES[(NOTE[p.home] + shift + 12) % 12];
  const perm = [...Array(n).keys()];
  if (SEED !== null) for (let i = n - 1; i > 0; i--) { const j = Math.floor(rr() * (i + 1)); [perm[i], perm[j]] = [perm[j], perm[i]]; }
  const turn = (ch) => (SEED !== null && rr() < 0.5 ? [...ch.slice(ch.length / 2), ...ch.slice(0, ch.length / 2)] : ch);
  TR = ((NOTE[p.home] - NOTE.D + 18) % 12) - 6 + shift;   // nearest way from D to the home key (-6..+5 semitones), plus the shift
  // the pack's own minor sections, then the bright ones (borrowing two of its patterns, so they still sound like it),
  // then a variant of each: chords swapped within their family, another section's patterns, two-bar patterns flipped
  const bright = p.bright ?? BRIGHT, fams = (mode) => FAMILIES[mode === "major" && !p.relative ? "major" : "minor"];
  const sect = (ch, v, mode, alt) => ({ ch: turn(alt ? mutate(ch, fams(mode), rr) : ch), v: perm[v % n] ?? v % n, mode, alt });
  const plan = [
    ...p.sections.map((ch, v) => sect(ch, v, "minor", 0)), ...bright.map((ch, k) => sect(ch, 2 * k + 1, "major", 0)),
    ...p.sections.map((ch, v) => sect(ch, v + 2, "minor", 1)), ...bright.map((ch, k) => sect(ch, 2 * k + 3, "major", 1)),
  ];
  const rendered = plan.map(({ ch, v, mode, alt }) => {
    PENT = p.relative ? PENTS.minor : PENTS[mode]; ALT = alt;
    if (manifestsOnly) return null;
    const r = { ...p.make(ch, v), kicks: [...new Set(LAST.kicks)].sort((a, b) => a - b) }, [wa, wk, wr] = ROOM[p.name] ?? [0.25, 0.2, 0.3];
    reverb(r.ambient, wa); reverb(r.keys, wk); reverb(r.resolve, wr);
    return r;
  });
  // one gain per layer across all sections, so sections match in loudness and never clip
  const gains = {};
  for (const layer of manifestsOnly ? [] : Object.keys(p.layers)) {
    let peak = 0, sq = 0, n = 0;
    for (const r of rendered) for (const x of r[layer]) { peak = Math.max(peak, Math.abs(x)); sq += x * x; n++; }
    gains[layer] = Math.min(0.12 / (Math.sqrt(sq / n) || 1), 1.8 / (peak || 1));   // loudness target; the limiter rounds off sharp peaks (piano attacks)
  }
  const sections = rendered.map((r, v) => {
    const files = {};
    for (const layer of Object.keys(p.layers)) { files[layer] = `s${v + 1}-${layer}.${ext}`; if (r) writeAudio(path.join(dir, files[layer]), r[layer], gains[layer]); }
    // chords: the section's progression, evenly spread over its bars (bass note first) - for MIDI export.
    // mode: minor sections play when things are tense, major ones when resolving or after a win.
    const { ch, mode } = plan[v];
    const rel = NAMES[(NOTE[home] + 3) % 12];   // relative major: the minor key's notes, rooted a minor third up
    return { name: `s${v + 1}`, files, ...(p.pump ? { kicks: r ? r.kicks : prev?.sections?.[v]?.kicks ?? [] } : {}), chords: ch.map((c) => c.map((m) => m + TR)), mode, ...(mode === "major" ? { scale: "major-pentatonic", ...(p.relative ? { key: rel } : {}) } : {}) };
  });
  // fills: written at the beat layer's gain, so they sit at the drums' level
  const fills = p.fill ? [1, 2, 3].map((k) => `fill${k}.${ext}`) : [];
  if (!manifestsOnly && p.fill) makeFills(p.bpm, p.fill).forEach((b, k) => writeAudio(path.join(dir, fills[k]), b, gains.beat));
  const manifest = { name: p.name, level: p.level, bpm: p.bpm, key: home, scale: "minor-pentatonic", bars: p.bars, ...(p.style ? { style: p.style } : {}), ...(fills.length ? { fills } : {}), ...(p.pump ? { pump: p.pump } : {}), layers: Object.fromEntries(Object.entries(p.layers).map(([k, mix]) => [k, { mix }])), sections };
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  if (!manifestsOnly) { fs.rmSync(final, { recursive: true, force: true }); fs.renameSync(dir, final); }
  console.log(`wrote ${p.name} (${final}): ${sections.length} sections x ${(p.bars * 4 * 60 / p.bpm).toFixed(1)}s`);   // the app counts "wrote " lines
}
