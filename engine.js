// Music engine: reads mood, never writes it. Every change ramps over seconds (no sudden jumps).
const RAMP = 3, DUCK_RAMP = 0.8, ACTIVE_RAMP = 4;
const BED_MAX = 0.8;   // no climaxes in the bed: it never reaches full tilt; big moments belong to stingers
let filter, duck, master, lastMood = null;
let mix = { music: 1, typing: 1, hits: 1, melody: 1, band: 1, chops: 1, bass: 1 };   // the mixer (Settings): main sends it, 1 = as made
let cues = false;   // "Cues only" (Settings): no loops, melody, typing or chops, for playing over your own music; just the hits in CUES
const CUES = new Set(["permission", "stop", "fail", "win", "commit"]);
const musicLevel = () => (cues ? 0 : mix.music), chopLevel = () => (cues ? 0 : CHOP_LEVEL * mix.chops);
let pack = null;   // the playing pack: { manifest, bus, layers: [{ gain, mix }], sections: [[Player]] }

// Each stem's manifest `mix` gives [level at energy 0, level at energy 1] per vibe; absent vibe = silent.
function apply(m) {
  lastMood = m;
  gate = { active: m.active, duck: m.duck && !cues };   // MIDI notes follow the same gate and duck as the audio
  const e = Math.min(m.energy, BED_MAX);
  for (const { gain, mix: lm, name } of pack.layers) {
    const r = lm[m.vibe];
    gain.gain.rampTo((r ? r[0] + (r[1] - r[0]) * e : 0) * (name === "bass" ? mix.bass : 1), RAMP);
  }
  filter.frequency.rampTo(12000 * (1 - 0.85 * m.tension), RAMP);   // tension / failure: darker
  // the melody: up front while building, a hint while exploring, barely there when resolving or tense
  live?.leadGain.gain.rampTo((cues ? 0 : mix.melody) * (live.style.lead?.level ?? 1) * (m.vibe === "build" ? 0.4 + 0.5 * e : m.vibe === "explore" ? 0.15 + 0.3 * e : 0.12) * (1 - 0.6 * m.tension), RAMP);
  duck.gain.rampTo(gate.duck ? 0.2 : 1, DUCK_RAMP);   // cues only: there is no music to dip
  master.gain.rampTo(m.active ? 1 : 0, ACTIVE_RAMP);
  sleepOrWake();
}

// ---- Sleep: with nothing to hear (silent or muted) for a while, suspend the audio context, so an idle Vibeflo
// costs next to nothing. The transport runs on the context's clock, so it pauses with it and carries on from the
// same beat; the master fade-in on waking hides the restart. Hits that arrive while asleep are dropped (silent anyway).
const SLEEP_MS = (ACTIVE_RAMP + 8) * 1000;   // after the fade-out and the reverb tails
let sleepTimer = null;
const audible = () => gate.active && outLevel > 0;
const asleep = () => Tone.getContext().rawContext.state === "suspended";
function sleepOrWake() {
  const raw = Tone.getContext().rawContext;
  if (audible()) {
    clearTimeout(sleepTimer); sleepTimer = null;
    if (raw.state === "suspended") raw.resume().then(() => console.log("audio: awake"), (e) => console.warn(`audio: couldn't wake (${e.message})`));
  } else if (!sleepTimer && raw.state === "running") {
    sleepTimer = setTimeout(() => {
      sleepTimer = null;
      if (!audible() && raw.state === "running") raw.suspend().then(() => console.log("audio: asleep (nothing to hear)"));
    }, SLEEP_MS);
  }
}

// ---- Layer 2: hits. Instant, but always snapped to the grid and always in the pack's key. ----
const SCALES = { "minor-pentatonic": [0, 3, 5, 7, 10], "major-pentatonic": [0, 2, 4, 7, 9], minor: [0, 2, 3, 5, 7, 8, 10], major: [0, 2, 4, 5, 7, 9, 11] };
const KEYS = { C: 0, "C#": 1, Db: 1, D: 2, "D#": 3, Eb: 3, E: 4, F: 5, "F#": 6, Gb: 6, G: 7, "G#": 8, Ab: 8, A: 9, "A#": 10, Bb: 10, B: 11 };
let scale, root, pendingKeys = 0, walk = 5;
const nextFree = {};   // per voice, so one busy session's burst doesn't delay another's

// scale degree (can run past one octave) -> MIDI note number / Hz
function noteOf(deg, oct) {
  const n = scale.length, o = oct + Math.floor(deg / n), d = ((deg % n) + n) % n;
  return 12 * (o + 1) + root + scale[d];
}
const freq = (deg, oct) => Tone.Frequency(noteOf(deg, oct), "midi").toFrequency();
// A player, not a sequencer: each played note lands up to 4 ms late, a few cents off, at a slightly different
// strength. Identical notes on an exact grid are what make samples sound like MIDI.
const humanFreq = (deg, oct) => freq(deg, oct) * 2 ** ((Math.random() - 0.5) * 8 / 1200);
const humanMidi = (m) => Tone.Frequency(m, "midi").toFrequency() * 2 ** ((Math.random() - 0.5) * 8 / 1200);
const humanAt = (t) => t + Math.random() * 0.004;   // tight: at 174 bpm a 16th is only 86 ms
const humanVel = (v) => Math.min(1, v * (0.85 + Math.random() * 0.25));

// ---- Optional MIDI out: the same notes on your own synths. Off until a port is picked in Settings. ----
// Channels (0-based here): 0 = lead session, 1 = your typing, 2..5 = band voices 1..4 (MIDI ch 1, 2, 3-6).
const CH_LEAD = 0, CH_KEYS = 1, CH_BAND = 2, CH_MELODY = 6;   // 6 = MIDI ch 7, the DJ's melody
let midiAccess = null, midiOut = null, midiWanted = null, builtin = true, outLevel = 0, gate = { active: false, duck: false };

async function initMidi() {
  try { midiAccess = await navigator.requestMIDIAccess(); } catch (e) { console.warn(`midi: unavailable (${e.message})`); return; }
  const report = () => vt.midiPorts([...midiAccess.outputs.values()].map((o) => o.name));
  midiAccess.onstatechange = () => { report(); selectPort(midiWanted); };   // plugged in / out: re-find the chosen port
  report();
  selectPort(midiWanted);
}

function selectPort(name) {
  midiWanted = name;
  const next = (name && midiAccess && [...midiAccess.outputs.values()].find((o) => o.name === name && o.state === "connected")) || null;
  if (next === midiOut) return;
  const prev = midiOut;
  midiOut = next;   // switch first: the old port may be gone, and its all-notes-off may throw
  panic(prev);
  console.log(`midi: ${next ? `sending to ${next.name}` : name ? `waiting for ${name}` : "off"}`);
}

function panic(port = midiOut) {   // all notes off on every channel, so nothing hangs when the port changes or the app closes
  try { for (let ch = 0; ch < 16; ch++) port?.send([0xb0 | ch, 123, 0]); } catch {}   // an unplugged port throws
}

// AudioContext time -> performance.now() ms, so MIDI lands on the same beat as the audio.
function msAt(t) {
  const ts = Tone.getContext().rawContext.getOutputTimestamp();
  return ts.performanceTime + (t - ts.contextTime) * 1000;
}

function sendNote(ch, note, dur, at, vel, alert = false) {
  if (!midiOut || !gate.active || outLevel === 0) return;
  const v = Math.max(1, Math.min(127, Math.round(127 * vel * outLevel * (gate.duck && !alert ? 0.3 : 1))));
  const on = msAt(at);
  try {
    midiOut.send([0x90 | ch, note, v], on);
    midiOut.send([0x80 | ch, note, 0], on + Tone.Time(dur).toSeconds() * 1000);
  } catch (e) {   // the port went away: stop sending (a throw here would stop the Transport's loops)
    console.warn(`midi: ${midiOut.name} stopped (${e.message})`); midiOut = null;
  }
}

const playBuiltin = () => !midiOut || builtin;

// [offset in 8ths, instrument, degree, octave, duration, velocity?]
const PHRASES = {
  read: () => [[0, "bell", Math.floor(Math.random() * 5), 5, "8n"]],
  edit: () => { const d = Math.floor(Math.random() * 5); return [[0, "ep", d, 4, "4n"], [0, "ep", d + 2, 4, "4n"]]; },
  bash: () => [[0, "knock", Math.random() < 0.5 ? 0 : 3, 4, "8n"]],   // a woody "tok" above the bass (octave 2 was a second bass line)
  fail: () => [[0, "dark", 1, 2, "4n"], [1, "dark", 0, 2, "2n"]],
  permission: () => [[0, "bell", 3, 5, "4n"], [1, "bell", 0, 6, "2n"]],
  // Win stingers: the only big moments. Tests passed = run up two octaves into a full chord; commit = a short cadence.
  win: () => [
    ...[0, 1, 2, 3, 4, 5, 6, 7].map((d, i) => [i / 2, "bell", d, 5, "16n", 0.9]),
    [4, "ep", 0, 4, "1n", 1], [4, "ep", 2, 4, "1n", 1], [4, "ep", 4, 4, "1n", 1], [4, "bell", 0, 6, "2n", 1],
  ],
  commit: () => [
    [0, "ep", 3, 3, "4n", 0.9], [0, "ep", 5, 3, "4n", 0.9],
    [2, "ep", 0, 4, "1n", 1], [2, "ep", 2, 4, "1n", 1], [2, "ep", 4, 4, "1n", 1], [2, "bell", 0, 6, "2n", 1],
  ],
  stop: () => [[0, "bell", 0, 5, "8n"], [1, "bell", 1, 5, "8n"], [2, "bell", 3, 5, "8n"], [3, "bell", 4, 5, "8n"], [4, "bell", 0, 6, "2n"]],
};

// A section can carry its own key/scale (e.g. a pack's major sections); otherwise the pack's.
function setKey(manifest, section = {}) {
  scale = SCALES[section.scale ?? manifest.scale] ?? SCALES["minor-pentatonic"];
  root = KEYS[section.key ?? manifest.key] ?? 2;
}

// Keys follow the mood: sections can say their mode ("minor" darker, "major" brighter). want: the mode the moment
// calls for, or null for any. Packs without modes (or without that mode) pick from all their sections.
// Never the same section twice in a row.
// allowed: the DJ's current set of sections (a Set of indices), used when it fits the mood.
function pickSection(manifest, want, last, rand = Math.random, allowed = null) {
  const all = manifest.sections.map((_, i) => i), fit = want ? all.filter((i) => manifest.sections[i].mode === want) : all;
  let pool = fit.length ? fit : all;
  const inSet = allowed ? pool.filter((i) => allowed.has(i)) : [];
  if (inSet.length > 1 || (inSet.length === 1 && inSet[0] !== last)) pool = inSet;
  const cand = pool.length > 1 ? pool.filter((i) => i !== last) : pool;
  return cand[Math.floor(rand() * cand.length)];
}

