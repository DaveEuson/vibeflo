// Plays main.js's part for the browser demo: stands in for the preload bridge (window.vt), feeds made-up Claude Code
// events to the app's own mood.js, and passes the result to the app's own engine.js. Built by scripts/build-demo.js.
(() => {
const $ = (id) => document.getElementById(id);
const SECTIONS = 6;   // of each pack's 12: four minor and two major. Half the download, and half the memory on a phone
const VOLUME = 0.8;   // the app's default
const TITLES = { lofi: "Lofi", ambient: "Ambient", dnb: "Drum & bass" };
const SOUND = { melody: "auto", typing: "auto", mood: "balanced", shuffle: false, fills: true };

// ---- The bridge. Same calls as preload.js. Any other name works too and does nothing, so a new one can't break the page. ----
const heard = {};   // "onMood" and so on -> the engine's listener
const send = (name, v) => heard[name]?.(v);
let ready, failed;
const engineReady = new Promise((res, rej) => { ready = res; failed = rej; });
engineReady.catch(() => {});
const calls = {
  loadPack: (name) => loadPack(name ?? wanted).catch((e) => { failed(e); throw e; }),   // failed() counts only before ready()
  loadSamples,
  ready: () => ready(),
  packActive,
  packFailed: async () => { if (loaded) { setPack(playing); say("Couldn't load that genre", "Still on the last one. Check your connection and try again."); } return null; },
};
window.vt = new Proxy(calls, { get: (t, k) => t[k] ?? (/^on[A-Z]/.test(k) ? (cb) => { heard[k] = cb; } : () => {}) });

// ---- Files ----
let data = null, got = 0, toGet = 0;
const getData = async () => (data ??= await (await fetch("data.json")).json());
async function bytes(url, size) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  const b = new Uint8Array(await r.arrayBuffer());
  got += size;
  if (!loaded) $("hear").textContent = `${(got / 1e6).toFixed(1)} of ${(toGet / 1e6).toFixed(1)} MB`;
  return b;
}
async function manifestOf(name) {
  const r = await fetch(`packs/${name}/manifest.json`);
  if (!r.ok) throw new Error(`${name}: ${r.status}`);
  const m = await r.json();
  return { ...m, sections: m.sections.slice(0, SECTIONS) };
}
async function plan(name) {   // what a pack needs, and the size of a first download with it
  const [{ packs, samples }, manifest] = await Promise.all([getData(), manifestOf(name)]);
  const files = [...manifest.sections.flatMap((s) => Object.values(s.files)), ...(manifest.fills ?? [])].filter((f) => f in packs[name]);
  const notes = Object.values(samples).flatMap((o) => Object.values(o));
  return { manifest, files, sizes: packs[name], total: files.reduce((a, f) => a + packs[name][f], 0) + notes.reduce((a, n) => a + n.size, 0) };
}
async function loadPack(name) {
  const { manifest, files, sizes, total } = await plan(name);
  toGet = total;
  return { manifest, files: Object.fromEntries(await Promise.all(files.map(async (f) => [f, await bytes(`packs/${name}/${f}`, sizes[f])]))) };
}
async function loadSamples() {
  const { samples } = await getData();
  return Object.fromEntries(await Promise.all(Object.entries(samples).map(async ([inst, notes]) =>
    [inst, Object.fromEntries(await Promise.all(Object.entries(notes).map(async ([n, { file, size }]) => [n, await bytes(file, size)])))])));
}

// ---- Starting: the engine loads on the first click, because browsers only allow sound after one ----
let loaded = false, loading = false, wanted = "lofi", playing = "lofi";
const script = (src) => new Promise((res, rej) => { const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = () => rej(new Error(`${src} didn't load`)); document.body.append(s); });
async function loadEngine() {
  const Real = window.AudioContext, ctx = new Real();   // made straight from the click, before anything is awaited
  ctx.resume();
  window.AudioContext = function () { window.AudioContext = Real; return ctx; };   // the engine's own `new AudioContext()` gets this one
  navigator.requestMIDIAccess = async () => ({ outputs: new Map() });   // the app can play a synth over MIDI; here it would only raise a permission prompt
  await script("app/Tone.js");
  await script("app/dj.js");
  await script("app/engine.js");
  await engineReady;
  loaded = true;
  send("onSound", SOUND);
}

let mood = newMood(), timer = null, step = null;
const on = () => mood.snapshot().active;
async function start() {   // false: not ready (still loading, or it failed)
  if (loading) return false;
  if (!loaded) {
    loading = true; controls();
    say("Loading the music", "One moment.");
    try { await loadEngine(); }
    catch (e) { console.error(e); say("Couldn't load the music", "Reload the page to try again."); return false; }   // stays off: the engine starts once per page
    loading = false;
    if (wanted !== playing) choosePack(wanted);   // picked while it loaded
  }
  send("onOutput", VOLUME);
  timer ??= setInterval(() => { mood.tick(); push(); }, 1000);
  return true;
}
function stop() {
  clearTimeout(step); step = null;
  clearInterval(timer); timer = null;
  send("onOutput", 0);
  mood = newMood();
  push();
}

// ---- Events ----
const tool = (hook_event_name, tool_name, command) => ({ session_id: "demo", hook_event_name, tool_name, tool_input: command ? { command } : {} });
const EVENTS = {   // payload, what happened, what you hear, and that in drum & bass (whose hits are ticks, not notes)
  prompt: [{ session_id: "demo", hook_event_name: "UserPromptSubmit" }, "You ask Claude to fix a bug", "A quiet bed fades in."],
  read: [tool("PreToolUse", "Read"), "Claude reads a file", "One bell, on the beat.", "A soft tick, on the beat."],
  edit: [tool("PreToolUse", "Edit"), "Claude edits a file", "A soft chord, and the beat comes in underneath.", "A soft tick, and the beat comes in underneath."],
  run: [tool("PreToolUse", "Bash", "npm test"), "Claude runs the tests", "A knock, and the sound closes in a little."],
  fail: [tool("PostToolUseFailure", "Bash", "npm test"), "The tests fail", "Two low notes, and the music turns darker.", "Two ticks, and the music turns darker."],
  pass: [tool("PostToolUse", "Bash", "npm test"), "The tests pass", "A run up into a full chord, and the tension clears.", "A run of ticks, and the tension clears."],
  commit: [tool("PostToolUse", "Bash", "git commit -m fix"), "Claude commits the fix", "Two chords that come home.", "Two ticks, and the music lifts."],
  ask: [{ session_id: "demo", hook_event_name: "Notification", notification_type: "permission_prompt" }, "Claude needs your permission", "The music drops right down until you answer."],
  answer: [tool("PostToolUse", "Edit"), "You answer", "The music comes back up."],
  done: [{ session_id: "demo", hook_event_name: "Stop" }, "Claude is done", "A short closing phrase. The music settles over the next half minute."],
};
function fire(name) {   // as react() in main.js: mood first, then the hit
  const [payload, what, hear, ticks] = EVENTS[name];
  mood.onHook(payload, true);
  const kind = mood.hitFor(payload);
  if (kind === "win" || kind === "commit") party();
  push();
  if (kind) send("onHit", { kind, voice: 0 });
  say(what, playing === "dnb" && ticks ? ticks : hear);
}

// ---- The fake session: [seconds, event] ----
const SESSION = [[0, "prompt"], [4, "read"], [6, "read"], [8, "read"], [12, "edit"], [15, "edit"], [18, "edit"], [22, "run"], [25, "fail"], [30, "edit"], [32, "edit"],
  [36, "ask"], [42, "answer"], [44, "run"], [47, "pass"], [52, "commit"], [56, "done"]];
function playSession(i = 0, t0 = performance.now()) {
  step = i + 1 < SESSION.length ? setTimeout(playSession, Math.max(0, t0 + SESSION[i + 1][0] * 1000 - performance.now()), i + 1, t0) : null;
  fire(SESSION[i][1]);
}

// ---- Genre ----
function setPack(name) { wanted = name; document.querySelector(`input[value="${name}"]`).checked = true; }
async function choosePack(name) {
  wanted = name;
  if (!loaded) { const { total } = await plan(name); if ($("size") && wanted === name) $("size").textContent = Math.round(total / 1e6); return; }
  send("onPack", name);
  if (name !== playing && on() && !step) say(`${TITLES[name]} is next`, "It comes in once it has loaded.");
  // the engine would wait for the end of the section, up to half a minute: once the pack is decoded, move on at the next bar
  for (let i = 0; i < 600 && wanted === name && playing !== name; i++) {
    if (typeof pending !== "undefined" && pending?.manifest.name === name) return send("onShuffle");
    await new Promise((r) => setTimeout(r, 100));
  }
}
function packActive(name) {
  if (name === playing) return;
  playing = name;
  send("onSound", { ...SOUND, pack: name });   // any change drops the random picks that moving on early makes
  if (on() && !step) say(TITLES[name], "Now playing.");
}

// ---- What you see ----
let partyUntil = 0, wasOn = false;
function say(what, hear) { $("what").textContent = what; $("hear").textContent = hear; }
function party() { partyUntil = Date.now() + 1500; $("bop").setAttribute("class", ""); void $("bop").getBoundingClientRect(); setTimeout(pose, 1550); }
function pose() { const m = mood.snapshot(); $("bop").setAttribute("class", Date.now() < partyUntil ? "party" : !m.active ? "idle" : m.duck ? "duck" : m.vibe); }
function controls() {   // aria-disabled, not disabled: a disabled button drops keyboard focus
  const m = mood.snapshot();
  $("play").textContent = m.active ? "Stop" : "Play";
  for (const b of document.querySelectorAll("button")) b.setAttribute("aria-disabled", String(loading || (b.id === "session" && !!step)));
  $("ask").textContent = m.duck ? "Answer" : "Needs you";
  $("ask").classList.toggle("waiting", m.duck);
}
function push() {
  const m = mood.snapshot(), slot = $("slot");
  send("onMood", m);
  if (wasOn && !m.active) say("Stopped", "Press Play to start again.");
  wasOn = m.active;
  slot.style.setProperty("--beat", `${60 / ({ ambient: 70, dnb: 174 }[playing] ?? 80)}s`);
  slot.style.setProperty("--amp", (0.35 + 0.65 * m.energy).toFixed(2));
  pose();
  controls();
}

$("play").addEventListener("click", async () => {
  if (on()) return stop();
  if (!await start()) return;
  mood.setManual(true);
  push();
  say(TITLES[playing], "Just the bed, with no events yet. Send one to change it.");
});
$("session").addEventListener("click", async () => {
  if (step || !await start()) return;
  mood = newMood();   // from the top, whatever came before
  playSession();
});
for (const b of document.querySelectorAll("[data-ev]")) b.addEventListener("click", async () => {
  if (await start()) fire(b.id === "ask" && mood.snapshot().duck ? "answer" : b.dataset.ev);
});
for (const r of document.querySelectorAll("input[name=pack]")) r.addEventListener("change", () => choosePack(r.value).catch((e) => console.warn(e.message)));
setPack("lofi");   // a reload can bring back another choice
choosePack("lofi").catch(() => {});
})();
