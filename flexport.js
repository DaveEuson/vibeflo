// FL Studio export files: stereo WAV stems, a Type 1 MIDI file, and a README that says how to put it together.
// FL's own .flp is closed and undocumented, so this is the format FL imports cleanly: drag the stems into the
// Playlist, import the MIDI file into the Channel rack.
const fs = require("fs");
const path = require("path");

const TRACKS = { 0: "Claude", 1: "Typing", 2: "Band 1", 3: "Band 2", 4: "Band 3", 5: "Band 4", 6: "Chords", 7: "Bass", 8: "Melody" };
const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;

// 16-bit stereo WAV from interleaved samples.
function writeWav(file, data, sampleRate) {
  const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength), h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + bytes.length, 4); h.write("WAVE", 8); h.write("fmt ", 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(sampleRate, 24);
  h.writeUInt32LE(sampleRate * 4, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(bytes.length, 40);
  fs.writeFileSync(file, Buffer.concat([h, bytes]));
}

// Type 1 MIDI at one tempo. Note times are real seconds converted at that tempo, so the notes line up with the
// stems in real time even where a section ran at another tempo (those sections just sit off FL's grid).
// lyrics (optional): [{ at, len, lines }] per section; each line becomes a lyric event, spread across its section.
function writeMidi(file, { title, bpm, notes, markers, lyrics = null }) {
  const PPQ = 480, tick = (sec) => Math.max(0, Math.round(sec * bpm / 60 * PPQ));
  const vlq = (n) => { const b = [n & 0x7f]; while ((n >>= 7)) b.unshift((n & 0x7f) | 0x80); return b; };
  const text = (s) => [...Buffer.from(String(s), "utf8")];
  const meta = (type, data) => [0xff, type, ...vlq(data.length), ...data];
  const chunk = (events) => {
    const out = [];
    let last = 0;
    for (const e of events) { out.push(...vlq(e.tick - last), ...e.bytes); last = e.tick; }
    out.push(0, 0xff, 0x2f, 0);
    const body = Buffer.from(out), h = Buffer.alloc(8);
    h.write("MTrk", 0); h.writeUInt32BE(body.length, 4);
    return Buffer.concat([h, body]);
  };
  const us = Math.round(60e6 / bpm);
  const conductor = [
    { tick: 0, bytes: meta(0x03, text(title)) },
    { tick: 0, bytes: meta(0x51, [(us >> 16) & 255, (us >> 8) & 255, us & 255]) },
    { tick: 0, bytes: meta(0x58, [4, 2, 24, 8]) },   // 4/4
    ...markers.map((m) => ({ tick: tick(m.at), bytes: meta(0x06, text(m.text)) })),   // the story, as markers
    ...(lyrics ?? []).flatMap((p) => p.lines.map((l, j) => ({ tick: tick(p.at + j * p.len / p.lines.length), bytes: meta(0x05, text(l)) }))),
  ].sort((a, b) => a.tick - b.tick);
  const chunks = [chunk(conductor)];
  const byCh = {};
  for (const n of notes) (byCh[n.ch] ??= []).push(n);
  for (const ch of Object.keys(byCh).map(Number).sort((a, b) => a - b)) {
    const ev = [{ tick: 0, order: -1, bytes: meta(0x03, text(TRACKS[ch] ?? `Channel ${ch + 1}`)) }];
    for (const n of byCh[ch]) {
      const on = tick(n.t), off = Math.max(on + 1, tick(n.t + n.dur)), v = Math.max(1, Math.min(127, Math.round(n.vel * 127)));
      ev.push({ tick: on, order: 1, bytes: [0x90 | ch, n.note, v] }, { tick: off, order: 0, bytes: [0x80 | ch, n.note, 0] });
    }
    ev.sort((a, b) => a.tick - b.tick || a.order - b.order);   // track name first; note-offs before note-ons on the same tick
    chunks.push(chunk(ev));
  }
  const hdr = Buffer.alloc(14);
  hdr.write("MThd", 0); hdr.writeUInt32BE(6, 4); hdr.writeUInt16BE(1, 8); hdr.writeUInt16BE(chunks.length, 10); hdr.writeUInt16BE(PPQ, 12);
  fs.writeFileSync(file, Buffer.concat([hdr, ...chunks]));
  return Object.keys(byCh).map((ch) => TRACKS[ch] ?? `Channel ${+ch + 1}`);
}

function writeReadme(file, { title, summary, timeline, bpm, tempos, stems, tracks, midiName, seconds, flpName, placed = [], lyrics = null, keys = [] }) {
  const changes = tempos.length > 1 ? tempos.map((t) => `  ${mmss(t.at)}  ${t.bpm} BPM (${t.pack})`).join("\n") : null;
  fs.writeFileSync(file, `${title}
${summary}
Made with VibeTunes. Length ${mmss(seconds)}, ${keys.length > 1 ? `keys ${keys.join(", ")} (the key follows the story)` : `key ${keys[0] ?? "D minor"}`}.

THE STORY
${timeline}

IN THIS FOLDER
${stems.map((s, i) => `  ${String(i + 1).padStart(2, "0")} ${s}.wav`).join("\n")}
      Stereo stems. All start at 0:00 and add up to the finished song.
  ${midiName}
      MIDI tracks: ${tracks.join(", ")}. Markers carry the story above${lyrics ? ", lyric events the lyrics below" : ""}.
${flpName ? `  ${flpName}
      FL Studio project made from your template, at ${bpm} BPM with the stems in the Playlist.
` : ""}
OPEN IT IN FL STUDIO
${flpName ? `  1. Open ${flpName}.
  2. ${placed.length < stems.length ? `Your template has no clip for ${stems.filter((s) => !placed.includes(s)).join(", ")}: drag ${stems.length - placed.length > 1 ? "those stems" : "that stem"} in at bar 1.` : "The stems are already in place."}` : `  1. New project. Set the tempo to ${bpm} BPM.
  2. Drag all the WAV stems into the Playlist, each on its own track, starting at bar 1.
     If FL offers to stretch them, choose no (they're already in time).`}
  3. File > Import > MIDI file, pick ${midiName}. Each MIDI track becomes a channel:
     load your own synths on them (${[["Claude", "Claude = lead"], ["Typing", "Typing = plucks/keys"], ["Chords", "Chords + Bass = the progression"]].filter(([t]) => tracks.includes(t)).map(([, h]) => h).join(", ")}).
  4. Mute stems you're replacing with your own sounds, then produce away.
${changes ? `
TEMPO CHANGES
The song changes tempo where you changed level:
${changes}
The stems play correctly at any project tempo. The MIDI is written at ${bpm} BPM using real time, so notes in
sections at another tempo sound in the right place but don't sit on FL's grid there.
` : ""}${lyrics ? `
LYRICS
${lyrics.map((p) => `[${mmss(p.at)} ${p.name}]\n${p.lines.join("\n")}`).join("\n\n")}
` : ""}`);
}

// --- FL Studio project (.flp) from a template ---
// .flp is closed, so we don't build one: we copy a project the user saved in their own FL (the stems dragged into the
// Playlist) and change only three well-understood things: each audio clip's sample path, the tempo, and the clip
// lengths. Layout: "FLhd" (6 bytes: format, channels, PPQ), then "FLdt" + length + a flat event list. Event id
// 0-63 = 1-byte value, 64-127 = 2, 128-191 = 4 (except 172: 3 in FL 25/26, checked on ~100 real projects),
// 192-255 = varint length + data.
const EV = { CHANNEL: 64, CH_TYPE: 21, AUDIO_CLIP: 4, TEMPO: 156, TITLE: 194, SAMPLE: 196, PLAYLIST: 233 };
const CLIP_BASE = 20480;   // playlist items with an index below this are channel (audio) clips
const VT_STEM = /\(FL Studio\)(?: \(\d+\))?[\\/]\d+ [^\\/]+\.wav\0*$/i;   // a stem from a VibeTunes export folder

function flpEvents(buf) {
  if (buf.toString("latin1", 0, 4) !== "FLhd" || buf.toString("latin1", 14, 18) !== "FLdt" || buf.readUInt32LE(18) !== buf.length - 22) throw new Error("not an FL Studio project");
  const ev = [];
  for (let o = 22; o < buf.length;) {
    const at = o, id = buf[o++];
    let len = id === 172 ? 3 : id < 64 ? 1 : id < 128 ? 2 : id < 192 ? 4 : -1;
    if (len < 0) { len = 0; for (let s = 0, c; ; s += 7) { c = buf[o++]; len += (c & 0x7f) * 2 ** s; if (!(c & 0x80)) break; } }
    if (o + len > buf.length) throw new Error("FL project format not recognised");
    ev.push({ id, at, start: o, len });
    o += len;
  }
  return ev;
}
const utf16 = (s) => Buffer.from(`${s}\0`, "utf16le");
const stemKey = (p) => path.basename(p.replace(/\0+$/, "").replace(/\\/g, "/")).replace(/\.\w+$/, "").replace(/^\d+\s+/, "").toLowerCase();   // "C:\...\01 ambient.wav" -> "ambient"

// Audio-clip channels in a template and the stem each one plays. Throws if it isn't a usable template.
function flpTemplateStems(buf) {
  let ch = -1, type = -1;
  const found = [];
  for (const e of flpEvents(buf)) {
    if (e.id === EV.CHANNEL) { ch = buf.readUInt16LE(e.start); type = -1; }
    if (e.id === EV.CH_TYPE) type = buf[e.start];
    if (e.id === EV.SAMPLE && type === EV.AUDIO_CLIP) found.push({ ch, stem: stemKey(buf.toString("utf16le", e.start, e.start + e.len)) });
  }
  if (!found.length) throw new Error("no audio clips in that project (drag the stems into the Playlist first)");
  return found;
}

// stems: [{ name, file }]. Audio clips whose sample is named like a stem ("01 ambient.wav") get the new file and the
// song's length; everything else in the template stays as it was. Returns the stem names placed.
function writeFlp(file, buf, { title, stems, bpm, seconds }) {
  const byKey = new Map(stems.map((s) => [s.name.toLowerCase(), s.file]));
  const ppq = buf.readUInt16LE(12), clipLen = Math.round(seconds * bpm / 60 * ppq);
  const out = [buf.subarray(0, 22)], moved = new Map();   // channel -> stem
  let ch = -1, type = -1;
  const ev = (id, data) => { const n = []; for (let l = data.length; ; l = Math.floor(l / 128)) { n.push((l & 0x7f) | (l >= 128 ? 0x80 : 0)); if (l < 128) break; } return Buffer.concat([Buffer.from([id, ...n]), data]); };
  for (const e of flpEvents(buf)) {
    const data = buf.subarray(e.start, e.start + e.len);
    if (e.id === EV.CHANNEL) { ch = data.readUInt16LE(0); type = -1; }
    if (e.id === EV.CH_TYPE) type = data[0];
    if (e.id === EV.SAMPLE && type === EV.AUDIO_CLIP) {
      const p = data.toString("utf16le"), key = stemKey(p), to = byKey.get(key);
      if (to) { moved.set(ch, key); out.push(ev(e.id, utf16(to))); continue; }
      if (VT_STEM.test(p)) throw new Error(`the template has a "${key}" clip but this song has no ${key} stem`);   // else it would play the old song
    }
    if (e.id === EV.TEMPO) { const d = Buffer.alloc(4); d.writeUInt32LE(Math.round(bpm * 1000)); out.push(Buffer.from([e.id]), d); continue; }
    if (e.id === EV.TITLE) { out.push(ev(e.id, utf16(title))); continue; }
    if (e.id === EV.PLAYLIST) {
      const size = [88, 60, 32].find((n) => e.len % n === 0 && Array.from({ length: e.len / n }, (_, i) => data.readUInt16LE(i * n + 4)).every((b) => b === CLIP_BASE));
      if (!size) throw new Error("FL playlist format not recognised");
      const items = Buffer.from(data);
      for (let i = 0; i < items.length; i += size) if (moved.has(items.readUInt16LE(i + 6))) items.writeUInt32LE(clipLen, i + 8);
      out.push(ev(e.id, items));
      continue;
    }
    out.push(buf.subarray(e.at, e.start + e.len));
  }
  if (!moved.size) throw new Error("none of the template's audio clips is named like a VibeTunes stem");
  const all = Buffer.concat(out);
  all.writeUInt32LE(all.length - 22, 18);
  flpEvents(all);   // re-walk our own output before saving it
  fs.writeFileSync(file, all);
  return [...new Set(moved.values())];
}

module.exports = { writeWav, writeMidi, writeReadme, writeFlp, flpTemplateStems };