// ---- The DJ. Every ~5 minutes it mixes in the next "track": a new melody (a two-bar motif, played in whatever
// key is on), a new set of sections to rotate through, and a filter sweep up into it. A level change is a mix too. ----
const TRACK_S = 300, SET_SIZE = 3;
// A motif: 5-8 notes on eighths across two bars, walking the scale, landing home. [{ step (16ths), deg, len (16ths) }]
function makeMotif(rand = Math.random) {
  const n = 5 + Math.floor(rand() * 4), slots = new Set([0]);
  while (slots.size < n) slots.add(1 + Math.floor(rand() * 15));
  const at = [...slots].sort((a, b) => a - b);
  let deg = 5 + Math.floor(rand() * 3);
  return at.map((e, k) => {
    const step = [-2, -1, 0, 1, 2][Math.floor(rand() * 5)];
    deg = k === at.length - 1 ? 5 : Math.max(2, Math.min(10, deg + (deg >= 9 ? -Math.abs(step) || -1 : deg <= 3 ? Math.abs(step) || 1 : step)));   // turn back near the edges
    return { step: 2 * e, deg, len: Math.min(4, 2 * ((at[k + 1] ?? 16) - e)) };
  });
}
let motif = null, djSet = null, trackStart = -1e9, djFilter = null, sec = null;   // sec: the playing section { start, len, chords }

// The melody against the chords: strong beats and long notes land on a chord tone; any other note a half step from
// one steps onto it (that rub is what made the melody sound wrong over some chords). chord: MIDI notes, any octave.
const pcOf = (m) => ((m % 12) + 12) % 12;
function fitChord(midi, chord, strong) {
  if (!chord?.length) return midi;
  const pcs = new Set(chord.map(pcOf));
  if (pcs.has(pcOf(midi))) return midi;
  for (const d of strong ? [-1, 1, -2, 2, -3, 3] : [-1, 1]) if (pcs.has(pcOf(midi + d))) return midi + d;
  return midi;
}
const chordAt = (chords, frac) => (Array.isArray(chords) && chords.length ? chords[Math.max(0, Math.min(chords.length - 1, Math.floor(frac * chords.length)))] : null);
// A phrase is four times round the two-bar motif: the motif, an answer that ends on the fifth instead of home (a
// question), the motif again, then lifted. Every eighth time round it rests, so the tune breathes. -> MIDI, or null.
function melodyNote(mo, n, rep, oct, chord) {
  if (rep % 8 === 6) return null;
  const m = rep % 4 === 1 && n === mo.at(-1) ? noteOf(5, oct) - 5 : noteOf(n.deg + (rep % 4 === 3 ? 2 : 0), oct);
  return fitChord(m, chord, n.step % 8 === 0 || n.len >= 4);
}
function newTrack(time, shuffled = false) {
  motif = makeMotif();
  const all = pack.manifest.sections.map((_, i) => i).sort(() => Math.random() - 0.5);
  djSet = all.length > SET_SIZE ? new Set(all.slice(0, SET_SIZE)) : null;
  trackStart = Tone.now();
  if (time !== undefined) {   // sweep the bed up from muffled, like a DJ bringing a track in on the filter
    djFilter.frequency.cancelScheduledValues(time);
    djFilter.frequency.setValueAtTime(350, time);
    djFilter.frequency.exponentialRampToValueAtTime(20000, time + 6);
  }
  console.log(`dj: next track (sections ${djSet ? [...djSet].map((i) => pack.manifest.sections[i].name).join(", ") : "all"})`);
  if ((sound.shuffle || shuffled) && time !== undefined) roll(shuffled ? "button" : "next track");
  if (time !== undefined) vt.trackChanged();   // main may drop a genre call on it (live chops)
}
let lastWin = -1e9;   // Tone time of the last tests-passed / commit stinger
// Live: tense = minor; resolving, or within 90 s of a win = major; otherwise any.
// ---- Sound options (tray → Sound): melody, typing sound, mood, shuffle, fills. "auto" = the pack's own style. ----
let sound = { melody: "auto", typing: "auto", mood: "balanced", shuffle: false, fills: true }, rolled = null;   // rolled: a shuffle's picks
const MELODY = { on: { octave: 4, level: 1 }, low: { octave: 3, level: 0.55 }, off: { octave: 4, level: 0 } };
const choice = () => ({ ...sound, ...(rolled ?? {}) });
function effectiveStyle() {
  const st = { ...(pack?.manifest.style ?? {}) }, o = choice();
  if (MELODY[o.melody]) st.lead = { ...st.lead, ...MELODY[o.melody] };   // keeps the pack's lead sound (style.lead.synth)
  if (o.typing === "kalimba") delete st.typing; else if (o.typing === "low" || o.typing === "off") st.typing = o.typing;
  return st;
}
// The mixer or "Cues only" changed: the loops, the chops, and the melody (whose level follows the mood).
function levels(ramp) {
  for (const p of [pack, pending]) p?.bus.gain.rampTo(musicLevel(), ramp);
  liveDest?.gain.rampTo(chopLevel(), ramp);
  if (lastMood) apply(lastMood);
}
function applySound() { if (live) live.style = effectiveStyle(); if (lastMood) apply(lastMood); }
// Shuffle: new random picks (and a new melody), until the next shuffle or until you change an option. Anything you
// turned off (melody, typing) stays off.
function roll(why) {
  const pick = (a) => a[Math.floor(Math.random() * a.length)], keepOff = (k, v) => (sound[k] === "off" ? "off" : v);
  rolled = { melody: keepOff("melody", pick(["on", "on", "low", "low", "off"])), typing: keepOff("typing", pick(["kalimba", "low"])), mood: pick(["balanced", "brighter", "darker"]) };
  motif = makeMotif();
  applySound();
  vt.soundNow(rolled);
  console.log(`dj: shuffled (${why}): melody ${rolled.melody}, typing ${rolled.typing}, ${rolled.mood}`);
}

// Live: tense = minor; resolving, or within 90 s of a win = major; otherwise any. Mood shifts it: darker keeps to minor
// except right after a win; brighter leans major whenever nothing's tense.
function moodMode(m) {
  if (!m) return null;
  if (m.tension >= 0.3) return "minor";
  const won = Tone.now() - lastWin < 90, mood = choice().mood;
  if (mood === "darker") return won ? "major" : "minor";
  return won || m.vibe === "resolve" || mood === "brighter" ? "major" : null;
}
// Session songs: the story picks the key. Struggles in minor; the drop, the wind-down and the outro in major.
const ROLE_MODE = { struggle: "minor", breakthrough: "major", winding: "major", outro: "major" };
const ROLE_LEAD = { intro: 0.35, explore: 0.5, flow: 0.9, struggle: 0.25, breakthrough: 1, winding: 0.45, outro: 0.35 };   // melody level by story role

// Real recordings for the hits (CC0, samples/vcsl), decoded once: { kalimba: { "A4": AudioBuffer }, vibes: {...} }.
// Missing or unreadable: the synths below play instead.
let SAMPLES = null;
async function loadSamples() {
  try {
    const raw = await vt.loadSamples(), out = {};
    for (const [inst, notes] of Object.entries(raw ?? {})) {
      out[inst] = {};
      for (const [n, bytes] of Object.entries(notes)) out[inst][n] = await decode(bytes);
    }
    SAMPLES = out.kalimba && Object.keys(out.kalimba).length && out.vibes && Object.keys(out.vibes).length ? out : null;
  } catch (e) { console.warn(`samples: using synths (${e.message})`); }
  console.log(`samples: ${SAMPLES ? Object.entries(SAMPLES).filter(([, v]) => Object.keys(v).length).map(([k]) => k).join(" + ") : "synths"}`);
}

// The hit instruments, built on a given Tone context: the live one, or an offline one when rendering a session song.
function makeInstruments(dest, context) {
  const C = context ? { context } : {};   // never pass context: undefined (it would override Tone's default)
  const poly = (voice, options) => new Tone.PolySynth({ voice, options, maxPolyphony: context ? 512 : 32, ...C });   // offline: voices aren't freed while scheduling
  const sampler = (set, opts) => new Tone.Sampler({ urls: Object.fromEntries(Object.entries(set).map(([n, b]) => [n, new Tone.ToneAudioBuffer(b)])), ...opts, ...C });
  const verb = new Tone.Reverb({ decay: 3, wet: 0.3, ...C }).connect(dest);
  const delay = new Tone.FeedbackDelay({ delayTime: "8n.", feedback: 0.25, wet: 0.2, ...C }).connect(verb);
  const S = SAMPLES;
  const inst = {
    // your typing and the bells: kalimba; chords: vibraphone (synths if the samples are missing)
    key: S ? sampler(S.kalimba, { release: 0.5, volume: -6 }).connect(delay)
      : poly(Tone.Synth, { oscillator: { type: "triangle" }, envelope: { attack: 0.005, decay: 0.3, sustain: 0, release: 0.4 }, volume: -16 }).connect(delay),
    // typing in dark styles (manifest style.typing "low"): low vibraphone, filtered
    keyLow: S ? sampler(S.vibes, { release: 0.8, volume: -4 }).connect(new Tone.Filter({ frequency: 2600, type: "lowpass", ...C }).connect(delay))
      : poly(Tone.Synth, { oscillator: { type: "sine" }, envelope: { attack: 0.01, decay: 0.4, sustain: 0, release: 0.5 }, volume: -16 }).connect(delay),
    bell: S ? sampler(S.kalimba, { release: 1, volume: -12 }).connect(delay)
      : poly(Tone.FMSynth, { harmonicity: 3.01, modulationIndex: 6, envelope: { attack: 0.002, decay: 1.2, sustain: 0, release: 1 }, modulationEnvelope: { attack: 0.002, decay: 0.3, sustain: 0, release: 0.3 }, volume: -20 }).connect(delay),
    ep: S ? sampler(S.vibes, { release: 1, volume: -9 }).connect(verb)
      : poly(Tone.FMSynth, { harmonicity: 1, modulationIndex: 2.5, envelope: { attack: 0.004, decay: 1.2, sustain: 0, release: 0.8 }, volume: -19 }).connect(verb),
    knock: new Tone.MembraneSynth({ pitchDecay: 0.015, octaves: 2, envelope: { attack: 0.001, decay: 0.12, sustain: 0 }, volume: -16, ...C }).connect(verb),
    // the DJ's melody: a soft lead with its own level (live: follows the mood; songs: set per section)
    lead: S ? sampler(S.vibes, { release: 0.8, volume: -9 })
      : new Tone.Synth({ oscillator: { type: "triangle8" }, envelope: { attack: 0.01, decay: 0.3, sustain: 0.35, release: 0.6 }, volume: -15, ...C }),
    // the melody in bass music and drum & bass (manifest style.lead.synth): a supersaw, three detuned saws with a gentle
    // filter sweep and a little glide, widened by chorus below (one plain saw sounded like a cheap preset)
    // drum & bass's melody (manifest style.lead.piano): the recorded upright piano, a little warmed
    pianoLead: S?.piano && Object.keys(S.piano).length ? sampler(S.piano, { release: 1.2, volume: -8 }) : null,
    // the melody on a pack's own keyboard (manifest style.lead.inst "rhodes" or "grand"), and your typing on it (style.typing).
    // Volumes measured to sit at the vibraphone lead's level (melody) and between kalimba and low vibes (typing).
    rhodesLead: S?.rhodes && Object.keys(S.rhodes).length ? sampler(S.rhodes, { release: 1.2, volume: -21 }) : null,
    grandLead: S?.grand && Object.keys(S.grand).length ? sampler(S.grand, { release: 1.2, volume: -2 }) : null,
    rhodesKey: S?.rhodes && Object.keys(S.rhodes).length ? sampler(S.rhodes, { release: 0.6, volume: -26 }).connect(delay) : null,
    grandKey: S?.grand && Object.keys(S.grand).length ? sampler(S.grand, { release: 0.8, volume: -9 }).connect(delay) : null,
    synthLead: new Tone.MonoSynth({ oscillator: { type: "fatsawtooth", count: 3, spread: 28 }, portamento: 0.03, filter: { Q: 1, type: "lowpass", rolloff: -24 },
      filterEnvelope: { attack: 0.02, decay: 0.4, sustain: 0.5, release: 0.4, baseFrequency: 700, octaves: 2.2 },
      envelope: { attack: 0.012, decay: 0.3, sustain: 0.75, release: 0.35 }, volume: -15, ...C }),
    // synthwave's melody while it builds (manifest style.lead.build "warmsaw"): one warm saw, filtered down, with a wide
    // chorus below. Not a supersaw. Volume measured to sit at the Rhodes lead's level.
    warmSaw: new Tone.MonoSynth({ oscillator: { type: "sawtooth" }, portamento: 0.05, filter: { Q: 2, type: "lowpass", rolloff: -24 },
      filterEnvelope: { attack: 0.08, decay: 0.6, sustain: 0.4, release: 0.6, baseFrequency: 600, octaves: 2 },
      envelope: { attack: 0.04, decay: 0.4, sustain: 0.75, release: 0.6 }, volume: -25, ...C }),
    // the edit, read and failure hits in hard styles (manifest style.hits "synth"): a soft, dark saw stab instead of
    // vibraphone and kalimba, in the background: no click on the attack, not much brightness
    stab: new Tone.PolySynth({ voice: Tone.MonoSynth, options: { oscillator: { type: "sawtooth" }, filter: { Q: 1, type: "lowpass" },
      filterEnvelope: { attack: 0.01, decay: 0.15, sustain: 0, release: 0.15, baseFrequency: 260, octaves: 1.5 },
      envelope: { attack: 0.012, decay: 0.22, sustain: 0, release: 0.15 } }, volume: -19, maxPolyphony: context ? 512 : 32, ...C }).connect(delay),
    // Claude's hits in drum & bass (manifest style.hits "tick"): no pitch at all, a soft band-passed noise tick on the beat
    tick: new Tone.NoiseSynth({ noise: { type: "pink" }, envelope: { attack: 0.004, decay: 0.09, sustain: 0 }, volume: -18, ...C })
      .connect(new Tone.Filter({ frequency: 1800, Q: 1.2, type: "bandpass", ...C }).connect(dest)),
    // typing in drum & bass (manifest style.typing "hat"): a short closed hat, so your keys ride the kit
    hat: new Tone.NoiseSynth({ noise: { type: "white" }, envelope: { attack: 0.001, decay: 0.035, sustain: 0 }, volume: -24, ...C })
      .connect(new Tone.Filter({ frequency: 7000, type: "highpass", ...C }).connect(dest)),
    // a failure: low vibraphone through a closed filter (a muffled, sinking tone)
    dark: S ? sampler(S.vibes, { release: 1.2, volume: -8 }).connect(new Tone.Filter({ frequency: 700, type: "lowpass", ...C }).connect(verb))
      : new Tone.MonoSynth({ oscillator: { type: "sawtooth" }, filter: { Q: 2, type: "lowpass" }, filterEnvelope: { attack: 0.01, decay: 0.4, sustain: 0.2, baseFrequency: 200, octaves: 2 }, envelope: { attack: 0.02, decay: 0.6, sustain: 0.3, release: 0.8 }, volume: -20, ...C }).connect(verb),
  };
  // Band voices (other sessions): one instrument each, quieter, panned off-centre, a bit wetter.
  // Each plays the same phrase shapes as the lead, on its own instrument and register.
  const bandVerb = new Tone.Reverb({ decay: 4, wet: 0.45, ...C }).connect(dest);
  // with samples, each band voice is a real instrument (kalimba or vibraphone) in its own register and place
  // (syn: its synth, also used in hard styles, manifest style.hits "synth", where a low vibraphone sounds like a second bass)
  // perc: the voice in drum & bass (style.hits "tick"): a recorded hat or shaker one-shot (its own per voice, panned),
  // so other sessions sit in the kit as percussion instead of a MIDI-sounding lead. tick: the same without samples.
  const voice = (pan, oct, synth, opts, real, band, one) => {
    const out = new Tone.Panner({ pan, ...C }).connect(bandVerb), syn = poly(synth, { ...opts, volume: -25 }).connect(out);
    const tick = new Tone.NoiseSynth({ noise: { type: "pink" }, envelope: { attack: 0.003, decay: 0.07, sustain: 0 }, volume: -24, ...C })
      .connect(new Tone.Filter({ frequency: band, Q: 1.5, type: "bandpass", ...C }).connect(out));
    const perc = S?.perc?.[one] ? sampler({ C4: S.perc[one] }, { release: 0.3, volume: -16 }).connect(out) : null;
    return { oct, synth: S ? sampler(S[real], { release: 0.8, volume: -21 }).connect(out) : syn, syn, tick, perc };
  };
  const band = [
    voice(-0.6, 0, Tone.FMSynth, { harmonicity: 4, modulationIndex: 1.5, envelope: { attack: 0.002, decay: 0.5, sustain: 0, release: 0.4 } }, "kalimba", 3200, "hat"),   // marimba-ish
    voice(0.6, 1, Tone.AMSynth, { harmonicity: 2, envelope: { attack: 0.003, decay: 0.6, sustain: 0, release: 0.6 } }, "vibes", 1200, "slap"),     // glassy
    voice(-0.3, -1, Tone.Synth, { oscillator: { type: "sine" }, envelope: { attack: 0.02, decay: 0.9, sustain: 0, release: 0.8 } }, "vibes", 650, "shake"),     // soft low
    voice(0.3, 0, Tone.Synth, { oscillator: { type: "square4" }, envelope: { attack: 0.003, decay: 0.25, sustain: 0, release: 0.3 } }, "kalimba", 2200, "hat2"),   // pluck
  ];
  const leadGain = new Tone.Gain({ gain: context ? 1 : 0, ...C }).connect(delay);
  inst.lead.connect(leadGain); inst.pianoLead?.connect(new Tone.Filter({ frequency: 3200, type: "lowpass", ...C }).connect(leadGain));
  inst.rhodesLead?.connect(leadGain); inst.grandLead?.connect(new Tone.Filter({ frequency: 5000, type: "lowpass", ...C }).connect(leadGain)); inst.synthLead.connect(new Tone.Chorus({ frequency: 1.2, delayTime: 3.5, depth: 0.6, wet: 0.5, ...C }).connect(leadGain).start());
  inst.warmSaw.connect(new Tone.Chorus({ frequency: 0.8, delayTime: 4, depth: 0.6, wet: 0.6, spread: 180, ...C }).connect(leadGain).start());
  // style: the playing pack's manifest "style" (how these instruments behave in it), set when the pack or section changes
  return { inst, band, leadGain, delay, style: {}, ready: Promise.all([verb.ready, bandVerb.ready]) };
}

// Plays one phrase at time t (seconds on the set's context). live: also obey the MIDI settings and send MIDI.
const DUR8 = { "16n": 0.5, "8n": 1, "4n": 2, "2n": 4, "1n": 8 };   // note lengths in 8ths
// collect: an array to record the notes into (for the FL Studio export's MIDI file).
const instName = (st, name) => ((st.hits === "synth" || st.hits === "tick") && (name === "ep" || name === "bell" || name === "dark") ? (st.hits === "tick" ? "tick" : "stab") : (name === "bell" && st.bells) || name);
function playPhrase(set, phrase, voice, t, e8, live, collect) {
  const band = set.band[voice - 1];
  if (voice && !band) return;
  const hard = set.style.hits === "synth" || set.style.hits === "tick";   // band voices: synths, and nothing below octave 4 (the bass's range)
  for (const [off, name, deg, oct, dur, vel = 0.8] of phrase) {
    const at = t + off * e8, o = band ? Math.min(6, Math.max(hard ? 4 : 3, oct + band.oct)) : hard && name === "dark" ? oct + 2 : oct, v = (band ? vel * 0.85 * (set.style.bandLevel ?? 1) : vel) * (set.style.hitLevel ?? 1) * (set === live || set === alerts ? (band ? mix.band : mix.hits) : 1);   // hitLevel: quieter hits (extreme focus); the mixer only moves the live ones
    const one = band && set.style.hits === "tick", ins = band ? (one ? band.perc ?? band.tick : hard ? band.syn : band.synth) : set.inst[instName(set.style, name)];
    if (!live || playBuiltin()) {
      if (one || ins instanceof Tone.NoiseSynth) {   // unpitched: a chord's notes are one hit, and times only move forward
        const when = humanAt(at);
        if (when - (ins.lastAt ?? -1) >= 0.03) {
          ins.lastAt = when;
          ins instanceof Tone.NoiseSynth ? ins.triggerAttackRelease("16n", when, humanVel(v)) : ins.triggerAttackRelease("C4", "8n", when, humanVel(v));
        }
      } else ins.triggerAttackRelease(humanFreq(deg, o), dur, humanAt(at), humanVel(v));
    }
    if (live) sendNote(band ? CH_BAND + voice - 1 : CH_LEAD, noteOf(deg, o), dur, at, v, set === alerts);
    collect?.push({ ch: band ? CH_BAND + voice - 1 : CH_LEAD, note: noteOf(deg, o), t: at, dur: (DUR8[dur] ?? 1) * e8, vel: v });
  }
}

let live = null;   // the live instrument set
// "Needs you" and each project's motif: a bell of their own that goes around the dip, so a reminder isn't played at a
// fifth of its volume, and one that every pack shares, so you always know it. The band voices play it too.
let alerts = null;
function makeAlerts(dest) {
  const verb = new Tone.Reverb({ decay: 3, wet: 0.3 }).connect(dest);
  // loud on purpose: it has to stand over the dipped music, and it peaked at under half its level 11 dB lower
  const bell = (SAMPLES ? new Tone.Sampler({ urls: Object.fromEntries(Object.entries(SAMPLES.kalimba).map(([n, b]) => [n, new Tone.ToneAudioBuffer(b)])), release: 1, volume: -1 })
    : new Tone.PolySynth({ voice: Tone.FMSynth, options: { harmonicity: 3.01, modulationIndex: 6, envelope: { attack: 0.002, decay: 1.2, sustain: 0, release: 1 }, modulationEnvelope: { attack: 0.002, decay: 0.3, sustain: 0, release: 0.3 }, volume: -11 }, maxPolyphony: 32 })).connect(verb);
  return { inst: { bell }, band: live.band.map(() => ({ oct: 0, synth: bell })), style: {} };
}
// the melody's instrument: style.lead.inst ("synth", "piano", "rhodes", "grand", "warmsaw"; the older style.lead.synth / .piano
// flags still work), falling back to the vibraphone lead when that instrument's samples are missing. style.lead.build: another
// instrument that takes the melody over while the music builds (synthwave: the Rhodes hands over to the warm saw).
const LEADS = { synth: "synthLead", piano: "pianoLead", rhodes: "rhodesLead", grand: "grandLead", warmsaw: "warmSaw" };
const leadOf = (set, building = false) => {
  const l = set.style.lead ?? {}, base = set.inst[LEADS[l.inst ?? (l.synth ? "synth" : l.piano ? "piano" : "")]] ?? set.inst.lead;
  return (building && set.inst[LEADS[l.build]]) || base;
};
// your typing's instrument and octave: style.typing "low" (low vibraphone), a pack keyboard ("rhodes", "grand"), else kalimba
const keysOf = (set) => (set.style.typing === "low" ? [set.inst.keyLow, 3] : set.inst[`${set.style.typing}Key`] ? [set.inst[`${set.style.typing}Key`], 4] : [set.inst.key, 4]);

function initHits(dest, manifest) {
  setKey(manifest);
  live = makeInstruments(dest);
  // Swing (manifest style.swing, 0..1; jazz is 1): the off-beat 8th moves to the last third of the beat (triplet
  // feel) and the last 16th leans late with it. tick = 16ths since the start.
  const tick16 = (time) => { const tr = Tone.getTransport(); return Math.round(tr.getTicksAtTime(time) / (tr.PPQ / 4)); };
  const swung = (time, tick) => {
    const sw = live.style.swing, s = tick % 4, B = 60 / Tone.getTransport().bpm.value;
    return sw ? time + sw * (s === 2 ? B / 6 : s === 3 ? B / 12 : 0) : time;
  };
  // Typing: any keys since the last 16th -> one note, wandering the scale. Density follows your typing rate.
  Tone.getTransport().scheduleRepeat((time) => {
    if (!pendingKeys || cues) { pendingKeys = 0; return; }
    const tick = tick16(time);
    if (live.style.swing && tick % 2) return;   // swung: keys wait for the next 8th (straight 16ths would fight the swing)
    time = swung(time, tick);
    pendingKeys = 0;
    walk = Math.max(0, Math.min(10, walk + [-2, -1, -1, 1, 1, 2][Math.floor(Math.random() * 6)]));
    const vel = 0.5 + Math.random() * 0.3;
    if (live.style.typing === "off") return;
    const [keys, o] = keysOf(live);
    const heard = Math.min(1, vel * mix.typing);   // the mixer's level for typing; MIDI keeps the played velocity
    if (playBuiltin()) live.style.typing === "hat" ? live.inst.hat.triggerAttackRelease("32n", humanAt(time), heard)
      : keys.triggerAttackRelease(humanFreq(walk, o), "16n", humanAt(time), heard);
    sendNote(CH_KEYS, noteOf(walk, o), "16n", time, vel);
  }, "16n");
  // The DJ's melody: the current motif on a two-bar loop, phrased in fours and fitted to the section's chords.
  Tone.getTransport().scheduleRepeat((time) => {
    if (!motif || cues) return;
    const tick = tick16(time);
    if (tick % 32 === 0) live.building = lastMood?.vibe === "build";   // the build lead takes over (or hands back) at the loop's start
    const n = motif.find((x) => x.step === tick % 32);
    if (!n) return;
    time = swung(time, tick);
    const o = live.style.lead?.octave ?? 4, m = melodyNote(motif, n, Math.floor(tick / 32), o, sec && chordAt(sec.chords, (time - sec.start) / sec.len));
    if (m === null) return;
    const dur = n.len * Tone.Time("16n").toSeconds(), vel = humanVel(n.step % 4 ? 0.5 : 0.68);   // accents on the beat
    if (playBuiltin()) leadOf(live, live.building).triggerAttackRelease(humanMidi(m), dur, humanAt(time), vel);
    sendNote(CH_MELODY, m, dur, time, vel);
  }, "16n");
}

// h: { kind, voice } where voice 0 = lead session, 1..4 = band sessions.
// motif (main sends it for "needs you" and "done"): the project's three notes, played just before the phrase.
function hit({ kind, voice = 0, motif: own = null }) {
  if (asleep()) return;   // nothing to hear: don't queue notes for the moment it wakes
  if (kind === "key") { pendingKeys++; return; }
  if (cues && !CUES.has(kind)) return;
  const phrase = PHRASES[kind]?.();
  if (!phrase || !live || (voice && !live.band[voice - 1])) return;
  if (kind === "win" || kind === "commit") lastWin = Tone.now();   // brighter sections for a while
  const e8 = Tone.Time("8n").toSeconds();
  const t = Math.max(Tone.getTransport().nextSubdivision("8n"), nextFree[voice] ?? 0);   // bursts queue up on the grid instead of piling on one beat
  if (t - Tone.now() > 2) return;                                                       // backlog: drop rather than lag behind the work
  if (own) playPhrase(alerts, own.notes.map((d, i) => [own.at[i], "bell", d, 5, "8n", 0.7]), voice, t, e8, true);
  const at = own ? t + 2 * e8 : t;
  playPhrase(kind === "permission" ? alerts : live, phrase, voice, at, e8, true);
  nextFree[voice] = at + e8;
}

// ---- Stereo stage and master bus ----
// Pack files are mono. Each layer is widened on the way out: below `from` Hz it stays in the middle (kick, bass),
// above it a side signal (the layer's highs, a few ms late) is added to the left and taken from the right. Mono-safe:
// L + R is the original. Keys lean a little right, the resolve layer a little left. Stereo packs (your own FL
// exports) are left as they are.
const STAGE = {
  ambient: { width: 0.6, from: 250, ms: 17 }, keys: { width: 0.5, from: 300, ms: 11, pan: 0.15 },
  resolve: { width: 0.55, from: 300, ms: 14, pan: -0.15 }, beat: { width: 0.7, from: 5000, ms: 9 },   // beat: only hats and cymbals spread
};
function widen(C, layer, dest) {
  const st = STAGE[layer] ?? { width: 0.4, from: 300, ms: 12 };
  const input = new Tone.Gain({ gain: 1, ...C }), merge = new Tone.Merge({ ...C }), pan = new Tone.Panner({ pan: st.pan ?? 0, channelCount: 2, ...C });   // Tone's Panner is mono by default: it would fold the width away
  const hp = new Tone.Filter({ frequency: st.from, type: "highpass", ...C }), late = new Tone.Delay({ delayTime: st.ms / 1000, maxDelay: 0.05, ...C });
  const side = new Tone.Gain({ gain: st.width, ...C }), anti = new Tone.Gain({ gain: -st.width, ...C });
  input.connect(merge, 0, 0); input.connect(merge, 0, 1);
  input.chain(hp, late); late.fan(side, anti);
  side.connect(merge, 0, 0); anti.connect(merge, 0, 1);
  merge.chain(pan, dest);
  return { input, dispose: () => [input, merge, pan, hp, late, side, anti].forEach((n) => n.dispose()) };
}
// Master bus, the last stage before the volume: a low cut (sub rumble nobody hears but the limiter would react to),
// a gentle glue compressor so the packs, hits, melody and chops sound like one mix, and a limiter so nothing clips.
function masterBus(C, dest) {
  const limiter = new Tone.Limiter({ threshold: -1, ...C }).connect(dest);
  const trim = new Tone.Gain({ gain: 0.75, ...C }).connect(limiter);   // the browser's compressor adds its own make-up gain (~+3.6 dB); take most back
  const glue = new Tone.Compressor({ threshold: -18, ratio: 2, attack: 0.03, release: 0.25, knee: 8, ...C }).connect(trim);
  const lowCut = new Tone.Filter({ frequency: 28, type: "highpass", ...C }).connect(glue);
  return { input: lowCut, output: limiter, glue };
}
let mbus = null;   // the live master bus

// ---- Packs. One plays at a time; a new one is loaded in the background and swapped in at a section boundary. ----
const decode = (d) => Tone.getContext().decodeAudioData(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength));

// One gain per layer (all into the pack's bus); one player per layer per section, all feeding that layer's gain.
async function buildPack({ manifest, files }) {
  const bus = new Tone.Gain(musicLevel()).connect(filter), gains = {}, layers = [], sections = [], decoded = [];
  for (const sec of manifest.sections) decoded.push(await Promise.all(Object.entries(sec.files).map(async ([layer, file]) => [layer, await decode(files[file])])));
  const stereo = decoded.flat().some(([, b]) => b.numberOfChannels > 1);   // a stereo pack brings its own stage
  for (const [name, { mix }] of Object.entries(manifest.layers)) {
    const stage = stereo ? null : widen({}, name, bus), into = stage ? stage.input : bus;
    const lp = name === "beat" ? new Tone.Filter({ frequency: 20000, type: "lowpass", rolloff: -24 }).connect(into) : null;   // breakdowns close it
    const pump = PUMPED.includes(name) && manifest.pump > 0 ? new Tone.Gain(1).connect(lp ?? into) : null, arr = new Tone.Gain(1).connect(pump ?? lp ?? into);
    gains[name] = new Tone.Gain(0).connect(arr);
    layers.push({ name, gain: gains[name], mix, stage, lp, pump, arr });
  }
  for (const secBufs of decoded) sections.push(secBufs.map(([layer, b]) => new Tone.Player(new Tone.ToneAudioBuffer(b)).connect(gains[layer])));
  const fills = [];   // one-bar drum fills, into the beat layer (so they follow its level)
  if (gains.beat) for (const file of (manifest.fills ?? []).filter((x) => files[x])) fills.push(new Tone.Player(new Tone.ToneAudioBuffer(await decode(files[file]))).connect(gains.beat));
  const arrOf = Object.fromEntries(Object.keys(manifest.layers).map((name, k) => [name, layers[k].arr.gain]));
  return { manifest, bus, layers, sections, fills, beatLp: layers.find((l) => l.lp)?.lp, beatGain: gains.beat,
    stage: { arr: arrOf, pumps: layers.filter((l) => l.pump).map((l) => l.pump.gain) } };
}

function disposePack(p) {
  for (const players of p.sections) for (const pl of players) pl.dispose();
  for (const pl of p.fills) pl.dispose();
  for (const l of p.layers) for (const node of [l.gain, l.stage, l.lp, l.pump, l.arr]) node?.dispose();
  p.bus.dispose();
}

let pending = null, nextTick = 0, current = -1, loadId = 0;

// Fills and breakdowns (tray → Sound): most sections end in one of the pack's drum fills, over their last bar. Now
// and then, while building (never twice running), a section is a breakdown: the beat layer filtered down to its thump,
// then opened back up over the last two bars into a fill.
const FILL_P = 0.6, BREAK_P = 0.15;
let lastBreak = false, fillId = null, boundaryId = null, skipping = false;
function dressSection(time, manifest, transport) {
  if (sound.fills === false || !pack.fills.length) return false;
  const bar = 4 * 60 / manifest.bpm, end = time + manifest.bars * bar;
  const brk = !lastBreak && !!pack.beatLp && !!lastMood?.active && lastMood.vibe === "build" && Math.random() < BREAK_P;
  lastBreak = brk;
  if (brk) {
    const f = pack.beatLp.frequency;
    f.setValueAtTime(20000, time); f.exponentialRampToValueAtTime(300, time + bar);
    f.setValueAtTime(300, end - 2 * bar); f.exponentialRampToValueAtTime(20000, end - 0.05);
    console.log("section: breakdown");
  }
  if (brk || Math.random() < FILL_P) {   // on the transport (from this section's start tick), so a skip can cancel it
    const fill = pack.fills[Math.floor(Math.random() * pack.fills.length)];
    fillId = transport.scheduleOnce((t) => fill.start(t), `${nextTick + (manifest.bars - 1) * 4 * transport.PPQ}i`);
  }
  return brk;
}

const PUMPED = ["ambient", "resolve"];   // sustained layers only: a stab that lands with a kick would lose its attack and swell in late
// ---- Inside a section: the pump (pads and the resolve layer dip on every kick and swell back, as a producer's
// sidechain would; as deep as the pack says, scaled by how loud the drums are) and, most sections, one move so a loop
// doesn't play the same way twice running. Moves are [from, to] spans of the section a layer sits out. ----
const MOVES = {
  keysLate: { keys: [[0, 0.5]] },                        // the keys sit out the first half
  padsGap: { ambient: [[0.25, 0.75]] },                  // the pads drop out in the middle
  drumsLate: { beat: [[0, 0.25]] },                      // the drums come in after the first quarter
  strip: { ambient: [[0.75, 1]], keys: [[0.75, 1]] },    // just drums and bass for the last quarter, into the next part
};
const MOVE_P = 0.6;
function pickMove(last, layers, rand = Math.random) {
  if (rand() >= MOVE_P) return null;
  const ok = Object.keys(MOVES).filter((k) => k !== last && Object.keys(MOVES[k]).every((l) => layers.includes(l)));
  return ok.length ? ok[Math.floor(rand() * ok.length)] : null;
}
// stage: { arr: { layer: gain Param }, pumps: [gain Param] }; kicks: in beats from t0; depth 0..1
function arrange(stage, t0, len, beatS, move, kicks, depth) {
  for (const p of [...Object.values(stage.arr), ...stage.pumps]) { p.cancelScheduledValues(t0); p.setValueAtTime(1, t0); }
  for (const [layer, spans] of Object.entries(MOVES[move] ?? {})) for (const [a, b] of spans) {
    const p = stage.arr[layer], fade = layer === "beat" ? 0.01 : beatS;   // drums cut on the bar; pads and keys ease
    if (!p) continue;
    if (a > 0) { p.setValueAtTime(1, t0 + a * len - fade); p.linearRampToValueAtTime(0, t0 + a * len); } else p.setValueAtTime(0, t0);
    if (b < 1) { p.setValueAtTime(0, t0 + b * len - fade); p.linearRampToValueAtTime(1, t0 + b * len); }
  }
  if (depth > 0.01) kicks.forEach((k, j) => {
    const t = t0 + k * beatS, next = j + 1 < kicks.length ? t0 + kicks[j + 1] * beatS : t0 + len;
    const back = Math.min(t + 0.7 * beatS, next - 0.003);
    for (const p of stage.pumps) { p.setValueAtTime(1, t); p.linearRampToValueAtTime(1 - depth, t + 0.01); p.exponentialRampToValueAtTime(1, back); }
  });
}
let lastMove = null;

// Shuffle button (and tray → Shuffle now): new picks, a new melody and a new set of sections, mixed in on the filter
// from the next bar instead of whenever this section ends. Close to the end, the coming boundary does it.
function shuffleNow() {
  const transport = Tone.getTransport(), barT = 4 * transport.PPQ;
  const at = Math.ceil((transport.ticks + transport.PPQ / 2) / barT) * barT;   // at least half a beat away
  skipping = true;
  if (!pack || current < 0 || transport.state !== "started" || at >= nextTick) return;
  transport.clear(boundaryId);
  if (fillId !== null) transport.clear(fillId);
  const playing = pack.sections[current], lp = pack.beatLp;
  nextTick = at;
  boundaryId = transport.scheduleOnce((time) => {
    for (const p of playing) { p.fadeOut = 0.08; p.stop(time); }
    lp?.frequency.cancelScheduledValues(time); lp?.frequency.setValueAtTime(20000, time);   // out of any breakdown
    boundary(time);
  }, `${at}i`);
}

// At every section boundary: swap in a waiting pack (new tempo + key from this exact moment; the old pack's last
// section keeps ringing out under it), then start a random section other than the last one. Boundaries are chained
// in ticks, so they stay on the bar line through tempo changes and packs of different lengths.
function boundary(time) {
  const transport = Tone.getTransport(), swapped = !!pending;
  if (pending) {
    const old = pack;
    pack = pending; pending = null; current = -1;
    transport.bpm.setValueAtTime(pack.manifest.bpm, time);
    setKey(pack.manifest);
    old.bus.gain.setValueAtTime(musicLevel(), time);
    old.bus.gain.linearRampToValueAtTime(0, time + 4);
    setTimeout(() => disposePack(old), 9000);
    // new layers ramp in from silence over RAMP seconds, starting at the boundary (ramps run on "now", so wait for it)
    setTimeout(() => lastMood && apply(lastMood), Math.max(0, (time - Tone.now()) * 1000));
    vt.packActive(pack.manifest.name);
    if (live) { live.style = effectiveStyle(); live.delay.delayTime.setValueAtTime(0.75 * 60 / pack.manifest.bpm, time); }   // echoes on the new tempo's dotted 8th
    console.log(`pack: now playing ${pack.manifest.name} @ ${pack.manifest.bpm} bpm`);
  }
  if (swapped || skipping || (Tone.now() - trackStart > TRACK_S && lastMood?.active)) newTrack(time, skipping);
  skipping = false;
  const { manifest, sections } = pack;
  const want = moodMode(lastMood), i = pickSection(manifest, want, current, Math.random, djSet);
  current = i;
  setKey(manifest, manifest.sections[i]);   // hits and typing follow the section's key from here
  for (const p of sections[i]) p.start(time);
  fillId = null;
  const brk = dressSection(time, manifest, transport), beatS = 60 / manifest.bpm;
  lastMove = brk || sound.fills === false ? null : pickMove(lastMove, Object.keys(manifest.layers));
  sec = { start: time, len: manifest.bars * 4 * beatS, chords: manifest.sections[i].chords };
  arrange(pack.stage, time, sec.len, beatS, lastMove, manifest.sections[i].kicks ?? [], (manifest.pump ?? 0) * Math.min(1, (pack.beatGain?.gain.value ?? 0) / 0.5));
  console.log(`section ${manifest.sections[i].name}${manifest.sections[i].mode ? ` (${manifest.sections[i].mode}${want ? `, wanted ${want}` : ""})` : ""}${lastMove ? `, ${lastMove}` : ""}`);
  nextTick += manifest.bars * 4 * transport.PPQ;   // 4/4
  boundaryId = transport.scheduleOnce(boundary, `${nextTick}i`);
}

async function switchPack(name) {
  const id = ++loadId;
  let next;
  try { next = await buildPack(await vt.loadPack(name)); }
  catch (e) { console.error(`pack ${name} failed to load: ${e.message}`); if (id === loadId) vt.packFailed(name); return; }
  if (id !== loadId) { disposePack(next); return; }   // a newer choice came in while this one loaded
  if (pending) disposePack(pending);
  pending = next;
  console.log(`pack: ${name} loaded, switching at the next section`);
}

// ---- MP3 helpers (lamejs, loaded by engine.html) ----
function toInt16(f, gain = 1) {
  const o = new Int16Array(f.length);
  for (let i = 0; i < f.length; i++) { const s = Math.max(-1, Math.min(1, f[i] * gain)); o[i] = s < 0 ? s * 32768 : s * 32767; }
  return o;
}
const bytesOf = (i8) => new Uint8Array(i8.buffer, i8.byteOffset, i8.length);

// ---- Recorder: what you hear (before the volume setting) as an MP3. Muted or silent stretches are left out. ----
let rec = null, tapLoaded = false;

async function setRecording(on) {
  const ctx = Tone.getContext().rawContext;
  if (on && !rec) {
    if (!tapLoaded) { await ctx.audioWorklet.addModule("recorder-worklet.js"); tapLoaded = true; }
    const node = new AudioWorkletNode(ctx, "vt-tap", { channelCount: 2, channelCountMode: "explicit" });
    const sink = ctx.createGain();
    sink.gain.value = 0;
    node.connect(sink).connect(ctx.destination);   // keeps the tap pulled by the graph, silently
    mbus.output.connect(node);   // after the master bus: the mix as you hear it
    const enc = new lamejs.Mp3Encoder(2, ctx.sampleRate, 192);
    node.port.onmessage = ({ data: [L, R] }) => {
      if (outLevel === 0) return;   // muted: nothing to hear, nothing to keep
      let peak = 0;
      for (let i = 0; i < L.length; i += 8) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
      if (peak < 1e-4) return;      // music idle: leave the silence out
      const mp3 = enc.encodeBuffer(toInt16(L), toInt16(R));
      if (mp3.length) vt.recordData(bytesOf(mp3));
    };
    rec = { node, sink, enc };
    console.log("recording: on");
  } else if (!on && rec) {
    mbus.output.disconnect(rec.node);
    rec.node.port.onmessage = null;
    rec.node.disconnect(); rec.sink.disconnect();
    const tail = rec.enc.flush();
    rec = null;
    if (tail.length) vt.recordData(bytesOf(tail));
    vt.recordEnd();
    console.log("recording: off");
  }
}

// ---- Session song: a whole work block told as a 2-4 minute track, rendered offline. ----
// The log has one entry per active second: { e: energy, x: tension, v: vibe, k: keys, h: [[hit, voice]], p: pack }.
// The song tells the block's story: an intro, exploring, flow (building), struggle (things failing), the
// breakthrough (the first pass after a struggle: a half-bar dropout, then the drop), and a commit into the outro.
const SONG_SR = 44100;
const avg = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const BREAK_WINDOW_S = 300;   // a pass within 5 minutes of 2+ failures is a breakthrough
const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;

function songPlan(entries, startPack, project) {
  let p = startPack;
  for (const e of entries) { if (e.p) p = e.p; e.pack = p; }
  const T = entries.length, N = Math.max(4, Math.min(10, Math.round(T / 300)));   // about one section per 5 active minutes

  // Story moments, in active seconds.
  const breaks = [];
  let recentFails = 0, lastFail = -1e9, lastCommit = -1;
  entries.forEach((e, i) => {
    if (i - lastFail > BREAK_WINDOW_S) recentFails = 0;
    for (const [k] of e.h || []) {
      if (k === "fail") { recentFails++; lastFail = i; }
      if (k === "win" && recentFails >= 2) { breaks.push(i); recentFails = 0; }
      if (k === "commit") lastCommit = i;
    }
  });
  // Equal cuts, then move the nearest cut onto each breakthrough so the drop lands on a section start.
  const cuts = Array.from({ length: N + 1 }, (_, k) => Math.floor(k * T / N)), dropAt = new Set();
  for (const b of breaks) {
    let j = 0, best = Infinity;
    for (let c = 1; c < N; c++) if (cuts[c - 1] < b && b < cuts[c + 1] && Math.abs(cuts[c] - b) < best) { best = Math.abs(cuts[c] - b); j = c; }
    if (j) { cuts[j] = b; dropAt.add(j); }
  }

  const slices = [];
  for (let k = 0; k < N; k++) {
    const part = entries.slice(cuts[k], cuts[k + 1]), count = {}, n = { fail: 0, win: 0, commit: 0, read: 0, edit: 0, bash: 0 };
    for (const e of part) { count[e.pack] = (count[e.pack] || 0) + 1; for (const [h] of e.h || []) if (h in n) n[h]++; }
    const es = part.map((e) => e.e);
    slices.push({
      part, from: cuts[k], n, pack: Object.entries(count).sort((a, b) => b[1] - a[1])[0]?.[0] ?? startPack,
      energy: 0.7 * avg(es) + 0.3 * Math.max(0, ...es), tension: avg(part.map((e) => e.x || 0)),
      buildFrac: part.filter((e) => e.v === "build").length / Math.max(1, part.length),
    });
  }
  // Stretch energy across the song so it has an arc, then let each section's role shape it.
  const lo = Math.min(...slices.map((s) => s.energy)), hi = Math.max(...slices.map((s) => s.energy));
  for (const s of slices) s.energy = hi - lo < 0.05 ? 0.45 : 0.15 + 0.7 * (s.energy - lo) / (hi - lo);
  slices.forEach((s, k) => {
    s.role = k === 0 ? "intro" : dropAt.has(k) ? "breakthrough" : s.n.fail >= 2 || s.tension >= 0.25 ? "struggle"
      // building: in build mode a third of the time, 1+ edit a minute, or high energy with 1+ edit/command a minute
      : s.buildFrac >= 0.35 || s.n.edit >= s.part.length / 60 || (s.energy >= 0.55 && s.n.edit + s.n.bash >= s.part.length / 60) ? "flow" : "explore";
    if (s.role === "intro") Object.assign(s, { energy: Math.min(s.energy, 0.3), vibe: "explore" });
    if (s.role === "explore") s.vibe = "explore";
    if (s.role === "flow") Object.assign(s, { energy: Math.max(s.energy, 0.55), vibe: "build" });
    if (s.role === "struggle") Object.assign(s, { energy: Math.min(s.energy, 0.45), tension: Math.max(s.tension, 0.55), vibe: "explore" });
    if (s.role === "breakthrough") { Object.assign(s, { energy: 1, tension: 0, vibe: "build" }); slices[k - 1].dropout = true; }   // the song's one full-tilt moment
  });
  // A commit near the end leads straight into the outro instead of landing mid-section.
  if (lastCommit >= 0.75 * T) { slices[N - 1].commitEnd = true; slices.commitIdx = lastCommit; }
  slices.push({ part: [], from: T, n: {}, pack: slices[N - 1].pack, energy: 0.3, tension: 0, vibe: "resolve", role: "outro" });

  // Words for the track notes.
  let prevLabel = null;
  slices.forEach((s, k) => {
    const changed = k > 0 && s.pack !== slices[k - 1].pack ? ` (${s.pack})` : "";
    s.label = {
      intro: s.n.read > s.n.edit ? `Intro: reading the ${project} code` : `Intro: getting into ${project}`,
      explore: k === slices.length - 2 ? "Winding down" : "Exploring", flow: `Building${changed}`,
      struggle: `Struggling: ${s.n.fail || "a few"} failure${s.n.fail === 1 ? "" : "s"}`,
      breakthrough: "Breakthrough: tests pass", outro: "Resolve",
    }[s.role];
    if (s.label === prevLabel) s.label = null; else prevLabel = s.label;   // "Building", "Building" reads as one stretch
  });
  return slices;
}

// Hits from one stretch, placed proportionally on that section's grid. Wins and commits always make it in;
// everything else is thinned to at most one phrase per two beats. Typing becomes short runs where you typed.
// Story staging: a breakthrough opens on the win stinger; the half bar before it drops out; a final commit
// lands on the last two beats before the outro.
function placeHits(set, s, m, commitIdx, collect) {
  const e8 = 60 / m.bpm / 2, steps = Math.floor(s.len / e8), used = new Set(), queue = [];
  const play = (kind, voice, step) => { const ph = PHRASES[kind]?.(); if (ph) queue.push({ ph, voice, step }); used.add(`${voice}:${step}`); };
  const flush = () => queue.sort((a, b) => a.step - b.step).forEach(({ ph, voice, step }) => playPhrase(set, ph, voice, s.start + step * e8, e8, false, collect));
  if (s.role === "outro") { play("stop", 0, 4); flush(); return; }
  const last = s.dropout ? steps - 4 : steps;   // nothing in the dropout
  const hits = [];
  s.part.forEach((e, idx) => (e.h || []).forEach(([kind, voice]) => {
    if (kind === "commit" && s.from + idx === commitIdx) return;   // moved to the end of the song
    hits.push({ kind, voice: voice || 0, pos: idx / Math.max(1, s.part.length) });
  }));
  if (s.role === "breakthrough") { play("win", 0, 0); const w = hits.findIndex((h) => h.kind === "win"); if (w >= 0) hits.splice(w, 1); }
  if (s.commitEnd) play("commit", 0, steps - 4);
  const big = hits.filter((h) => h.kind === "win" || h.kind === "commit");
  const rest = hits.filter((h) => !big.includes(h) && h.kind !== "stop" && h.kind !== "permission");
  const cap = Math.floor(last / 4);
  const picked = rest.length <= cap ? rest : Array.from({ length: cap }, (_, j) => rest[Math.floor(j * rest.length / cap)]);
  for (const h of [...big, ...picked]) {
    let step = Math.max(0, Math.min(last - 8, Math.round(h.pos * (last - 8))));
    while (used.has(`${h.voice}:${step}`) && step < last - 1) step++;
    play(h.kind, h.voice, step);
  }
  flush();
  let w = 5, notes = 0;
  const e16 = e8 / 2;
  s.part.forEach((e, idx) => {
    if (!e.k || notes > 48) return;
    const at = Math.floor(idx / s.part.length * last * 2);
    for (let j = 0; j < Math.min(4, Math.ceil(e.k / 3)) && at + j < last * 2; j++, notes++) {
      w = Math.max(0, Math.min(10, w + [-2, -1, -1, 1, 1, 2][Math.floor(Math.random() * 6)]));
      const at16 = s.start + (at + j) * e16, vel = 0.5 + Math.random() * 0.3;
      const [keys, o] = keysOf(set);
      if (set.style.typing === "hat") {   // a noise source only takes start times that move forward
        const when = humanAt(at16);
        if (when - (set.inst.hat.lastAt ?? -1) >= 0.03) { set.inst.hat.lastAt = when; set.inst.hat.triggerAttackRelease("32n", when, vel); }
      } else keys.triggerAttackRelease(humanFreq(w, o), "16n", humanAt(at16), vel);
      collect?.push({ ch: CH_KEYS, note: noteOf(w, o), t: at16, dur: e16, vel });
    }
  });
}

// Small seeded PRNG (mulberry32): the same seed gives the same arrangement, so an FL Studio export matches the song.
function seeded(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Sung lyrics: each line in the computer's voice on its slot (its section shared evenly between its lines), tuned
// to the key by a comb filter ringing on the root, then treated for its genre. stutter: repeats of the line's first
// `len` 16ths before it plays ("al-al-already running").
const VOX = {
  ambient: { rate: 0.94, level: 0.75, lp: 2500, verb: 0.7 },
  lofi: { rate: 1, level: 0.8, lp: 3200, verb: 0.3 },
  house: { rate: 1, level: 0.8, echo: true, verb: 0.35 },
  bass: { rate: 1, level: 0.85, stutter: { n: 3, len: 2 }, grit: true, verb: 0.2 },
  liquid: { rate: 1, level: 0.75, lp: 4000, echo: true, verb: 0.45 },   // smooth and washed, dotted echo
  dnb: { rate: 1.06, level: 0.8, stutter: { n: 2, len: 1 }, hp: 300, verb: 0.25 },
  jazz: { rate: 0.97, level: 0.75, lp: 3500, verb: 0.4 },   // a lounge singer in a warm room
};
// A genre's vocal effects chain into dest, on context C ({} = live). -> { v, entry, ready }
function vocalFx(C, pack, bpm, dest) {
  const v = VOX[pack] ?? VOX.lofi, verb = new Tone.Reverb({ decay: v.verb > 0.5 ? 7 : 3, wet: v.verb, ...C }).connect(dest);
  let head = verb;
  if (v.echo) head = new Tone.FeedbackDelay({ delayTime: 0.75 * 60 / bpm, feedback: 0.35, wet: 0.3, ...C }).connect(head);   // dotted 8th
  if (v.grit) head = new Tone.Distortion({ distortion: 0.35, wet: 0.5, ...C }).connect(head);
  const entry = new Tone.Filter({ frequency: v.lp ?? v.hp ?? 20000, type: v.hp ? "highpass" : "lowpass", ...C }).connect(head);
  return { v, entry, ready: verb.ready };
}
// Where a voice line sits on the beat, in buffer seconds: `from`, its first sound; `pc`, where the vowel kicks in (the
// first 5 ms window at half the line's loudest, less 5 ms), which is what you hear as the beat. A singer puts the
// consonant before the beat and the vowel on it: "sh" of "shipped" leads by over 100 ms, "l" of "lead" by 60.
function attackOf(buf) {
  const d = buf.getChannelData(0), sr = buf.sampleRate, w = Math.round(sr * 0.005), rms = [];
  let i = 0; while (i < d.length && Math.abs(d[i]) < 0.02) i++;
  for (let j = 0; j + w <= d.length; j += w) { let q = 0; for (let k = j; k < j + w; k++) q += d[k] * d[k]; rms.push(Math.sqrt(q / w)); }
  const peak = rms.reduce((p, x) => Math.max(p, x), 0), k = Math.max(0, rms.findIndex((x) => x >= 0.5 * peak)), from = i / sr;
  return { from, pc: Math.min(from + 0.15, Math.max(from, k * w / sr - 0.005)) };
}
// One spoken line at `at`, filling `slot` seconds: tuned to rootPc by a comb filter (octave 3), stuttered per genre.
function sing(raw, { v, entry }, buf, at, slot, rootPc, bpm) {
  const f0 = 440 * 2 ** ((48 + rootPc - 69) / 12), e16 = 60 / bpm / 4;
  const inp = raw.createGain(), dry = raw.createGain(), wet = raw.createGain(), out = raw.createGain(), d = raw.createDelay(0.1), fb = raw.createGain();
  d.delayTime.value = 1 / f0; fb.gain.value = 0.8; dry.gain.value = 0.6; wet.gain.value = 0.25;
  inp.connect(dry).connect(out); inp.connect(d); d.connect(fb).connect(d); d.connect(wet).connect(out);
  Tone.connect(out, entry);
  const { from, pc } = attackOf(buf), chunk = v.stutter ? v.stutter.len * e16 : 0, start = at + (v.stutter ? v.stutter.n * chunk : 0);
  const room = Math.max(0.2, at + slot - start - 0.05);
  const rate = Math.max(v.rate, Math.min(1.4, (buf.duration - pc) / room));   // too long for its slot: a bit faster
  const pre = (pc - from) / rate;   // the consonant, played just ahead of each beat; len: buffer seconds from the vowel on
  const play = (when, len) => { const src = raw.createBufferSource(); src.buffer = buf; src.playbackRate.value = rate; src.connect(inp); src.start(Math.max(0, when - pre), from, len + pc - from); };
  if (v.stutter) for (let k = 0; k < v.stutter.n; k++) play(at + k * chunk, chunk * rate * 0.85);
  play(start, Math.min(buf.duration - pc, room * rate));
  out.gain.setValueAtTime(v.level, at - pre);
  out.gain.setValueAtTime(v.level, at + slot - 0.08);
  out.gain.linearRampToValueAtTime(0, at + slot);
  if (!(raw instanceof OfflineAudioContext)) setTimeout(() => { for (const n of [inp, dry, wet, out, d, fb]) n.disconnect(); }, (at + slot + 1 - raw.currentTime) * 1000);   // live: free it once it has played
}
async function placeVocals(vocals, parts, slices, packsData, dest, oc) {
  const C = { context: oc }, fx = {};
  for (const voc of vocals) {
    const part = parts[voc.p];
    if (!part?.lines?.length) continue;
    const slot = part.len / part.lines.length, at = part.at + voc.l * slot;
    const s = slices.findLast((x) => x.start <= at + 0.01) ?? slices[0], m = packsData[s.pack].manifest;
    fx[s.pack] ??= vocalFx(C, s.pack, m.bpm, dest);   // one effects chain per genre, shared by its lines
    sing(oc.rawContext, fx[s.pack], voc.buf, at, slot, KEYS[m.key] ?? 2, m.bpm);
  }
  await Promise.all(Object.values(fx).map((f) => f.ready));
}

// Live vocal chops (an extra, off unless main sends them): a word or two from your prompt, or a shout for a pass or
// commit, on the next bar in the playing pack's style and key. Skipped while quiet or ducked.
const CHOP_LEVEL = 0.4;   // about -8 dB under a song's vocals: in the background, but audible over a full beat
let liveDest = null;
// "cart needs you", spoken (Settings, off by default): as it comes, not in time or in key, and around the dip.
async function say(bytes) {
  if (!gate.active || outLevel === 0 || asleep()) return;
  const raw = Tone.getContext().rawContext, src = raw.createBufferSource(), g = new Tone.Gain(0.8 * Math.min(1, mix.hits)).connect(master);
  src.buffer = await decode(bytes);
  Tone.connect(src, g);
  src.onended = () => g.dispose();
  src.start();
}
const liveFx = {};
async function playChop(bytes) {
  if (!pack || !live || !gate.active || gate.duck || cues || outLevel === 0) { console.log("chop: not played (music quiet, ducked or muted)"); return; }
  const buf = await decode(bytes), m = pack.manifest, bar = 4 * 60 / m.bpm;
  liveFx[m.name] ??= vocalFx({}, m.name, m.bpm, liveDest);
  await liveFx[m.name].ready;
  let at = Tone.getTransport().nextSubdivision("1m");
  if (at - 0.16 < Tone.getContext().rawContext.currentTime) at += bar;   // room for the consonant to lead in
  sing(Tone.getContext().rawContext, liveFx[m.name], buf, at, 2 * bar, root, m.bpm);
  console.log(`chop: on the next bar (${m.name})`);
}

// Render a session's arrangement offline. stems: each bed layer and the hits get their own stereo pair in one
// multichannel render (so the stems add up exactly to the mix). Also captures every note played, as MIDI data.
async function renderArrangement(job, stems) {
  const t0 = performance.now();
  const slices = songPlan(job.entries, job.startPack, job.project);
  const packsData = {};
  for (const name of new Set(slices.map((s) => s.pack))) {
    try {
      const { manifest, files } = await vt.loadPack(name);
      const bufs = {};
      for (const [f, d] of Object.entries(files)) bufs[f] = await decode(d);
      packsData[manifest.name] = { manifest, bufs };
    } catch (e) { console.warn(`song: pack ${name} unavailable (${e.message})`); }
  }
  const fallback = Object.keys(packsData)[0];
  if (!fallback) throw new Error("no pack could be loaded");
  let t = 0;
  for (const s of slices) {
    if (!packsData[s.pack]) s.pack = fallback;
    const m = packsData[s.pack].manifest;
    s.start = t; s.len = m.bars * 4 * 60 / m.bpm; t += s.len;
  }
  const duration = t + 6;   // the outro's tail and reverb ring out, then fade
  // Where each section sits in the block (active seconds) and in the song (s): main fits the lyrics to it, now,
  // so sung lyrics can be mixed in.
  const sections = slices.map((s, k) => ({ role: s.role === "explore" && k === slices.length - 2 ? "winding" : s.role,
    from: s.from, to: s.from + s.part.length, at: s.start, len: s.len, pack: s.pack,
    fails: s.n.fail || 0, wins: s.n.win || 0, commits: s.n.commit || 0, edits: s.n.edit || 0, reads: s.n.read || 0 }));
  const words = await vt.songWords(sections), vocals = [];
  for (const v of words?.vocals ?? []) { try { vocals.push({ ...v, buf: await decode(v.bytes) }); } catch (e) { console.warn(`vocals: line unreadable (${e.message})`); } }

  const layerNames = [...new Set(slices.flatMap((s) => Object.keys(packsData[s.pack].manifest.layers)))];
  const stemNames = [...layerNames, "hits", ...(vocals.length ? ["vocals"] : [])], channels = stems ? 2 * stemNames.length : 2;
  const oc = new Tone.OfflineContext(channels, duration, SONG_SR), C = { context: oc }, raw = oc.rawContext;
  let merger = null;
  if (stems) {
    merger = raw.createChannelMerger(channels);
    // (an offline destination already has one output channel per input channel and can't be reconfigured)
    merger.connect(raw.destination);
  }
  const bus = {}, filters = {}, songStage = { arr: {}, pumps: [] };
  const songBus = stems ? null : masterBus(C, oc.destination);   // the song gets the live master bus; FL stems stay raw for your own mix
  const stereoPack = Object.values(packsData).some((p) => Object.values(p.bufs).some((b) => b.numberOfChannels > 1));
  stemNames.forEach((name, i) => {
    const b = new Tone.Gain({ gain: 1, ...C });
    Object.assign(b, { channelCount: 2, channelCountMode: "explicit" });   // mono loops come out on both sides
    if (stems) { const split = raw.createChannelSplitter(2); b.connect(split); split.connect(merger, 0, 2 * i); split.connect(merger, 1, 2 * i + 1); }
    else b.connect(songBus.input);
    bus[name] = b;
    if (!layerNames.includes(name)) return;
    // per layer: filter -> moves -> pump -> stereo stage, as live
    const pump = new Tone.Gain({ gain: 1, ...C }).connect(stereoPack ? b : widen(C, name, b).input), arr = new Tone.Gain({ gain: 1, ...C }).connect(pump);
    songStage.arr[name] = arr.gain;
    if (PUMPED.includes(name) && !stems) songStage.pumps.push(pump.gain);   // FL stems: no pump, sidechain them your own way
    filters[name] = new Tone.Filter({ frequency: 12000, type: "lowpass", ...C }).connect(arr);
  });
  const set = makeInstruments(bus.hits, oc);
  await set.ready;
  if (vocals.length) await placeVocals(vocals, words.parts, slices, packsData, bus.vocals, oc);

  const notes = [];   // { ch, note, t, dur, vel } in seconds; ch 0 Claude, 1 typing, 2-5 band, 6 chords, 7 bass
  const saved = [scale, root], realRandom = Math.random, lastSection = {}, prev = {}, keysUsed = new Set();
  let songMotif = null, songMove = null;
  Math.random = seeded(job.seed ?? 1);   // only while scheduling (synchronous), so live hits aren't affected
  try {
    for (const s of slices) {
      const { manifest: m, bufs } = packsData[s.pack];
      oc.transport.bpm.value = m.bpm;   // note lengths like "8n" follow this section's tempo
      set.delay.delayTime.setValueAtTime(0.75 * 60 / m.bpm, s.start);   // and so do the echoes
      const role = s.role === "explore" && s === slices.at(-2) ? "winding" : s.role;
      const i = pickSection(m, ROLE_MODE[role] ?? null, lastSection[s.pack]);
      lastSection[s.pack] = i;
      setKey(m, m.sections[i]);   // this section's hits, typing and vocals in its key
      keysUsed.add(`${m.sections[i].key ?? m.key} ${m.sections[i].mode ?? (String(m.sections[i].scale ?? m.scale).startsWith("major") ? "major" : "minor")}`);
      const ramp = s.role === "breakthrough" ? 0.03 : 2, halfBar = 2 * 60 / m.bpm;   // the drop hits at once
      for (const [layer, file] of Object.entries(m.sections[i].files)) {
        const r = m.layers[layer]?.mix?.[s.vibe];
        const level = (r ? r[0] + (r[1] - r[0]) * Math.min(s.energy, s.role === "breakthrough" ? 1 : BED_MAX) : 0) * (s.role === "breakthrough" ? 1.25 : 1);   // +2 dB: the drop lands hardest
        const from = prev[layer] ?? 0;
        prev[layer] = level;
        if (level < 0.001 && from < 0.001) continue;
        const g = new Tone.Gain({ gain: 0, ...C }).connect(filters[layer]);
        g.gain.setValueAtTime(from, s.start);
        g.gain.linearRampToValueAtTime(level, s.start + ramp);
        if (s.dropout) {   // everything falls away for the last half bar before the breakthrough
          g.gain.setValueAtTime(level, s.start + s.len - halfBar);
          g.gain.linearRampToValueAtTime(level * 0.06, s.start + s.len - halfBar + 0.08);
          prev[layer] = level * 0.06;
        }
        new Tone.Player({ url: new Tone.ToneAudioBuffer(bufs[file]), ...C }).connect(g).start(s.start);
      }
      for (const f of Object.values(filters)) {
        f.frequency.setValueAtTime(f.frequency.getValueAtTime(s.start), s.start);
        f.frequency.linearRampToValueAtTime(12000 * (1 - 0.85 * s.tension), s.start + ramp);
      }
      // a fill into the next section, as live (not into the drop-out before a breakthrough, nor at the very end)
      const fl = (m.fills ?? []).filter((x) => bufs[x]), beatLvl = prev.beat ?? 0;
      if (sound.fills !== false && fl.length && filters.beat && beatLvl > 0.001 && !s.dropout && s !== slices.at(-1) && Math.random() < FILL_P) {
        const g = new Tone.Gain({ gain: beatLvl, ...C }).connect(filters.beat);
        new Tone.Player({ url: new Tone.ToneAudioBuffer(bufs[fl[Math.floor(Math.random() * fl.length)]]), ...C }).connect(g).start(s.start + s.len - 4 * 60 / m.bpm);
      }
      // pump and a move, as live (no move on the drop or the drop-out before it: those are the story's own)
      songMove = s.role === "breakthrough" || s.dropout || sound.fills === false ? null : pickMove(songMove, Object.keys(m.layers));
      arrange(songStage, s.start, s.len, 60 / m.bpm, songMove, m.sections[i].kicks ?? [], (m.pump ?? 0) * Math.min(1, beatLvl / 0.5));
      const chords = m.sections[i].chords;   // packs that list their progression get Chords + Bass MIDI tracks
      if (Array.isArray(chords) && chords.length) chords.forEach((c, k) => {
        const at = s.start + k * s.len / chords.length, dur = s.len / chords.length;
        c.forEach((note, j) => notes.push({ ch: j ? 6 : 7, note, t: at, dur, vel: j ? 0.55 : 0.7 }));
      });
      set.style = m.style ?? {};   // this section's pack decides how typing, bells and melody sound
      placeHits(set, s, m, slices.commitIdx, notes);
      // The DJ's melody: a new track (motif) every two sections, louder where the story is moving.
      const k = slices.indexOf(s);
      if (k % 2 === 0 || !songMotif) songMotif = makeMotif();
      const lvl = ROLE_LEAD[role] ?? 0.5, e16 = 60 / m.bpm / 4, end = s.start + s.len - (s.dropout ? 8 * e16 : 0);
      for (let rep = 0; s.start + rep * 32 * e16 < end; rep++) for (const n of songMotif) {
        const at = s.start + (rep * 32 + n.step) * e16, dur = n.len * e16, vel = 0.6 * lvl;
        if (at >= end) continue;
        const o = set.style.lead?.octave ?? 4, lv = vel * (set.style.lead?.level ?? 1);
        const note = melodyNote(songMotif, n, rep, o, chordAt(m.sections[i].chords, (at - s.start) / s.len));
        if (note === null) continue;
        leadOf(set, role === "flow" || role === "breakthrough").triggerAttackRelease(humanMidi(note), dur, humanAt(at), humanVel(lv));
        notes.push({ ch: 8, note, t: at, dur, vel: lv });
      }
    }
  } finally { [scale, root] = saved; Math.random = realRandom; }   // the live hits keep their own key
  for (const b of Object.values(bus)) { b.gain.setValueAtTime(1, duration - 7); b.gain.linearRampToValueAtTime(0, duration); }

  // Track notes: the story in words, with song timestamps.
  const markers = [];
  for (const s of slices) {
    if (s.label) markers.push({ at: s.start, text: s.label });
    if (s.commitEnd) markers.push({ at: s.start + s.len - 2 * 60 / packsData[s.pack].manifest.bpm, text: "Committed" });
  }
  const all = job.entries, total = (k) => all.reduce((n, e) => n + (e.h || []).filter(([h]) => h === k).length, 0);
  const keys = all.reduce((n, e) => n + (e.k || 0), 0), wins = total("win"), commits = total("commit");
  const summary = [`${Math.round(all.length / 60)} min of music`, wins && `${wins} test pass${wins > 1 ? "es" : ""}`,
    commits && `${commits} commit${commits > 1 ? "s" : ""}`, keys && `${keys.toLocaleString("en-US")} keys`].filter(Boolean).join(" · ");
  const timeline = markers.map((x) => `${mmss(x.at)}  ${x.text}`).join("\n");
  // Tempo by section (packs can differ); the MIDI uses the one that covers most of the song.
  const tempos = [];
  for (const s of slices) { const bpm = packsData[s.pack].manifest.bpm; if (tempos.at(-1)?.bpm !== bpm) tempos.push({ at: s.start, bpm, pack: s.pack }); }
  const timeAt = {};
  for (const s of slices) { const bpm = packsData[s.pack].manifest.bpm; timeAt[bpm] = (timeAt[bpm] || 0) + s.len; }
  const bpm = +Object.entries(timeAt).sort((a, b) => b[1] - a[1])[0][0];

  const rendered = (await oc.render()).get();
  const ch = (c) => rendered.getChannelData(c);
  let L, R;
  if (stems) {   // the mix = the stems added up
    L = new Float32Array(rendered.length); R = new Float32Array(rendered.length);
    stemNames.forEach((_, i) => { const a = ch(2 * i), b = ch(2 * i + 1); for (let j = 0; j < L.length; j++) { L[j] += a[j]; R[j] += b[j]; } });
  } else { L = ch(0); R = ch(1); }
  let peak = 0;
  for (let i = 0; i < L.length; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  const gain = peak > 0 ? 0.89 / peak : 1;   // normalise the mix to about -1 dBFS (stems get the same gain)
  console.log(`song: ${slices.map((s) => s.role).join(" > ")}, ${Math.round(duration)}s${stems ? `, ${stemNames.length} stems` : ""}, rendered in ${Math.round((performance.now() - t0) / 1000)}s`);
  return { L, R, gain, rendered, stemNames, notes, markers, summary, timeline, sections, tempos, bpm, duration, keys: [...keysUsed] };
}

async function renderSong(job) {
  const { L, R, gain, summary, timeline, sections } = await renderArrangement(job, false);
  const enc = new lamejs.Mp3Encoder(2, SONG_SR, 192), parts = [];
  for (let i = 0; i < L.length; i += SONG_SR) {   // a second at a time, yielding so the live music keeps its timing
    parts.push(enc.encodeBuffer(toInt16(L.subarray(i, i + SONG_SR), gain), toInt16(R.subarray(i, i + SONG_SR), gain)));
    await new Promise((r) => setTimeout(r, 0));
  }
  parts.push(enc.flush());
  const bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { bytes.set(bytesOf(p), o); o += p.length; }
  return vt.saveSong({ title: job.title, bytes, summary, timeline, sections });
}

// FL Studio export: the same arrangement (same seed) as stems + note data. Main writes the WAVs, the MIDI and a README.
async function exportFL(job) {
  const r = await renderArrangement(job, true);
  for (let i = 0; i < r.stemNames.length; i++) {
    const a = r.rendered.getChannelData(2 * i), b = r.rendered.getChannelData(2 * i + 1), data = new Int16Array(a.length * 2);
    for (let j = 0; j < a.length; j++) {
      const x = Math.max(-1, Math.min(1, a[j] * r.gain)), y = Math.max(-1, Math.min(1, b[j] * r.gain));
      data[2 * j] = x < 0 ? x * 32768 : x * 32767; data[2 * j + 1] = y < 0 ? y * 32768 : y * 32767;
    }
    await vt.flStem({ index: i + 1, name: r.stemNames[i], data, sampleRate: SONG_SR });   // one at a time keeps memory down
  }
  return vt.flFinish({ notes: r.notes, markers: r.markers, summary: r.summary, timeline: r.timeline, tempos: r.tempos, bpm: r.bpm, seconds: r.duration, stems: r.stemNames, keys: r.keys });
}

async function init() {
  // Tone on a native AudioContext (not its wrapper) so we can pick the output device and line MIDI up with audio.
  Tone.setContext(new Tone.Context(new AudioContext()));
  const out = new Tone.Gain(0).toDestination();   // user volume / mute (a setting, not mood)
  vt.onOutput((g) => { outLevel = g; out.gain.rampTo(g, 0.3); if (master) sleepOrWake(); });   // braces: returning the Param across the bridge throws
  vt.onMidiConfig((c) => { builtin = c.builtin; selectPort(c.port); });
  vt.onAudioOut((id) => {
    Tone.getContext().rawContext.setSinkId(id || "").then(() => console.log(`audio out: ${id || "system default"}`), (e) => console.warn(`audio out: ${e.message}; using default`));
  });
  const reportDevices = async () => vt.audioDevices((await navigator.mediaDevices.enumerateDevices())
    .filter((d) => d.kind === "audiooutput" && d.deviceId !== "default" && d.deviceId !== "communications")
    .map((d) => ({ id: d.deviceId, name: d.label || "Unnamed output" })));
  navigator.mediaDevices.addEventListener("devicechange", reportDevices);
  reportDevices();
  initMidi();
  window.addEventListener("beforeunload", panic);
  mbus = masterBus({}, out);
  master = new Tone.Gain(0).connect(mbus.input);
  duck = new Tone.Gain(1).connect(master);
  djFilter = new Tone.Filter(20000, "lowpass").connect(duck);   // the DJ's mix-in sweeps
  filter = new Tone.Filter(12000, "lowpass").connect(djFilter);
  liveDest = new Tone.Gain(chopLevel()).connect(duck);   // live chops: faint, ducked and gated like everything else
  const transport = Tone.getTransport();
  // Listen for pack changes before the first (slow) load, so a change made during start-up isn't lost.
  let early = null;
  vt.onPack((name) => { if (pack) switchPack(name); else early = name; });
  try { pack = await buildPack(await vt.loadPack(null)); }   // null = the pack in settings
  catch (e) {   // a broken pack must never leave the app silent: fall back to one that loads
    console.error(`pack failed to load: ${e.message}`);
    pack = await buildPack(await vt.loadPack(await vt.packFailed(null)));
  }
  const { manifest } = pack;
  transport.bpm.value = manifest.bpm;
  newTrack();   // the opening track: no sweep
  boundaryId = transport.scheduleOnce(boundary, 0);
  await loadSamples();
  initHits(duck, manifest);
  alerts = makeAlerts(master);
  live.style = effectiveStyle();   // after the tension filter so hits stay clear, but still ducked and gated by master
  await Tone.start();
  transport.start();
  sleepOrWake();   // quiet at start-up: sleep until the first event
  vt.onMood(apply);
  vt.onHit(hit);
  vt.onSound((cfg) => {
    const next = { ...sound, ...cfg }, changed = JSON.stringify(next) !== JSON.stringify(sound);   // resent with every mixer or output change
    sound = next;
    if (changed) { rolled = null; vt.soundNow(null); }
    applySound();
  });
  vt.onMix((m) => {
    mix = { ...mix, ...Object.fromEntries(Object.entries(m).filter(([k, v]) => k in mix && Number.isFinite(v)).map(([k, v]) => [k, Math.min(2, Math.max(0, v))])) };
    levels(0.1);
  });
  vt.onCues((on) => { if (cues === !!on) return; cues = !!on; levels(1); console.log(`cues only: ${cues ? "on" : "off"}`); });
  vt.onSay((bytes) => { say(bytes).catch((e) => console.warn(`say: ${e.message}`)); });
  vt.onShuffle(shuffleNow);
  vt.onChop((bytes) => { playChop(bytes).catch((e) => console.warn(`chop: ${e.message}`)); });
  vt.onRecord((on) => { setRecording(on).catch((e) => console.error("recording failed", e)); });
  vt.onRenderSong((job) => { renderSong(job).catch((e) => { console.error("song failed", e); vt.songFailed(String(e.message || e)); }); });
  vt.onExportFL((job) => { exportFL(job).catch((e) => { console.error("FL export failed", e); vt.flFailed(String(e.message || e)); }); });
  vt.ready();
  vt.packActive(manifest.name);
  console.log(`engine ready: ${manifest.name} @ ${manifest.bpm} bpm`);
  if (early && early !== manifest.name) switchPack(early);
}

init().catch((e) => console.error("engine init failed", e));
