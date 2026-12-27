// Vibeflo main process: inputs (hook endpoint, transcript tailer) -> mood -> hidden engine window.
const { app, BrowserWindow, clipboard, dialog, globalShortcut, ipcMain, nativeImage, screen, session, shell } = require("electron");
const http = require("http");
const os = require("os");
const { fork } = require("child_process");
const crypto = require("crypto");
const { fileURLToPath } = require("url");
const fs = require("fs");
const path = require("path");
const mood = require("./mood");
const transcript = require("./transcript");
const sessions = require("./sessions");
const coach = require("./coach");
const sessionlog = require("./sessionlog");
const hooks = require("./hooks");
const codex = require("./codex");
const OTHERS = { cursor: require("./cursor"), antigravity: require("./antigravity") };   // more tools with a route of their own (/hook/<name>)
const updater = require("./updater");
const flexport = require("./flexport");
const lyrics = require("./lyrics");
const tts = require("./tts");
const { createTray } = require("./tray");
const { motifOf, waitText } = require("./project");
const { cardData } = require("./card");
const { nextGenre } = require("./dj");

const PORT = +process.env.VIBEFLO_PORT || 4777;   // override only for side-by-side testing; hooks point at 4777
const HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
// Intensity: bigger models and more effort play harder. Tiers by model family; unknown counts as the middle.
const MODEL_TIER = [[/haiku/i, 0, "Haiku"], [/sonnet/i, 0.5, "Sonnet"], [/opus/i, 0.9, "Opus"], [/fable/i, 1, "Fable"]];
const EFFORT_LEVEL = { low: 0, medium: 0.35, high: 0.65, xhigh: 0.85, max: 1 };
function intensityOf(s) {
  const model = (s && transcript.modelOf(s.transcript)) || "", t = MODEL_TIER.find(([re]) => re.test(model));
  const effort = s && Object.hasOwn(EFFORT_LEVEL, s.effort) ? s.effort : null;
  return { value: ((t?.[1] ?? 0.5) + (effort ? EFFORT_LEVEL[effort] : 0.5)) / 2, label: [t?.[2], effort && `${effort} effort`].filter(Boolean).join(", ") };
}
const MAX_BODY = 8 * 1024 * 1024;   // PostToolUse carries tool output; anything bigger is dropped
const PACKS = process.env.VIBEFLO_PACKS ?? path.join(__dirname, "packs");   // the packs the app ships (env: a test of a fresh install)
const VIBE_LABEL = { explore: "Exploring", build: "Building", resolve: "Resolving" };

// Check-in. A work block starts with the first Claude event after this long without one.
const BLOCK_GAP_MS = 30 * 60 * 1000;
const CHECKIN_TIMEOUT_MS = 60 * 1000;   // unanswered popup counts as a skip
const ENERGY = { low: 0.06, mid: 0.15, high: 0.28 };   // where the music rests between bursts
const STEP_UP = { low: "mid", mid: "high", high: "high" };
const MOODS = { calm: -0.03, flat: 0, tense: 0 };      // calm sits a touch lower
const AIMS = new Set(["match", "lift"]);

// Renamed from VibeTunes: an install from before keeps its data folder (settings, your own mix, downloaded packs);
// a new one gets %APPDATA%\\vibeflo. Set before anything reads userData (the single-instance lock does).
// VIBEFLO_DATA: another data folder, for testing a build without touching yours.
{ const old = path.join(app.getPath("appData"), "vibetunes"), now = path.join(app.getPath("appData"), "vibeflo");
  app.setPath("userData", process.env.VIBEFLO_DATA ?? (fs.existsSync(path.join(old, "settings.json")) && !fs.existsSync(path.join(now, "settings.json")) ? old : now)); }
// The uninstaller runs `Vibeflo.exe --remove-hooks`: take Vibeflo's hooks out of Claude Code's settings and quit, before
// the single-instance lock (so a running Vibeflo isn't asked to quit by this).
if (process.argv.includes("--remove-hooks")) {
  try { hooks.set(false); } catch (e) { console.warn(`claude code: couldn't remove hooks (${e.message})`); }
  for (const t of ["codex", "cursor", "antigravity"]) try { hooks[t].set(false); } catch (e) { console.warn(`${t}: couldn't remove hooks (${e.message})`); }
  process.exit(0);
}   // Electron may make an empty one by itself

// One instance at a time, and the newest wins: a second launch tells the running one to quit, then takes over once
// it's gone. So `npm start` always runs the code on disk instead of bouncing off yesterday's copy.
app.on("second-instance", () => { console.log("a new Vibeflo launch is taking over; quitting"); updater.skipInstall(); app.quit(); });
async function takeOver() {
  if (app.requestSingleInstanceLock()) return true;
  console.log("Vibeflo is already running: replacing it...");
  for (let i = 0; i < 40; i++) {   // up to 10 s for it to shut down
    await new Promise((r) => setTimeout(r, 250));
    if (app.requestSingleInstanceLock()) return true;
  }
  return false;
}
app.dock?.hide();

let engine, tray, widget, checkinWin, checkinTimer, galleryWin, settingsWin, logFile, settingsFile, checkinLog, last = "";
let previewing = false, galleryList = [];   // the song gallery: a song playing there (the live music fades out), and what it lists
// the mixer: how loud each live group plays, 1 = as made. typing a touch down and vocal chops up are the shipped balance
const MIX_DEFAULT = { music: 1, typing: 0.7, hits: 1, melody: 1, band: 1, chops: 1.5, bass: 1 };
let settings = { pack: "lofi", volume: 0.8, muted: false, widget: false, widgetPos: null, checkin: null, lastActivity: 0, leadMode: "follow",
  midiOut: null, midiBuiltin: false, audioOut: "", autoLevel: false,   // outputs: MIDI port name (null = off), audio device id ("" = system default)
  coach: true, autoSong: true, mascot: true, modelIntensity: true,   // extras, each switchable in Settings
  lyrics: false, lyricsClaude: false, vocals: false, liveVocals: false, callResponse: false, voice: "",
  sound: { melody: "auto", typing: "auto", mood: "balanced", shuffle: false, fills: true },   // tray → Sound ("auto" = the pack's own style)   // voice: "" = the system default   // extras that read your words: off until you turn them on
  block: null,      // the current work block's log { file, song } (song: path once its session song is made)
  lastSong: null,   // { block, n, seed, title, project, startPack, file }: enough to re-render it for an FL Studio export
  projectStyle: true, projectPacks: {}, hotkeys: true,
  djMoves: true, djHome: null,   // the DJ may change genre, near djHome: the one you (or auto-level, or a project's style) picked
  cuesOnly: false,   // no music, only the alerts and stingers: for playing over your own
  motifs: true, remind: true, sayNeeds: false,   // when Claude needs you: the project's own notes first, again while it waits, and its name out loud
  mix: { ...MIX_DEFAULT },
  ownMix: true, ownSeed: null, ownStamp: 0,
  packCatalog: true,
  appUpdates: true,   // Settings → Updates: new Vibeflo versions from GitHub Releases, installed when you quit
  avatar: "auto" };   // the widget's DJ: "auto" = each pack's own, or one name for every pack   // the genre menu lists packs you can download (nothing downloads until you press it)   // your own mix: packs rendered from this install's seed (null = not rendered yet)   // style per project: the pack you last picked while a project led, by its folder path
let djTracks = 0;   // tracks since the genre last changed
const djRecent = [];   // genres in the order they were last on
let soundNow = null, voiceList = [], midiPorts = [], audioDevices = [], packBpm = 80, activePack = null, lastChip = "null";
let engineReady = false, songBusy = false, notice = null, recStream = null, recFile = null, recBytes = 0;   // what the engine can see right now

// Your own mix: every pack re-rendered here from this install's seed, so no two installs sound alike. A pack missing
// there (added since the last render) plays the shipped one.
const ownDir = () => path.join(app.getPath("userData"), "packs-own");
const GEN = path.join(__dirname, "scripts", "make-placeholder-pack.js");
// The generator changed (new sounds): render again, same seed; no generator: never. Its code's contents, not file
// times: inside the installed app every update has new times, and the dev build shares these settings, so times would
// re-render everything after each update or dev run. New samples come with generator code that uses them.
const genStamp = () => {
  try {
    const h = crypto.createHash("sha256");
    for (const f of [GEN, path.join(__dirname, "scripts", "samples.js")]) h.update(fs.readFileSync(f));
    return h.digest("hex").slice(0, 16);
  } catch { return settings.ownStamp; }
};
const packDir = (name) => {
  const own = path.join(ownDir(), name);
  return settings.ownMix && settings.ownSeed !== null && fs.existsSync(path.join(own, "manifest.json")) ? own : shipDir(name);
};
// Packs come shipped with the app (PACKS) or downloaded from the genre menu (userData/packs-dl).
const dlDir = () => path.join(app.getPath("userData"), "packs-dl");
const PACK_NAME = /^(?=.{1,40}$)[a-z0-9]+(?:[ -][a-z0-9]+)*$/;   // a pack folder's name: lower-case words, single spaces or hyphens
const shipDir = (name) => (fs.existsSync(path.join(PACKS, name, "manifest.json")) ? path.join(PACKS, name) : path.join(dlDir(), name));
const listPacks = () => [...new Set([PACKS, dlDir()].flatMap((d) => (fs.existsSync(d) ? fs.readdirSync(d).filter((n) => PACK_NAME.test(n) && fs.existsSync(path.join(d, n, "manifest.json"))) : [])))];
// Throws with a readable reason when a manifest can't drive the engine (bad JSON, no sections, no files...).
// a file a manifest names: a plain file in the pack's own folder (no folders, no "..", no dot files)
const plainFile = (f) => typeof f === "string" && /^[\w][\w .-]*\.(ogg|wav|mp3|flac)$/.test(f) && !f.includes("..");
function readManifest(name, dir = packDir(name)) {
  const m = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
  const bad = !(m.bpm > 0) ? "bpm" : !(m.bars > 0) ? "bars" : !m.layers || typeof m.layers !== "object" ? "layers"
    : !Array.isArray(m.sections) || !m.sections.length ? "sections"
    : m.sections.some((s) => !s?.files || !Object.keys(s.files).length || Object.entries(s.files).some(([l, f]) => !m.layers[l] || !plainFile(f))) ? "section files"
    : m.fills !== undefined && (!Array.isArray(m.fills) || !m.fills.every(plainFile)) ? "fills" : null;
  if (bad) throw new Error(`manifest has no valid "${bad}"`);
  return m;
}

// Level dial: packs with a numeric "level" in their manifest (-4 extreme focus, -3 ambient, -2 jazz ... 0 house ... +3 drum & bass).
// Read once at startup; several packs can share a level. Packs without a level can still be picked, they just sit off the dial.
let packCache = null;
const packs = () => (packCache ??= listPacks().flatMap((name) => {
  let m;
  try { m = readManifest(name, shipDir(name)); } catch (e) { console.warn(`pack ${name} skipped: ${e.message}`); return []; }   // level and style: the shipped pack's, whatever mix plays
  return [{ name, level: Number.isInteger(m.level) ? m.level : null, bpm: m.bpm, chops: m.style?.chops !== false }];
}).sort((a, b) => (a.level ?? 99) - (b.level ?? 99) || (a.bpm ?? 0) - (b.bpm ?? 0) || a.name.localeCompare(b.name)));   // within a level: slower first
const levelOf = (name) => packs().find((p) => p.name === name)?.level ?? null;
const levelRange = () => { const l = packs().map((p) => p.level).filter((x) => x !== null); return l.length ? [Math.min(...l), Math.max(...l)] : [0, 0]; };
// One step up (+1) or down (-1) from the current pack: the next pack on the dial, in dial order (level, then tempo),
// so packs sharing a level are each a step. Off the dial: the nearest level in that direction.
function packStep(dir) {
  const dial = packs().filter((p) => p.level !== null), i = dial.findIndex((p) => p.name === settings.pack);
  if (i >= 0) return dial[i + dir]?.name ?? null;
  const cur = levelOf(settings.pack) ?? 0;
  const cands = packs().filter((p) => p.level !== null && (dir > 0 ? p.level > cur : p.level < cur));
  cands.sort((a, b) => dir * (a.level - b.level));
  return cands[0]?.name ?? null;
}

// The genre that was picked, wherever the DJ has gone since.
const homePack = () => (settings.djMoves && packs().some((p) => p.name === settings.djHome) ? settings.djHome : settings.pack);

function loadSettings() {
  const mix = settings.mix, sound = settings.sound;   // the defaults, before a saved file replaces them
  try { Object.assign(settings, JSON.parse(fs.readFileSync(settingsFile, "utf8"))); } catch {}
  settings.mix = { ...mix, ...(settings.mix && typeof settings.mix === "object" ? settings.mix : {}) };   // a key added since the file was saved keeps its default
  settings.sound = { ...sound, ...(settings.sound && typeof settings.sound === "object" ? settings.sound : {}) };
  if (!settings.projectPacks || typeof settings.projectPacks !== "object") settings.projectPacks = {};
  if (!packs().some((p) => p.name === settings.pack)) settings.pack = packs().find((p) => p.name === "lofi")?.name ?? packs()[0]?.name ?? "lofi";
  settings.pack = homePack();   // start from your pick, not from where the DJ had got to
}
function saveSettings(retry = true) {   // tmp + rename, so a crash mid-write never leaves a broken file
  try {
    fs.writeFileSync(settingsFile + ".tmp", JSON.stringify(settings, null, 2));
    fs.renameSync(settingsFile + ".tmp", settingsFile);
  } catch (e) {
    if (retry) setTimeout(() => saveSettings(false), 500);   // held by antivirus or the indexer: once more shortly
    else console.warn(`settings: couldn't save (${e.message})`);
  }
}

// Last check-in answers set the baseline; with none ever given, the local clock does.
function baselineFor(c) {
  if (!c) {
    const h = new Date().getHours();
    return { energy: h >= 22 || h < 6 ? 0.06 : h >= 18 ? 0.1 : 0.15, tension: 0 };
  }
  const lift = c.aim === "lift";
  return { energy: ENERGY[lift ? STEP_UP[c.energy] : c.energy] + MOODS[c.mood], tension: c.mood === "tense" && !lift ? 0.2 : 0 };
}
const baselineLabel = () => {
  const c = settings.checkin;
  return c ? `Set by check-in: ${c.energy}, ${c.mood}, ${c.aim === "lift" ? "lift me" : "match me"}` : "Set by time of day";
};

// ---- Song gallery (tray → Songs → Song gallery…): your saved songs, newest first. The window only ever sends back an
// index into galleryList, never a path. Delete moves the song's MP3, .txt and FL Studio folder to the Recycle Bin. ----
function listSongs() {
  let names = [];
  try { names = fs.readdirSync(songsDir()); } catch {}
  const logs = new Map(sessionlog.starts().map((l) => [stamp(l.start), l.file]));   // a song's title ends in its block's start time
  galleryList = names.filter((n) => n.endsWith(".mp3")).map((n) => {
    const mp3 = path.join(songsDir(), n), base = mp3.slice(0, -4), txt = base + ".txt", png = base + ".png", fl = base + " (FL Studio)";
    const name = n.slice(0, -4).replace(/^(?:Vibeflo|VibeTunes) – /, ""), parts = name.split(" – ");   // songs made before the rename too
    let text = ""; try { text = fs.readFileSync(txt, "utf8").split("\n").slice(1).join("\n").trim(); } catch {}   // line 1 is the title
    return { mp3, txt, png, fl, log: logs.get(/\d{4}-\d\d-\d\d \d\d\.\d\d(?= \(\d+\)$|$)/.exec(name)?.[0]) ?? null, title: name, project: parts.length > 1 ? parts[0] : "", date: fs.statSync(mp3).mtimeMs, url: require("url").pathToFileURL(mp3).href, text, hasFL: fs.existsSync(fl) };
  }).sort((a, b) => b.date - a.date);
  return galleryList.map(({ title, project, date, url, text, hasFL, log }, id) => ({ id, title, project, date, url, text, hasFL, hasCard: !!log }));
}
function openGallery() {
  if (galleryWin) { galleryWin.show(); galleryWin.focus(); return; }
  galleryWin = new BrowserWindow({
    width: 560, height: 680, minWidth: 420, minHeight: 360, show: false, title: "Vibeflo songs", backgroundColor: "#16151a", autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: true },
  });
  galleryWin.loadFile("gallery.html");
  galleryWin.once("ready-to-show", () => galleryWin.show());
  galleryWin.on("closed", () => { galleryWin = null; if (previewing) { previewing = false; sendOutput(); } });
}
const fromGallery = (e) => e.sender === galleryWin?.webContents;
const songOf = (id) => (Number.isInteger(id) ? galleryList[id] : null);
ipcMain.handle("gallery:list", (e) => (fromGallery(e) ? listSongs() : []));
ipcMain.on("gallery:playing", (e, on) => { if (fromGallery(e) && previewing !== !!on) { previewing = !!on; sendOutput(); } });
ipcMain.on("gallery:reveal", (e, id) => { const s = fromGallery(e) && songOf(id); if (s) shell.showItemInFolder(s.mp3); });
// The session card: the gallery draws it from these numbers and sends the picture back, to save next to the song or copy.
ipcMain.handle("gallery:card", (e, id) => {
  const s = fromGallery(e) && songOf(id);
  try { return s?.log ? cardData(sessionlog.read(s.log)) : null; } catch (err) { console.warn(`card: ${err.message}`); return null; }
});
ipcMain.handle("gallery:card-out", (e, id, how, png) => {
  const s = fromGallery(e) && songOf(id);
  if (!s || !(png instanceof Uint8Array) || png.length > 8e6) return false;
  const buf = Buffer.from(png), img = nativeImage.createFromBuffer(buf);
  if (img.isEmpty()) return false;
  try {
    if (how === "copy") clipboard.writeImage(img); else fs.writeFileSync(s.png, buf);
    return true;
  } catch (err) { console.warn(`card: couldn't ${how === "copy" ? "copy" : "save"} it (${err.message})`); return false; }
});
ipcMain.handle("gallery:delete", async (e, id) => {
  const s = fromGallery(e) && songOf(id);
  if (!s) return null;
  const { response } = await dialog.showMessageBox(galleryWin, { type: "question", buttons: ["Move to Recycle Bin", "Cancel"], defaultId: 1, cancelId: 1,
    message: `Delete "${s.title}"?`, detail: `Its MP3${fs.existsSync(s.txt) ? ", lyrics file" : ""}${fs.existsSync(s.png) ? ", session card" : ""}${s.hasFL ? " and FL Studio folder" : ""} go to the Recycle Bin, so you can still get them back.` });
  if (response !== 0) return null;
  for (const f of [s.mp3, s.txt, s.png, s.fl]) if (fs.existsSync(f)) await shell.trashItem(f).catch((err) => console.warn(`gallery: couldn't move ${path.basename(f)} (${err.message})`));
  console.log(`gallery: moved "${s.title}" to the Recycle Bin`);
  return listSongs();
});

// Renders your own mix in a low-priority child process into packs-own.new, then swaps it in; the engine reloads the
// playing pack, which crossfades in at the next section. Meanwhile the music plays on as before.
let mixJob = null;   // { child, done, total } while rendering
function renderMix(seed = Math.floor(Math.random() * 2 ** 31)) {
  if (mixJob || !listPacks().length) return;
  const tmp = ownDir() + ".new", stamp = genStamp();   // the generator as it is now: a change mid-render renders again next time
  fs.rmSync(tmp, { recursive: true, force: true });
  const child = fork(GEN, [...listPacks(), "--seed", String(seed), "--out", tmp], { stdio: ["ignore", "pipe", "pipe", "ipc"] });   // only the packs you have
  try { os.setPriority(child.pid, os.constants.priority.PRIORITY_LOW); } catch {}
  const job = mixJob = { child, done: 0, total: listPacks().length };
  console.log(`own mix: rendering (seed ${seed})`);
  child.stdout.on("data", (d) => { job.done += (String(d).match(/^wrote /gm) ?? []).length; refreshTray(); });
  child.stderr.on("data", (d) => console.warn(`own mix: ${String(d).trim()}`));
  child.on("close", (code) => {   // close, not exit: stdout has drained by then
    mixJob = null;
    if (code !== 0) { console.warn(`own mix: render stopped (exit ${code}); the music stays as it was`); fs.rmSync(tmp, { recursive: true, force: true }); refreshTray(); return; }
    try {   // the old mix stays until the new one is in place
      if (!fs.existsSync(tmp)) throw new Error("nothing was rendered");
      const old = ownDir() + ".old";
      fs.rmSync(old, { recursive: true, force: true });
      if (fs.existsSync(ownDir())) fs.renameSync(ownDir(), old);
      fs.renameSync(tmp, ownDir());
      fs.rmSync(old, { recursive: true, force: true });
    } catch (e) { console.warn(`own mix: couldn't swap in the new loops (${e.message}); trying again next launch`); refreshTray(); return; }
    settings.ownSeed = seed; settings.ownStamp = stamp; saveSettings();
    console.log("own mix: ready");
    if (settings.ownMix) engine?.webContents.send("pack", settings.pack);
    refreshTray();
  });
}

// ---- More packs: a catalog (packs.json: [{ name, level, bpm, size, sha256, file }]) with one .vtpack file per pack
// beside it (scripts/publish-packs.js makes both). CATALOG is the public vibeflo-packs repo's latest release; VIBEFLO_CATALOG
// points it elsewhere (a file: URL for testing; anything else must be https). Nothing is fetched while
// settings.packCatalog is off, and a pack downloads only when you press its button.
const CATALOG = process.env.VIBEFLO_CATALOG ?? "https://github.com/DaveEuson/vibeflo-packs/releases/latest/download/packs.json";   // the public packs repo's newest release
const PACK_FILE = /^[\w-]+\.vtpack$/, MAX_PACK = 200 * 1024 * 1024;
let catalog = null, catalogAt = 0, catalogFailedAt = 0, downloading = null;   // downloading: { name, got, size }
// bytes from an https (or, for tests, file) URL, at most max; onProgress(bytesSoFar) while it arrives
// stall: give up when nothing arrives for this long (not a limit on the whole transfer, so slow connections still finish)
async function getBytes(url, max, onProgress, stall = 30000) {
  const u = new URL(url);
  if (u.protocol === "file:" && CATALOG.startsWith("file:")) { const b = fs.readFileSync(fileURLToPath(u)); if (b.length > max) throw new Error("too big"); return b; }
  if (u.protocol !== "https:") throw new Error(`${u.protocol} not allowed`);
  const ctl = new AbortController(); let timer;
  const wake = () => { clearTimeout(timer); timer = setTimeout(() => ctl.abort(), stall); };
  wake();
  try {
    const r = await fetch(u, { signal: ctl.signal });
    if (new URL(r.url).protocol !== "https:") throw new Error("redirected off https");
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const chunks = [], reader = r.body.getReader(); let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      wake();
      got += value.length; if (got > max) { reader.cancel(); throw new Error("too big"); }
      chunks.push(value); onProgress?.(got);
    }
    return Buffer.concat(chunks);
  } finally { clearTimeout(timer); }
}
async function loadCatalog() {
  if (!CATALOG || !settings.packCatalog) return [];
  if (catalog && Date.now() - catalogAt < 3600 * 1000) return catalog;
  if (Date.now() - catalogFailedAt < 5 * 60 * 1000) return catalog ?? [];   // offline a moment ago: don't hold the menu up again
  let list;
  try { list = JSON.parse(String(await getBytes(CATALOG, 1024 * 1024, null, 5000))); } catch (e) { catalogFailedAt = Date.now(); throw e; }
  catalog = (Array.isArray(list) ? list : []).filter((p) => p && PACK_NAME.test(p.name) && PACK_FILE.test(p.file) && /^[a-f0-9]{64}$/.test(p.sha256)
    && Number.isInteger(p.size) && p.size > 0 && p.size <= MAX_PACK).map(({ name, level, bpm, size, sha256, file }) => ({ name, level: Number.isInteger(level) ? level : null, bpm: Number(bpm) || 0, size, sha256, file }));
  catalogAt = Date.now();
  return catalog;
}
// Updates: each downloaded pack keeps the SHA-256 of the .vtpack it came from (SRC). One that differs from the catalog's
// (or has none: downloaded before this) has a newer version; the genre menu offers to update it. Shipped packs never.
const SRC = ".catalog-sha256";
const shipped = (name) => fs.existsSync(path.join(PACKS, name, "manifest.json"));
const fromCatalog = (name) => { try { return fs.readFileSync(path.join(dlDir(), name, SRC), "utf8").trim(); } catch { return ""; } };
async function outdated() {
  const have = new Set(listPacks());
  return (await loadCatalog()).filter((p) => have.has(p.name) && !shipped(p.name) && fromCatalog(p.name) !== p.sha256);
}
async function updatePacks() {
  if (downloading) return;
  let list;
  try { list = await outdated(); } catch (e) { console.warn(`pack update: ${e.message}`); return; }
  let done = 0;
  for (const p of list) if (await downloadPack(p.name)) done++;
  if (done) { notice = { text: done === 1 ? `Updated ${list[0].name}` : `Updated ${done} packs` }; refreshTray(); }
}
// a rename Windows may refuse for a moment (antivirus holding new files, a file still open)
async function move(from, to) {
  for (let k = 0; ; k++) {
    try { fs.renameSync(from, to); return; } catch (err) { if (k >= 4 || !["EPERM", "EBUSY"].includes(err.code)) throw err; await new Promise((r) => setTimeout(r, 500)); }
  }
}
// .vtpack -> [[file name, bytes]]; plain file names only (no folders, no dot files), sizes that add up
function unbundle(b) {
  if (b.length < 8 || b.toString("latin1", 0, 4) !== "VTPK") throw new Error("not a pack");
  const hl = b.readUInt32LE(4), list = JSON.parse(b.toString("utf8", 8, 8 + hl));
  if (!Array.isArray(list) || !list.length || list.length > 500) throw new Error("bad header");
  let at = 8 + hl;
  const out = list.map(({ name, size }) => {
    if (typeof name !== "string" || !/^[\w][\w .-]*\.(ogg|wav|json)$/.test(name) || name.includes("..") || !Number.isInteger(size) || size < 0) throw new Error("bad file in pack");
    const f = [name, b.subarray(at, at + size)]; at += size; return f;
  });
  if (at !== b.length) throw new Error("pack size doesn't add up");
  return out;
}
// Downloads a pack, or a newer version of one downloaded before (the old one stays until the new one is in place).
// true once it's in.
async function downloadPack(name) {
  if (downloading || shipped(name)) return false;
  const job = downloading = { name, got: 0, size: 1 };   // claimed now, so a second press can't start another
  const dest = path.join(dlDir(), name), tmp = path.join(dlDir(), `.${name}.part`);
  let shown = 0;
  try {
    const entry = (await loadCatalog()).find((p) => p.name === name);
    if (!entry) throw new Error("not in the catalog");
    const had = fs.existsSync(path.join(dest, "manifest.json"));
    if (had && fromCatalog(name) === entry.sha256) return false;   // already this version
    job.size = entry.size; refreshTray();
    const bytes = await getBytes(new URL(entry.file, CATALOG).href, entry.size, (got) => { job.got = got; if (Date.now() - shown > 250) { shown = Date.now(); refreshTray(); } });
    if (bytes.length !== entry.size || crypto.createHash("sha256").update(bytes).digest("hex") !== entry.sha256) throw new Error("checksum doesn't match the catalog");
    const files = unbundle(bytes);
    fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
    for (const [f, data] of files) fs.writeFileSync(path.join(tmp, f), data);
    const m = readManifest(name, tmp);   // throws on an unusable pack (bad fields, files outside its folder)
    if (m.name !== name) throw new Error("the pack inside has another name");
    const have = new Set(files.map(([f]) => f)), named = [...m.sections.flatMap((s) => Object.values(s.files)), ...(m.fills ?? [])];
    if (!named.every((f) => have.has(f))) throw new Error("the pack is missing files its manifest names");
    fs.writeFileSync(path.join(tmp, SRC), entry.sha256);
    const old = path.join(dlDir(), `.${name}.old`);
    fs.rmSync(old, { recursive: true, force: true });
    if (had) await move(dest, old); else fs.rmSync(dest, { recursive: true, force: true });
    try { await move(tmp, dest); } catch (err) { if (had) fs.renameSync(old, dest); throw err; }
    fs.rmSync(old, { recursive: true, force: true });
    packCache = null;
    console.log(`pack ${had ? "update" : "download"}: ${name} ready (${(entry.size / 1e6).toFixed(1)} MB)`);
    if (had && name === settings.pack) engine?.webContents.send("pack", name);   // playing it: hear the new version now
    return true;
  } catch (e) {
    console.warn(`pack download: ${name} failed (${e.message})`);
    fs.rmSync(tmp, { recursive: true, force: true });
    notice = { text: `Couldn't download ${name}` };
    return false;
  } finally { downloading = null; refreshTray(); }
}
// the widget's menu: catalog packs you don't have yet, then downloaded ones with a newer version (update: true)
// ([] when off, offline or not hosted)
ipcMain.handle("widget:catalog", async (e) => {
  if (!fromWidget(e)) return [];
  try {
    const have = new Set(listPacks()), get = (await loadCatalog()).filter((p) => !have.has(p.name)).map(({ name, level, bpm, size }) => ({ name, level, bpm, size }));
    return [...get, ...(await outdated()).map(({ name, size }) => ({ name, size, update: true }))];
  }
  catch (err) { console.warn(`pack catalog: ${err.message}`); return []; }
});
ipcMain.on("widget:download", (e, name) => { if (fromWidget(e) && typeof name === "string" && PACK_NAME.test(name) && !listPacks().includes(name)) downloadPack(name); });
ipcMain.on("widget:update", (e) => { if (fromWidget(e)) updatePacks(); });

// Settings window: shows the tray's view model (pushed on every refreshTray) and calls actions by name.
// Only the names below, each with its arguments checked here; nothing it sends is a path.
// Claude Code's hooks to Vibeflo (Settings → Claude Code): "on", "partial", "off" or "error"; read again whenever Settings opens
let claudeHooks = "off", codexHooks = "off", cursorHooks = "off", antigravityHooks = "off";
let warnDismissed = null;   // the widget's "not connected" chip, closed with ×: it stays shut for this warning, and comes back if it changes or clears and returns
const checkHooks = () => { claudeHooks = hooks.status(); codexHooks = hooks.codex.status(); cursorHooks = hooks.cursor.status(); antigravityHooks = hooks.antigravity.status(); if (!connectWarn()) warnDismissed = null; };
// Why Vibeflo may be deaf, as a short line for the tray, widget and Settings (null = fine). The others are optional: off
// is fine as long as Claude Code is on; only a half-installed one warns. One of them alone being on is fine too.
function connectWarn() {
  if (claudeHooks === "partial") return "Claude Code hooks are incomplete";
  if (claudeHooks === "error") return "Claude Code's settings can't be read";
  if (codexHooks === "partial") return "Codex hooks are incomplete";
  if (cursorHooks === "partial") return "Cursor hooks are incomplete";
  if (antigravityHooks === "partial") return "Antigravity hooks are incomplete";
  return ![claudeHooks, codexHooks, cursorHooks, antigravityHooks].includes("on") ? "Not connected to Claude Code" : null;
}
function openSettings() {
  checkHooks();
  if (settingsWin) { settingsWin.show(); settingsWin.focus(); refreshTray(); return; }
  settingsWin = new BrowserWindow({
    width: 600, height: 760, minWidth: 460, minHeight: 400, show: false, title: "Vibeflo settings", backgroundColor: "#16151a", autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: true },
  });
  settingsWin.loadFile("settings.html");
  settingsWin.once("ready-to-show", () => settingsWin.show());
  settingsWin.on("closed", () => { settingsWin = null; });
}
const bool = (v) => v === true;
function connect(tool, name, v) {
  const h = hooks[tool];
  try { h.set(bool(v)); console.log(`${tool}: hooks ${bool(v) ? "added to" : "taken out of"} ${h.file()}`); }
  catch (e) { console.warn(`${tool}: couldn't change ${h.file()} (${e.message})`); notice = { text: `Couldn't change ${name}'s hooks` }; }
  checkHooks(); refreshTray();
}
const FROM_SETTINGS = {
  setClaude: (v) => {
    try { hooks.set(bool(v)); console.log(`claude code: hooks ${bool(v) ? "added to" : "taken out of"} ${hooks.file()}`); }
    catch (e) { console.warn(`claude code: couldn't change ${hooks.file()} (${e.message})`); notice = { text: "Couldn't change Claude Code's settings" }; }
    checkHooks(); refreshTray();
  },
  setCodex: (v) => connect("codex", "Codex", v),
  setCursor: (v) => connect("cursor", "Cursor", v),
  setAntigravity: (v) => connect("antigravity", "Antigravity", v),
  setMuted: (v) => actions.setMuted(bool(v)),
  setVolume: (v) => { if (typeof v === "number" && Number.isFinite(v)) actions.setVolume(Math.round(Math.min(1, Math.max(0, v)) * 100) / 100); },
  setPack: (p) => actions.setPack(String(p)),
  levelStep: (d) => { if (d === 1 || d === -1) actions.levelStep(d); },
  setProjectStyle: (v) => actions.setProjectStyle(bool(v)),
  forgetProjectStyle: () => actions.forgetProjectStyle(),
  setWidget: (v) => actions.setWidget(bool(v)),
  setSound: (k, v) => actions.setSound(String(k), v),
  shuffleNow: () => actions.shuffleNow(),
  setLeadMode: (m, id) => {
    if (m === "follow" || m === "busiest") actions.setLeadMode(m);
    else if (m === "pinned" && sessions.view().list.some((x) => x.id === id)) actions.setLeadMode(m, id);
  },
  setExtra: (k, v) => actions.setExtra(String(k), bool(v)),
  setAutoLevel: (v) => actions.setAutoLevel(bool(v)),
  setDjMoves: (v) => actions.setDjMoves(bool(v)),
  setVoice: (v) => { if (v === "" || voiceList.includes(v)) actions.setVoice(v); },
  setHotkeys: (v) => actions.setHotkeys(bool(v)),
  setMidiOut: (p) => { if (p === null || p === settings.midiOut || midiPorts.includes(p)) actions.setMidiOut(p); },
  setMidiBuiltin: (v) => actions.setMidiBuiltin(bool(v)),
  setAudioOut: (id) => { if (id === "" || id === settings.audioOut || audioDevices.some((d) => d.id === id)) actions.setAudioOut(id); },
  setOwnMix: (v) => actions.setOwnMix(bool(v)),
  setAvatar: (v) => { if (["auto", "bop", "volt", "fern", "nova", "scat", "rue"].includes(v)) { settings.avatar = v; saveSettings(); refreshTray(); } },
  setPackCatalog: (v) => { settings.packCatalog = bool(v); catalog = null; saveSettings(); refreshTray(); },
  setAppUpdates: (v) => { settings.appUpdates = bool(v); saveSettings(); updater.set(settings.appUpdates); refreshTray(); },
  rerollMix: () => actions.rerollMix(),
  setMix: (k, v) => actions.setMix(String(k), v),
  resetMix: () => actions.resetMix(),
  setFlTemplate: () => actions.setFlTemplate(),
  clearFlTemplate: () => actions.clearFlTemplate(),
  openGallery: () => actions.openGallery(),
  openSongs: () => actions.openSongs(),
};
ipcMain.on("settings:do", (e, name, ...args) => { if (e.sender === settingsWin?.webContents && Object.hasOwn(FROM_SETTINGS, name)) FROM_SETTINGS[name](...args); });
ipcMain.on("settings:ready", (e) => { if (e.sender === settingsWin?.webContents) refreshTray(); });

function openCheckin() {
  if (checkinWin) return;
  const W = 300, H = 182, { workArea } = screen.getPrimaryDisplay();
  let x = workArea.x + workArea.width - W - 24, y = workArea.y + workArea.height - H - 24;
  if (widget) { const b = widget.getBounds(); x = Math.max(workArea.x, b.x + b.width - W); y = b.y - H - 4 >= workArea.y ? b.y - H - 4 : b.y + b.height + 4; }
  checkinWin = new BrowserWindow({
    width: W, height: H, x, y, show: false,
    frame: false, transparent: true, resizable: false, maximizable: false, minimizable: false, fullscreenable: false,
    alwaysOnTop: true, skipTaskbar: true, hasShadow: false,
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: true },
  });
  checkinWin.setAlwaysOnTop(true, "floating");
  checkinWin.loadFile("checkin.html");
  checkinWin.once("ready-to-show", () => checkinWin.showInactive());   // a click answers; typing stays in your editor
  checkinWin.on("closed", () => { checkinWin = null; clearTimeout(checkinTimer); });
  checkinTimer = setTimeout(() => finishCheckin(null), CHECKIN_TIMEOUT_MS);
  console.log("check-in: asked");
}

function finishCheckin(a) {
  const ok = a && Object.hasOwn(ENERGY, a.energy) && Object.hasOwn(MOODS, a.mood) && AIMS.has(a.aim);
  if (ok) settings.checkin = { energy: a.energy, mood: a.mood, aim: a.aim };
  saveSettings();
  fs.appendFile(checkinLog, JSON.stringify({ t: new Date().toISOString(), ...(ok ? settings.checkin : { skipped: true }) }) + "\n", () => {});
  mood.setBaseline(baselineFor(settings.checkin));
  console.log(`check-in: ${ok ? "answered" : "skipped"} -> ${baselineLabel()}`);
  checkinWin?.destroy();
  push(true);
}

// Once per work block: first event after a long quiet spell. lastActivity is saved (at most once a minute) so a restart doesn't re-ask.
function noteActivity(now = Date.now()) {
  if (now - settings.lastActivity > BLOCK_GAP_MS) {
    openCheckin();
    const prev = settings.block;
    if (prev && !prev.song && settings.autoSong) makeSong(prev, true);   // normally already made while you were away; this covers a closed app
    settings.block = { file: sessionlog.begin(now), song: null };
    saveSettings();
  }
  if (now - settings.lastActivity > 60000) { settings.lastActivity = now; saveSettings(); }
}

function refreshTray() {   // tray + widget views
  const warn = connectWarn();
  const m = mood.snapshot(), label = settings.muted ? "Stopped" : m.active ? VIBE_LABEL[m.vibe] : warn ? "Not connected" : "Waiting";
  const view = {
    waits: waitsNow().map((w) => w.text), cuesOnly: settings.cuesOnly, motifs: settings.motifs, remind: settings.remind, sayNeeds: settings.sayNeeds,
    warn, nowPlaying: settings.muted ? "Muted" : `${settings.cuesOnly ? "Cues only" : `Now spinning ${settings.pack}`}: ${label}${warn && m.active ? ` · ${warn}` : ""}`, baseline: baselineLabel(),
    sessions: sessions.view(), intensity: settings.modelIntensity ? intensityOf(sessions.lead()).label : null, outputs: { midiOut: settings.midiOut, midiBuiltin: settings.midiBuiltin, midiPorts, audioOut: settings.audioOut, audioDevices },
    playing: m.active, muted: settings.muted, pack: settings.pack, packs: packs(), claude: claudeHooks, claudeFile: hooks.file(), codex: codexHooks, codexFile: hooks.codex.file(), cursor: cursorHooks, cursorFile: hooks.cursor.file(), antigravity: antigravityHooks, antigravityFile: hooks.antigravity.file(),
    project: leadCwd() ? { name: path.basename(leadCwd()), pack: settings.projectPacks[leadCwd()] ?? null } : null, projectStyle: settings.projectStyle,
    mix: settings.mix, mixDefault: MIX_DEFAULT, packCatalog: settings.packCatalog, appUpdates: settings.appUpdates, version: app.getVersion(), updateReady: updater.ready(), ownMix: settings.ownMix, ownReady: settings.ownSeed !== null, mixing: mixJob ? { done: mixJob.done, total: mixJob.total } : null,
    chip: chipNow(), downloading: downloading && { name: downloading.name, pct: Math.floor(100 * downloading.got / downloading.size) },
    more: !settings.packCatalog ? [] : catalog ? ((have) => catalog.filter((p) => !have.has(p.name)).map(({ name, size }) => ({ name, size })))(new Set(listPacks())) : catalogFailedAt ? [] : null,   // null: not fetched yet
    hotkeys: settings.hotkeys, hotkeyList: HOTKEYS.map(([keys, label], i) => ({ keys: keysLabel(hotkeysOn[i] ?? C_A + keys[0]), label, taken: settings.hotkeys && !hotkeysOn[i] })), canUp: !!packStep(1), canDown: !!packStep(-1),
    volume: settings.volume, widget: settings.widget, djMoves: settings.djMoves, autoLevel: settings.autoLevel, coach: settings.coach, autoSong: settings.autoSong, mascot: settings.mascot, avatar: settings.avatar, modelIntensity: settings.modelIntensity, lyrics: settings.lyrics, lyricsClaude: settings.lyricsClaude, vocals: settings.vocals, liveVocals: settings.liveVocals, callResponse: settings.callResponse, voice: settings.voice, voices: voiceList, sound: settings.sound, soundNow, recording: !!recStream, lastSong: settings.lastSong?.title ?? null, flTemplate: fs.existsSync(flTemplate()),
  };
  tray?.refresh(view);
  settingsWin?.webContents.send("settings:state", view);
  const [lo, hi] = levelRange();
  widget?.webContents.send("state", {
    pack: settings.pack, packs: packs().map(({ name, level, bpm }) => ({ name, level, bpm })), downloading: downloading && { name: downloading.name, pct: Math.floor(100 * downloading.got / downloading.size) }, label, sounding: m.active && !settings.muted, vibe: m.vibe, energy: m.energy, duck: m.duck, bpm: packBpm,
    level: levelOf(settings.pack), lo, hi, canUp: !!packStep(1), canDown: !!packStep(-1), chip: chipNow(), recording: !!recStream, mascot: settings.mascot, avatar: settings.avatar, lyrics: settings.lyrics, vocals: settings.vocals,
    volume: settings.volume,
  });
}

// ---- Songs: session songs and recordings land in Music/Vibeflo ----
const flTemplate = () => path.join(app.getPath("userData"), "fl-template.flp");   // the user's own FL project, picked in the tray
const songsDir = () => process.env.VIBEFLO_SONGS ?? path.join(app.getPath("music"), "Vibeflo");   // VIBEFLO_SONGS: another folder, for testing
// Renamed from VibeTunes: move the old songs folder once (a rename, nothing deleted), if there's no new one yet
function moveOldSongs() {
  if (process.env.VIBEFLO_SONGS) return;
  const old = path.join(app.getPath("music"), "VibeTunes");
  if (!fs.existsSync(old)) return;
  try {
    if (!fs.existsSync(songsDir())) { fs.renameSync(old, songsDir()); console.log(`songs: moved ${old} to ${songsDir()}`); return; }
    // both exist (an earlier move failed, say a song was open): move what's left, never over a file of the same name
    for (const f of fs.readdirSync(old)) if (!fs.existsSync(path.join(songsDir(), f))) fs.renameSync(path.join(old, f), path.join(songsDir(), f));
    if (!fs.readdirSync(old).length) fs.rmdirSync(old);
  } catch (e) { console.warn(`songs: couldn't move ${old} (${e.message}); trying again next launch`); }
}
const SONG_MIN_ACTIVE_S = 10 * 60;   // a block needs this much music time before it gets a song of its own
const stamp = (t) => { const d = new Date(t), p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}`; };
const safeName = (s) => s.replace(/[<>:"/\\|?*\x00-\x1f]/g, "-").slice(0, 120);
function freePath(base) {   // "name.mp3", or "name (2).mp3" if that's taken
  for (let i = 1; ; i++) { const p = path.join(songsDir(), `${base}${i > 1 ? ` (${i})` : ""}.mp3`); if (!fs.existsSync(p)) return p; }
}
// Minimal ID3v2.3 tag (UTF-16) so players show a name, plus the story: summary as the comment, timeline as lyrics.
// With real lyrics, those take the lyrics frame and the timeline joins the comment.
function id3(title, notes = {}) {
  if (notes.lyrics) notes = { summary: [notes.summary, notes.timeline].filter(Boolean).join("\n\n"), timeline: notes.lyrics };
  const u16 = (text) => Buffer.from("\ufeff" + text, "utf16le");
  const frame = (id, body) => { const h = Buffer.alloc(10); h.write(id, 0); h.writeUInt32BE(body.length, 4); return Buffer.concat([h, body]); };
  const text = (id, t) => frame(id, Buffer.concat([Buffer.from([1]), u16(t)]));
  const described = (id, t) => frame(id, Buffer.concat([Buffer.from([1]), Buffer.from("eng"), u16(""), Buffer.from([0, 0]), u16(t)]));   // COMM / USLT
  const frames = Buffer.concat([
    text("TIT2", title), text("TPE1", "Vibeflo"),
    ...(notes.summary ? [described("COMM", notes.summary)] : []),
    ...(notes.timeline ? [described("USLT", notes.timeline)] : []),
  ]), n = frames.length;
  return Buffer.concat([Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, (n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f]), frames]);
}

// Turn a block's log into a song. auto: the block is over (marks it done); otherwise a "so far" song on request.
function makeSong(block, auto) {
  if (!block?.file || songBusy || !engineReady) return false;
  let log;
  try { log = sessionlog.read(block.file); } catch { if (auto) block.song = "missing"; return false; }
  const need = auto ? SONG_MIN_ACTIVE_S : 60;
  if (log.entries.length < need) {
    console.log(`song: block has ${log.entries.length}s of music, needs ${need}s`);
    if (auto) { block.song = "too short"; saveSettings(); }
    return false;
  }
  const count = {};
  let lead = null, startPack = null;
  for (const e of log.entries) { if (e.l) lead = e.l; if (e.p && !startPack) startPack = e.p; if (lead) count[lead] = (count[lead] || 0) + 1; }
  const project = Object.entries(count).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "session";
  songBusy = true;
  songJob = { block: auto ? block : null, title: `${project} – ${stamp(log.start)}`, seed: Math.floor(Math.random() * 2 ** 31),
    log: block.file, n: log.entries.length, project, startPack: startPack ?? homePack() };
  console.log(`song: making "${songJob.title}" from ${Math.round(log.entries.length / 60)} min of music`);
  engine.webContents.send("render-song", { entries: log.entries, startPack: songJob.startPack, title: songJob.title, project, seed: songJob.seed });
  return true;
}
let songJob = null;

// The projects waiting on you, longest first. Named once a prompt has been open long enough that you haven't just
// answered it (answering sends no event; mood.js drops those by then).
const WAIT_SHOW_MS = 9000;
const waitHidden = new Set();   // "needs you" chips closed with × on the widget: those prompts stay hidden there
const waitsNow = (now = Date.now()) => mood.waits().filter((w) => now - w.since > WAIT_SHOW_MS)
  .map(({ sid, since }) => ({ sid, since, id: `${sid} ${since}`, text: waitText(sessions.nameFor(sid), now - since) }));

// "Needs you", for one session: the cue, with its project's motif. log: into the session's song too.
function sendHit(kind, sid, log = true) {
  const voice = sessions.voiceOf(sid);
  if (voice === null) return;
  const motif = settings.motifs && (kind === "permission" || kind === "stop") ? motifOf(sessions.folderOf(sid)) : null;
  engine?.webContents.send("hit", { kind, voice, motif });
  if (log) sessionlog.hit(kind, voice);
}
// Once a second: the reminders due, and the spoken alert once per prompt.
const said = new Map();   // session -> the prompt (by its time) already spoken
let saying = Promise.resolve();
function nudge() {
  const due = mood.reminders();   // asked for even when switched off, so switching on doesn't play an old one
  if (settings.remind) for (const sid of due) sendHit("permission", sid, false);
  const open = waitsNow();
  for (const sid of said.keys()) if (!open.some((w) => w.sid === sid)) said.delete(sid);
  if (!settings.sayNeeds || settings.muted) return;
  for (const { sid, since } of open) {
    if (said.get(sid) === since) continue;
    said.set(sid, since);
    const text = `${sessions.nameFor(sid).replace(/[-_.]+/g, " ")} needs you`;
    saying = saying.then(async () => {   // one at a time: they share a scratch folder
      const [wav] = await tts.speak([{ text, rate: 0 }], path.join(app.getPath("userData"), "say-tmp"), settings.voice);
      if (wav && mood.waiting(sid)) engine?.webContents.send("say", wav);
    }).catch((e) => console.warn(`say: skipped (${e.message})`));
  }
}
// Esc, from the session files: the turn is over, though no hook said so.
function escapes() {
  for (const { file, at } of transcript.interrupts()) {
    const sid = sessions.escaped(file, at);
    if (!sid) continue;
    console.log(`esc: ${sessions.nameFor(sid)}`);
    dropHeld(sid);
    react({ hook_event_name: "Interrupted", session_id: sid });
  }
}

// What the chip above the widget shows: who needs you, then a coach suggestion, then a notice (song ready,
// recording saved), then the "not connected" warning (short enough for the chip; the full line is its tooltip). Fix opens Settings.
const WARN_CHIP = { "Not connected to Claude Code": "Not connected", "Claude Code's settings can't be read": "Can't read settings" };
function chipNow() {
  const waiting = waitsNow().find((w) => !waitHidden.has(w.id));
  if (waiting) return { kind: "wait", text: waiting.text, icon: "", title: "Waiting for your answer" };
  const s = settings.coach && !settings.cuesOnly && coach.suggestion();
  if (s) return { kind: "coach", text: s.text, icon: s.dir > 0 ? "▲" : "▼", applied: !!s.applied };
  if (notice) return { kind: "notice", text: notice.text, icon: notice.file ? "▶" : "✓" };
  const w = connectWarn();
  if (w && w !== warnDismissed) return { kind: "warn", text: WARN_CHIP[w] ?? "Hooks incomplete", title: w, icon: "Fix" };
  return null;
}

// The genre menu opens above the pill: the window grows upward by px (the bottom stays put) and shrinks back at 0.
// Returns the height it could give, less if the pill is near the top of the screen.
let menuExtra = 0;
function widgetMenu(px) {
  if (!widget) return 0;
  const b = widget.getBounds(), base = b.height - menuExtra, bottom = b.y + b.height, top = screen.getDisplayMatching(b).workArea.y;
  const extra = Math.max(0, Math.min(Math.round(px), 400, bottom - top - base));
  widget.setBounds({ x: b.x, y: bottom - base - extra, width: b.width, height: base + extra });
  menuExtra = extra;
  return extra;
}

function showWidget(on) {
  if (!on) { widget?.destroy(); return; }
  if (widget) return;
  const { workArea } = screen.getPrimaryDisplay(), W = 380, H = 80;   // extra height: Bop's head pokes above the pill
  let pos = settings.widgetPos;
  // still on its screen if it grew (a wider widget near the right edge): slide it back in rather than reset it
  const home = pos && screen.getAllDisplays().find(({ workArea: a }) => pos.x >= a.x && pos.x < a.x + a.width && pos.y >= a.y && pos.y < a.y + a.height)?.workArea;
  if (home) pos = { x: Math.min(pos.x, home.x + home.width - W), y: Math.min(pos.y, home.y + home.height - H) };
  const visible = pos && screen.getAllDisplays().some(({ workArea: a }) => pos.x >= a.x && pos.y >= a.y && pos.x + W <= a.x + a.width && pos.y + H <= a.y + a.height);
  if (!visible) pos = { x: workArea.x + workArea.width - W - 24, y: workArea.y + workArea.height - H - 24 };   // default: bottom right
  widget = new BrowserWindow({
    width: W, height: H, x: pos.x, y: pos.y, show: false,
    frame: false, transparent: true, resizable: false, maximizable: false, minimizable: false, fullscreenable: false,
    alwaysOnTop: true, skipTaskbar: true, hasShadow: false,
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: true },
  });
  widget.setAlwaysOnTop(true, "floating");
  widget.setVisibleOnAllWorkspaces(true);
  widget.loadFile("widget.html");
  widget.once("ready-to-show", () => widget.showInactive());   // don't steal focus from your editor
  widget.on("moved", () => { const [x, y] = widget.getPosition(); settings.widgetPos = { x, y: y + menuExtra }; saveSettings(); });   // menu open: y is shifted up by the menu
  widget.on("closed", () => { widget = null; menuExtra = 0; });
}

function logLead() {
  const v = sessions.view();
  console.log(`lead (${v.mode}): ${v.lead ?? "none"}; band: ${v.band.join(", ") || "none"}${v.silent ? `; ${v.silent} silent` : ""}`);
}
// Style per project: the leading session's folder, and the pack saved for it (null: none, or the switch is off).
const leadCwd = () => sessions.lead()?.cwd ?? null;
const projectPack = () => { const p = settings.projectStyle && leadCwd() && settings.projectPacks[leadCwd()]; return p && packs().some((x) => x.name === p) ? p : null; };
// Hotkeys (tray → Settings → Hotkeys): work from any app. Each has a first choice and maybe a backup: when another app
// already owns a combination, the next one is used; with none free, that hotkey is shown as taken and the rest still work.
const C_A = "CommandOrControl+Alt+";
const HOTKEYS = [
  [["Up"], "Push it (harder)", () => actions.levelStep(1)],
  [["Down"], "Bring it down (softer)", () => actions.levelStep(-1)],
  [["S"], "Shuffle now", () => actions.shuffleNow()],
  [["M", "0"], "Mute / unmute", () => actions.setMuted(!settings.muted)],
  [["Right"], "Volume up", () => actions.setVolume(Math.min(1, Math.round((settings.volume + 0.1) * 20) / 20))],
  [["Left"], "Volume down", () => actions.setVolume(Math.max(0, Math.round((settings.volume - 0.1) * 20) / 20))],
];
let hotkeysOn = [];   // per hotkey: the combination in use, or null (all taken)
function applyHotkeys() {
  globalShortcut.unregisterAll();
  hotkeysOn = HOTKEYS.map(([keys, , fn]) => (settings.hotkeys ? keys.map((k) => C_A + k).find((k) => globalShortcut.register(k, fn)) ?? null : null));
  if (settings.hotkeys) console.log(`hotkeys: ${hotkeysOn.map((k, i) => k ?? `${HOTKEYS[i][1]} taken`).join(", ")}`);
}
const keysLabel = (k) => k.replace("CommandOrControl", process.platform === "darwin" ? "Cmd" : "Ctrl").replace("Up", "↑").replace("Down", "↓").replace("Right", "→").replace("Left", "←");

// A new lead: log it, and mix in its project's style if it has one.
function leadChanged() {
  logLead();
  const p = projectPack();
  if (p && p !== homePack()) { console.log(`style: ${p} for ${path.basename(leadCwd())}`); actions.setPack(p, false); }
}

function push(log = false) {
  const s = mood.snapshot(), key = JSON.stringify(s);
  if (key === last) return;
  last = key;
  if (log) console.log("mood", key);   // only on events; the per-second decay is noise
  engine?.webContents.send("mood", s);
  refreshTray();
}

const sendOutput = () => engine?.webContents.send("output", settings.muted || previewing ? 0 : settings.volume);

// M1 field check: log event shape only — never prompt text, tool input or tool output.
// Kept to about 10 MB: past LOG_MAX the file becomes hooks.old.jsonl (replacing the one before) and a new one starts.
const LOG_MAX = 5 * 1024 * 1024;
let logSize = -1;   // bytes in hooks.jsonl; -1 until first asked
function logPayload(p, extra) {
  const rec = {
    ...extra, t: new Date().toISOString(), event: p.hook_event_name, keys: Object.keys(p).sort(),
    session_id: p.session_id, agent_id: p.agent_id, tool_name: p.tool_name, effort: typeof p.effort === "string" ? p.effort : undefined,
    notification_type: p.notification_type, cwd: p.cwd, transcript_path: p.transcript_path,
  };
  console.log("hook", rec.event, rec.tool_name ?? rec.notification_type ?? "", (rec.session_id || "").slice(0, 8));
  const line = JSON.stringify(rec) + "\n", n = Buffer.byteLength(line);
  if (logSize < 0) try { logSize = fs.statSync(logFile).size; } catch { logSize = 0; }
  if (logSize + n > LOG_MAX) try { fs.renameSync(logFile, logFile.replace(/\.jsonl$/, ".old.jsonl")); logSize = 0; } catch {}   // held open for a moment: next event tries again
  logSize += n;
  fs.appendFile(logFile, line, () => {});
}

const GRACE_MS = 1500;
const graced = new Map();   // tool_use_id -> { sid, timer, held } for a shell call still inside its grace window (held: past it, but waiting on your permission)
// The window ended. Still waiting on a permission prompt? Then it hasn't started: stay quiet (and ducked), and look again,
// so a long command you approved is still heard. The session's next event ends the wait (see startServer).
function graceOver(p, g) {
  if (mood.waiting(p.session_id)) { g.held = true; g.timer = setTimeout(graceOver, GRACE_MS, p, g); return; }
  graced.delete(p.tool_use_id);
  react(p);
}

// The session moved on while a command waited for permission: you said no, or it's over.
function dropHeld(sid, except) {
  for (const [k, g] of graced) if (g.held && g.sid === sid && k !== except) { clearTimeout(g.timer); graced.delete(k); }
}

// Lead shapes the bed and plays the main voice; band sessions play their own quieter voice; past the cap, silent.
function react(p) {
  const voice = sessions.voiceOf(p.session_id);
  mood.onHook(p, voice === 0);
  push(true);
  const hit = mood.hitFor(p);
  if (hit) sendHit(hit, p.session_id);
  if (hit === "win" || hit === "commit") widget?.webContents.send("celebrate");
  if (settings.liveVocals && voice === 0) {
    if (settings.callResponse && (p.hook_event_name === "UserPromptSubmit" || p.hook_event_name === "Stop")) callResponse(p);
    else { const text = chopFor(p, hit); if (text) chop(text); }
  }
  refreshTray();
}

// Live vocal chops (extra, off by default): a word or two from your prompt, or a shout for a pass, a commit or the
// start of a struggle, spoken by the computer's voice and played faintly on the next bar. The prompt is read here,
// in memory, and dropped; nothing is logged or stored. At most one every 8 s; none while muted or silent.
const CHOP_GAP_MS = 8000;
let chopBusy = false, lastChop = 0, recentFails = [];
function chopFor(p, hit, now = Date.now()) {
  if (p.hook_event_name === "UserPromptSubmit" && typeof p.prompt === "string") {
    if (Math.random() < lyrics.dropRateOf(activePack)) return lyrics.dropOf(activePack);   // the genre's own call ("house music")
    const words = [...new Set(lyrics.analyse(p.prompt).words)].sort((a, b) => b.length - a.length).slice(0, 2);   // longest = usually the meaningful ones
    return words.length ? words.join(", ") : lyrics.dropOf(activePack);
  }
  if (hit === "fail") { recentFails = [...recentFails.filter((t) => now - t < 300000), now]; return recentFails.length === 2 ? "one more time" : null; }
  return hit === "win" ? "tests pass!" : hit === "commit" ? "shipped!" : null;
}
// Call and response (extra, off by default; needs live vocal chops): your prompt summed up in a short line, then
// Claude's reply answered in another when it finishes. Lines come from lyrics.singLine (Claude writes them when
// "Claude writes the lyrics" is on). Your call still gives way to the genre's drop now and then.
async function callResponse(p) {
  const user = p.hook_event_name === "UserPromptSubmit", text = user ? p.prompt : p.last_assistant_message;
  if (typeof text !== "string" || !text.trim()) return;
  if (user && Math.random() < lyrics.dropRateOf(activePack) / 2) { chop(lyrics.dropOf(activePack)); return; }
  try {
    fs.mkdirSync(lyricsCwd(), { recursive: true });
    const line = await lyrics.singLine(text, { user, pack: activePack, claude: settings.lyricsClaude, cwd: lyricsCwd() });
    if (line) chop(line, CR_GAP_MS);
  } catch (e) { console.warn(`chop: skipped (${e.message})`); }
}
const CR_GAP_MS = 3000;   // a quick reply still gets its answer in after the call
async function chop(text, gap = CHOP_GAP_MS) {
  if (packs().find((p) => p.name === activePack)?.chops === false) return;   // a pack that wants quiet (extreme focus)
  if (settings.cuesOnly) return;
  if (chopBusy || Date.now() - lastChop < gap || settings.muted || !mood.snapshot().active) { console.log("chop: skipped (busy, too soon, muted or silent)"); return; }
  chopBusy = true; lastChop = Date.now();
  try {
    const [wav] = await tts.speak([{ text, rate: lyrics.rateOf(activePack) }], path.join(app.getPath("userData"), "chop-tmp"), settings.voice);
    if (wav) { engine?.webContents.send("chop", wav); console.log(`chop: ${text.split(/[ ,]+/).length} word(s) spoken`); }   // never the words
  } catch (err) { console.warn(`chop: skipped (${err.message})`); }
  finally { chopBusy = false; }
}

// A hook payload we act on: an object whose known fields have the types Claude Code sends. The transcript path must
// be a local .jsonl file (never a network path: reading one would make Windows send your credentials to that host).
const STRING_FIELDS = ["session_id", "cwd", "transcript_path", "hook_event_name", "tool_name", "tool_use_id", "agent_id", "notification_type"];
function wellFormed(p) {
  if (!p || typeof p !== "object" || Array.isArray(p)) return false;
  if (STRING_FIELDS.some((k) => p[k] !== undefined && typeof p[k] !== "string")) return false;
  const t = p.transcript_path;
  if (t !== undefined && (!path.isAbsolute(t) || /^[\\/]{2}/.test(t) || !t.toLowerCase().endsWith(".jsonl"))) delete p.transcript_path;
  return true;
}

const ROUTES = new Set(["/hook", "/hook/codex", ...Object.keys(OTHERS).map((t) => `/hook/${t}`)]);
function startServer() {
  const server = http.createServer((req, res) => {
    // Host check blocks web pages (DNS rebinding) from posting fake events.
    // Host check blocks DNS rebinding; browsers send Origin on every POST (even no-cors), Claude Code never does.
    if (req.method !== "POST" || !ROUTES.has(req.url) || !HOSTS.has(req.headers.host) || req.headers.origin !== undefined) { res.writeHead(404).end(); return; }
    const fromCodex = req.url === "/hook/codex", other = req.url.slice("/hook/".length);
    const chunks = []; let size = 0;
    req.on("data", (c) => { size += c.length; if (size <= MAX_BODY) chunks.push(c); });
    req.on("end", () => {
      res.writeHead(200).end(OTHERS[other] ? "{}" : "");   // empty 2xx = no-op for Claude Code, {} for the tools that want JSON; never add context or decisions
      if (size > MAX_BODY) return;
      let p; try { p = JSON.parse(Buffer.concat(chunks)); } catch { return; }
      if (!wellFormed(p)) return;
      if (OTHERS[other]) {
        const qs = OTHERS[other].normalise(p) ?? [];
        logPayload(qs.at(-1) ?? { hook_event_name: String(p.hook_event_name ?? p.hookEventName) }, { src: other, sent: Object.keys(p).sort() });
        for (const q of qs) heard(q);
        return;
      }
      if (p.cursor_version !== undefined) return;   // Cursor can run Claude Code's hooks too: it has its own switch, and shouldn't count twice
      if (fromCodex) {   // log what Codex really sent (key names and types only), then speak Claude Code's shape from here on
        logPayload(p, { src: "codex", response: p.tool_response === undefined ? undefined : codex.shapeOf(p.tool_response) });
        p = codex.normalise(p);
        if (!p) return;
      }
      if (typeof p.cwd === "string" && path.resolve(p.cwd).toLowerCase() === lyricsCwd().toLowerCase()) return;   // our own lyrics call, not you working
      if (!fromCodex) logPayload(p);
      heard(p);
    });
  });
  // One event, in Claude Code's shape by now.
  function heard(p) {
    if (settings.coach) coach.onHook(p);   // frustration signals; reads the prompt text in memory only
    noteActivity();
    transcript.watch(p.transcript_path);
    sessionlog.transcript(p.transcript_path);   // the path only, so lyrics can find this block's words later
    const leadBefore = sessions.lead();
    sessions.note(p);
    if (sessions.lead() !== leadBefore) leadChanged();
    // Grace window: a shell call (Bash / PowerShell) only reacts if it's still running after GRACE_MS; quick ones stay silent.
    const id = p.tool_use_id, ev = p.hook_event_name;
    if (ev === "PreToolUse" && mood.isShell(p.tool_name) && id) {
      const g = { sid: p.session_id, held: false };
      g.timer = setTimeout(graceOver, GRACE_MS, p, g);
      graced.set(id, g);
      return;
    }
    if (ev !== "Notification" && ev !== "PermissionRequest") dropHeld(p.session_id, id);
    if (graced.has(id)) {   // finished (or failed) inside the window: no sound for the start, but it counts toward pace
      clearTimeout(graced.get(id).timer); graced.delete(id);
      mood.quickShell(sessions.voiceOf(p.session_id) === 0);
    }
    react(p);
  }
  let tries = 0;
  server.on("error", (e) => {
    // the copy this launch replaced can still be letting go of the port: try again for up to 5 s
    if (e.code === "EADDRINUSE" && ++tries <= 20) { setTimeout(() => server.listen(PORT, "127.0.0.1"), 250); return; }
    console.error(`hook server: ${e.message}`); app.quit();
  });
  server.listen(PORT, "127.0.0.1", () => console.log(`listening on http://127.0.0.1:${PORT}/hook`));
}

// Typing rate only. The key's code is used for one thing: a held key auto-repeats, and only its first press
// counts until it's let go. The codes of keys currently held are kept in memory only, never logged or stored.
// macOS needs Accessibility; if it's declined (or the hook fails anywhere) start() throws and we run hooks-only.
function startTyping() {
  try {
    const { uIOhook } = require("uiohook-napi");
    const held = new Map();   // keycode -> its last keydown; repeats come every ~30-500 ms, so a quiet second = a missed keyup
    uIOhook.on("keydown", (e) => {
      const now = Date.now(), last = held.get(e.keycode);
      held.set(e.keycode, now);
      if (last !== undefined && now - last < 1000) return;   // auto-repeat from a held key
      engine?.webContents.send("hit", { kind: "key", voice: 0 }); sessionlog.key(); mood.input();   // your typing is always the lead
    });
    uIOhook.on("keyup", (e) => held.delete(e.keycode));
    // The mouse plays nothing; it only says you're still at it (keeps the music going). At most once a second.
    let lastMouse = 0;
    const mouse = () => { const now = Date.now(); if (now - lastMouse > 1000) { lastMouse = now; mood.input(now); } };
    for (const ev of ["mousemove", "mousedown", "wheel"]) uIOhook.on(ev, mouse);
    uIOhook.start();
    app.on("will-quit", () => uIOhook.stop());
    console.log("typing: on");
  } catch (e) {
    console.warn(`typing: off (${e.message}); running hooks-only`);
  }
}

// name: a pack to switch to, or null for the one in settings (engine start-up).
ipcMain.handle("pack:load", (e, name) => {
  if (!fromEngine(e)) return null;
  const pick = name && packs().some((p) => p.name === name) ? name : settings.pack;
  const dir = packDir(pick), manifest = readManifest(pick);
  const fills = Array.isArray(manifest.fills) ? manifest.fills.filter((f) => typeof f === "string" && fs.existsSync(path.join(dir, f))) : [];   // optional one-bar drum fills
  const names = new Set([...manifest.sections.flatMap((s) => Object.values(s.files)), ...fills]);
  return { manifest, files: Object.fromEntries([...names].map((f) => [f, fs.readFileSync(path.join(dir, f))])) };
});
// Real instruments for the live hits and typing (CC0 recordings in samples/vcsl): { kalimba: { "A4": bytes }, vibes: {...} }.
ipcMain.handle("samples:load", (e) => {
  if (!fromEngine(e)) return null;
  const out = {};
  // the Rhodes: one velocity layer (v4: every note; v1 and v3 skip the top octaves); the grand: octaves 2-6 (a full set would be a lot of memory for a melody)
  const ONLY = { rhodes: /_v4\./, grand: /_[A-G]#?[2-6]_/ };
  for (const inst of ["kalimba", "vibes", "piano", "rhodes", "grand"]) {
    const vcsl = path.join(__dirname, "samples", "vcsl", inst), dir = fs.existsSync(vcsl) ? vcsl : path.join(__dirname, "samples", inst);
    out[inst] = {};
    for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
      const m = /_([A-G]#?\d)_/.exec(f);
      if (m && f.endsWith(".wav") && (ONLY[inst]?.test(f) ?? true)) out[inst][m[1]] ??= fs.readFileSync(path.join(dir, f));
    }
  }
  // one-shots for the band in drum & bass: other sessions play recorded hats and shakers, one sound per voice
  out.perc = {};
  for (const [name, inst, file] of [["hat", "hihat", "HiHat_HitC_v3_rr1_Mid.wav"], ["slap", "shaker", "Mid_Shaker_Slap_rr1.wav"],
    ["shake", "shaker", "Mid_ShakerDouble_Down_rr1.wav"], ["hat2", "hihat", "HiHat_HitC_v2_rr2_Mid.wav"]]) {
    const f = path.join(__dirname, "samples", "vcsl", inst, file);
    if (fs.existsSync(f)) out.perc[name] = fs.readFileSync(f);
  }
  return out;
});
const sendOutputs = () => {
  engine?.webContents.send("midi-config", { port: settings.midiOut, builtin: settings.midiBuiltin });
  engine?.webContents.send("audio-out", settings.audioOut);
  engine?.webContents.send("sound", settings.sound);
  engine?.webContents.send("mix", settings.mix);
  engine?.webContents.send("cues", settings.cuesOnly);
};
ipcMain.on("engine:ready", (e) => { if (!fromEngine(e)) return; engineReady = true; last = ""; sendOutput(); sendOutputs(); push(); });
const fromEngine = (e) => e.sender === engine?.webContents;
// The engine couldn't load a pack (missing/corrupt audio). Go back to what's playing (or any other pack at
// start-up) so a broken pack is never left saved. Returns the pack to try instead.
ipcMain.handle("pack:failed", (e, name) => {
  if (!fromEngine(e)) return null;
  const failed = name || settings.pack;
  console.warn(`pack: ${failed} failed to load; keeping ${activePack ?? "another pack"}`);
  if (settings.pack === failed) {
    const others = packs().filter((p) => p.name !== failed);
    settings.pack = activePack && activePack !== failed ? activePack : (others.find((p) => p.name === "lofi") ?? others[0])?.name ?? failed;
    if (settings.djHome === failed) settings.djHome = settings.pack;
    saveSettings(); refreshTray();
  }
  return settings.pack;
});
// The engine says which pack is actually sounding (it swaps at a section boundary, so a little after you pick).
ipcMain.on("pack:active", (e, name) => {
  if (!fromEngine(e)) return;
  if (name !== activePack) { djTracks = 0; djRecent.push(String(name)); }
  activePack = String(name);
  packBpm = packs().find((p) => p.name === activePack)?.bpm ?? packBpm;   // Bop dances at the pack's tempo
  refreshTray();
});
// Lyrics extra: the block's words (from the transcripts it logged), fitted to the song's sections. Never throws.
async function songLyrics(job, sections) {
  if (!settings.lyrics || !Array.isArray(sections) || !sections.length) return null;
  try {
    const log = sessionlog.read(job.log), entries = log.entries.slice(0, job.n);
    const commits = entries.reduce((n, e) => n + (e.h || []).filter(([h]) => h === "commit").length, 0);
    fs.mkdirSync(lyricsCwd(), { recursive: true });
    const r = await lyrics.makeLyrics({ files: sessionlog.transcriptsOf(log.entries), start: log.start, times: entries.map((e) => e.t), sections,
      project: job.project, seed: job.seed, commits, claude: settings.lyricsClaude, cwd: lyricsCwd() });
    console.log(r ? `lyrics: ${r.parts.length} sections (${r.by === "claude" ? "written by Claude" : "local"})` : "lyrics: no words found for this block");
    return r;
  } catch (err) { console.warn(`lyrics: skipped (${err.message})`); return null; }
}
// Claude-written lyrics run `claude` here: an empty folder, so its own hooks (if any) are recognised and ignored.
const lyricsCwd = () => path.join(app.getPath("userData"), "lyrics-cwd");

// Mid-render, once the song's sections are laid out: the lyrics for them (a session song makes them now; an FL export
// reuses its song's), plus each line spoken by the computer's voice when Sing the lyrics is on.
// -> null, or { parts, vocals: [{ p, l, bytes }] } (part and line index, WAV bytes).
ipcMain.handle("song:words", async (e, sections) => {
  if (!fromEngine(e) || !settings.lyrics) return null;
  let parts = null;
  if (songJob) { songJob.lyr = await songLyrics(songJob, sections); parts = songJob.lyr?.parts; }
  else if (flJob) parts = flJob.lyrics;
  if (!parts?.length) return null;
  const vocals = [];
  if (settings.vocals) {
    const lines = parts.flatMap((part, p) => part.lines.map((text, l) => ({ p, l, text, rate: lyrics.rateOf(part.pack) })));
    try {
      const wavs = await tts.speak(lines, path.join(app.getPath("userData"), "vocals-tmp"), settings.voice);
      lines.forEach((x, i) => { if (wavs[i]) vocals.push({ p: x.p, l: x.l, bytes: wavs[i] }); });
      console.log(`vocals: ${vocals.length} of ${lines.length} lines spoken`);
    } catch (err) { console.warn(`vocals: skipped (${err.message})`); }
  }
  return { parts, vocals };
});

ipcMain.handle("song:save", async (e, { title, bytes, summary, timeline }) => {
  if (!fromEngine(e) || !songJob) return null;
  const job = songJob, lyr = job.lyr ?? null;   // made mid-render (song:words)
  fs.mkdirSync(songsDir(), { recursive: true });
  const file = freePath(safeName(`Vibeflo – ${title}`)), notes = { summary: String(summary || ""), timeline: String(timeline || ""), lyrics: lyr?.text };
  fs.writeFileSync(file, Buffer.concat([id3(String(title), notes), Buffer.from(bytes)]));
  // Track notes next to the song, easy to paste wherever you share it.
  fs.writeFileSync(file.replace(/\.mp3$/, ".txt"), `${title}\n${notes.summary}\n\n${notes.timeline}\n${lyr ? `\nLYRICS\n\n${lyr.text}\n` : ""}`);
  if (job.block) job.block.song = file;
  const { log, n, seed, title: t, project, startPack } = job;
  settings.lastSong = { block: log, n, seed, title: t, project, startPack, file, lyrics: lyr?.parts ?? null };   // the FL export puts the same lyrics in its MIDI
  saveSettings();
  songJob = null; songBusy = false;
  notice = { text: "Your set is ready", file };
  console.log(`song: saved ${file}`);
  refreshTray();
  return file;
});
let flJob = null;
const stemFile = (index, name) => `${String(index).padStart(2, "0")} ${safeName(String(name))}.wav`;
ipcMain.handle("fl:stem", (e, { index, name, data, sampleRate }) => {
  if (!fromEngine(e) || !flJob || !Number.isInteger(index) || index < 0 || index > 99) return false;
  flexport.writeWav(path.join(flJob.folder, stemFile(index, name)), data, sampleRate);
  return true;
});
ipcMain.handle("fl:finish", (e, r) => {
  if (!fromEngine(e) || !flJob) return null;
  const midiName = safeName(`${flJob.title}.mid`);
  const tracks = flexport.writeMidi(path.join(flJob.folder, midiName), { title: flJob.title, bpm: r.bpm, notes: r.notes, markers: r.markers, lyrics: flJob.lyrics });
  let flpName = null, placed = [];
  if (fs.existsSync(flTemplate())) {
    try {
      flpName = safeName(`${flJob.title}.flp`);
      const stems = r.stems.map((name, i) => ({ name, file: path.join(flJob.folder, stemFile(i + 1, name)) }));
      placed = flexport.writeFlp(path.join(flJob.folder, flpName), fs.readFileSync(flTemplate()), { title: flJob.title, stems, bpm: r.bpm, seconds: r.seconds });
    } catch (err) { console.warn(`fl: no .flp (${err.message}); stems + MIDI only`); flpName = null; }
  }
  flexport.writeReadme(path.join(flJob.folder, "README.txt"), { ...r, title: flJob.title, tracks, midiName, flpName, placed, lyrics: flJob.lyrics });
  console.log(`fl: saved ${flJob.folder} (${r.stems.length} stems, MIDI: ${tracks.join(", ")}${flpName ? `, ${flpName} with ${placed.join(", ")}` : ""})`);
  notice = { text: "FL Studio export ready", file: flJob.folder };
  flJob = null; songBusy = false;
  refreshTray();
  return true;
});
ipcMain.on("fl:failed", (e, msg) => {
  if (!fromEngine(e)) return;
  console.warn(`fl: export failed (${msg})`);
  flJob = null; songBusy = false;
});
ipcMain.on("song:failed", (e, msg) => {
  if (!fromEngine(e)) return;
  console.warn(`song: failed (${msg})`);
  if (songJob?.block) { songJob.block.song = "failed"; saveSettings(); }
  songJob = null; songBusy = false;
});
ipcMain.on("record:data", (e, bytes) => { if (fromEngine(e) && recStream) { recStream.write(Buffer.from(bytes)); recBytes += bytes.length; } });
ipcMain.on("record:end", (e) => {
  if (!fromEngine(e) || !recStream) return;
  const file = recFile, kept = recBytes > 0;
  recStream.end(() => { if (!kept) fs.rm(file, { force: true }, () => {}); });
  recStream = null;
  notice = kept ? { text: "Recording saved", file } : null;
  console.log(kept ? `recording: saved ${file}` : "recording: nothing to keep (it was silent)");
  refreshTray();
});
ipcMain.on("midi:ports", (e, names) => { if (fromEngine(e) && Array.isArray(names)) { midiPorts = names.map(String); console.log(`midi ports: ${midiPorts.join(", ") || "none"}`); refreshTray(); } });
ipcMain.on("audio:devices", (e, list) => { if (fromEngine(e) && Array.isArray(list)) { audioDevices = list.map((d) => ({ id: String(d.id), name: String(d.name) })); console.log(`audio outputs: ${audioDevices.map((d) => d.name).join(", ") || "none"}`); refreshTray(); } });

const actions = {
  setMuted(v) { settings.muted = v; if (v) mood.setManual(false); saveSettings(); sendOutput(); refreshTray(); },
  setVolume(v) { settings.volume = v; saveSettings(); sendOutput(); refreshTray(); },
  // chisle: reloading the engine page swaps packs with a ~1s gap; crossfade if that gap bothers.
  // Switching packs: the engine loads it in the background and crossfades at the next section boundary.
  // remember: a pick you made (not auto-level or a project's own style coming back), saved for the leading project
  // byDj: the DJ moving on, which leaves your pick (djHome) where it is
  setPack(p, remember = true, byDj = false) {
    if (!packs().some((x) => x.name === p)) return;
    settings.djHome = byDj ? homePack() : p;
    if (remember && settings.projectStyle && leadCwd()) { settings.projectPacks[leadCwd()] = p; saveSettings(); refreshTray(); }
    if (p === settings.pack) { saveSettings(); return; }
    settings.pack = p; saveSettings();
    if (!byDj) coach.levelChanged();
    engine?.webContents.send("pack", p);
    console.log(`pack: ${p} (level ${levelOf(p) ?? "none"})`);
    refreshTray();
  },
  levelStep(dir, remember = true) { const p = packStep(dir); if (p) actions.setPack(p, remember); },
  setHotkeys(v) { settings.hotkeys = v; saveSettings(); applyHotkeys(); refreshTray(); },
  setOwnMix(v) { settings.ownMix = v; saveSettings(); if (v && settings.ownSeed === null) renderMix(); else engine?.webContents.send("pack", settings.pack); refreshTray(); },
  rerollMix() { if (settings.ownMix) renderMix(); },
  // Mixer: key is one of MIX_DEFAULT's, v 0..2 in steps of 0.05; anything else is ignored.
  setMix(key, v) {
    if (!Object.hasOwn(MIX_DEFAULT, key) || typeof v !== "number" || !Number.isFinite(v)) return;
    settings.mix = { ...settings.mix, [key]: Math.round(Math.min(2, Math.max(0, v)) * 20) / 20 }; saveSettings(); sendOutputs(); refreshTray();
  },
  resetMix() { settings.mix = { ...MIX_DEFAULT }; saveSettings(); sendOutputs(); refreshTray(); },
  setProjectStyle(v) { settings.projectStyle = v; saveSettings(); if (v) leadChanged(); refreshTray(); },
  forgetProjectStyle() { if (leadCwd()) { delete settings.projectPacks[leadCwd()]; saveSettings(); refreshTray(); } },
  setDjMoves(v) { const home = homePack(); settings.djMoves = v; actions.setPack(home, false); refreshTray(); },   // off: back to your pick
  setAutoLevel(v) { settings.autoLevel = v; saveSettings(); refreshTray(); },
  // Extras: on/off switches for everything beyond the soundtrack itself.
  setExtra(key, v) { if (key === "lyrics" && !v && settings.lastSong) settings.lastSong.lyrics = null;   // the lines made from your words don't outlive the switch
    if (["coach", "autoSong", "mascot", "modelIntensity", "lyrics", "lyricsClaude", "vocals", "liveVocals", "callResponse", "cuesOnly", "motifs", "remind", "sayNeeds"].includes(key)) { settings[key] = v; saveSettings(); if (key === "cuesOnly") engine?.webContents.send("cues", v); push(); refreshTray(); } },
  // Settings: optional MIDI out to your own synths, and which audio device plays the built-in sound.
  // Sound options. key: melody | typing | mood | shuffle | fills; anything unknown is ignored.
  setSound(key, v) {
    const ok = { melody: ["auto", "on", "low", "off"], typing: ["auto", "kalimba", "low", "off"], mood: ["balanced", "brighter", "darker"], shuffle: [true, false], fills: [true, false] }[key];
    if (!ok?.includes(v)) return;
    settings.sound = { ...settings.sound, [key]: v }; saveSettings(); sendOutputs(); refreshTray();
  },
  shuffleNow() { engine?.webContents.send("shuffle"); },
  setVoice(name) { settings.voice = String(name || ""); saveSettings(); refreshTray(); },
  setMidiOut(name) { settings.midiOut = name; saveSettings(); sendOutputs(); refreshTray(); },
  setMidiBuiltin(v) { settings.midiBuiltin = v; saveSettings(); sendOutputs(); refreshTray(); },
  setAudioOut(id) { settings.audioOut = id; saveSettings(); sendOutputs(); refreshTray(); },
  setWidget(v) { settings.widget = v; saveSettings(); showWidget(v); refreshTray(); console.log(`widget: ${v ? "shown" : "hidden"}`); },
  // Widget button: stop = mute; play = unmute and keep playing even with no Claude activity, until stopped.
  togglePlay() {
    const sounding = mood.snapshot().active && !settings.muted;
    mood.setManual(!sounding);
    actions.setMuted(sounding);
    push();
  },
  checkin: () => openCheckin(),
  // Record what you hear to an MP3 (silent and muted stretches are skipped). Not remembered across restarts.
  setRecording(on) {
    if (on && !recStream) {
      try { fs.mkdirSync(songsDir(), { recursive: true }); }
      catch (e) { console.warn(`recording: can't write to ${songsDir()} (${e.message})`); notice = { text: "Couldn't start recording" }; refreshTray(); return; }
      recFile = freePath(safeName(`Vibeflo recording ${stamp(Date.now())}`));
      const stream = recStream = fs.createWriteStream(recFile);
      stream.on("error", (e) => {   // e.g. Windows' Controlled Folder Access, a full or offline OneDrive folder
        console.warn(`recording: stopped (${e.message})`);
        if (recStream === stream) { recStream = null; engine?.webContents.send("record", false); }
        notice = { text: "Recording stopped: couldn't save" }; refreshTray();
      });
      stream.write(id3(`Vibeflo recording ${stamp(Date.now())}`));
      recBytes = 0;
      engine?.webContents.send("record", true);
    } else if (!on && recStream) engine?.webContents.send("record", false);   // the engine flushes, then sends record:end
    refreshTray();
  },
  // FL Studio export of the last song: re-rendered from its log with the same seed, as stems + MIDI + README.
  exportFL() {
    const ls = settings.lastSong;
    if (!ls || songBusy || !engineReady) { console.log(`fl: ${!ls ? "make a song first" : "busy, try again in a minute"}`); return; }
    let entries;
    try { entries = sessionlog.read(ls.block).entries.slice(0, ls.n); } catch { console.warn("fl: that song's session log is gone"); return; }
    fs.mkdirSync(songsDir(), { recursive: true });
    let folder = path.join(songsDir(), safeName(`Vibeflo – ${ls.title} (FL Studio)`));
    for (let i = 2; fs.existsSync(folder); i++) folder = path.join(songsDir(), safeName(`Vibeflo – ${ls.title} (FL Studio) (${i})`));
    fs.mkdirSync(folder);
    songBusy = true;
    flJob = { folder, title: ls.title, lyrics: Array.isArray(ls.lyrics) ? ls.lyrics : null };
    console.log(`fl: exporting "${ls.title}"`);
    engine.webContents.send("export-fl", { entries, startPack: ls.startPack, project: ls.project, seed: ls.seed, title: ls.title });
  },
  // Pick an FL project to use as the template for .flp exports: one where a Vibeflo export's stems sit in the Playlist.
  async setFlTemplate() {
    const fl = path.join(app.getPath("documents"), "Image-Line", "FL Studio", "Projects");
    const { canceled, filePaths } = await dialog.showOpenDialog({ title: "FL Studio template", defaultPath: fs.existsSync(fl) ? fl : undefined, filters: [{ name: "FL Studio project", extensions: ["flp"] }], properties: ["openFile"] });
    if (canceled || !filePaths[0]) return;
    try {
      const buf = fs.readFileSync(filePaths[0]), stems = flexport.flpTemplateStems(buf).map((f) => f.stem);
      fs.writeFileSync(flTemplate(), buf);
      console.log(`fl: template set from ${filePaths[0]} (audio clips: ${stems.join(", ")})`);
      dialog.showMessageBox({ message: "FL Studio template set", detail: `FL Studio exports now include a .flp project. Clips found: ${stems.join(", ")}.` });
    } catch (err) { dialog.showMessageBox({ type: "warning", message: "Can't use that project as a template", detail: err.message }); }
    refreshTray();
  },
  clearFlTemplate() { fs.rmSync(flTemplate(), { force: true }); refreshTray(); },
  makeSongNow() { if (!makeSong(settings.block, false)) console.log("song: nothing to make yet (needs a minute of music in this block)"); },
  openSongs() { fs.mkdirSync(songsDir(), { recursive: true }); shell.openPath(songsDir()); },
  openGallery: () => openGallery(),
  openSettings: () => openSettings(),
  // Lead mode: "follow" (session you last prompted), "busiest", or "pinned" to one session id (not saved: ids don't outlive a session).
  setLeadMode(m, id) {
    sessions.setMode(m, id);
    if (m !== "pinned") { settings.leadMode = m; saveSettings(); }
    leadChanged(); push(); refreshTray();
  },
  installUpdate: () => updater.install(),
  // The chip, from the widget or the tray: "yes" (accept the suggestion / play the song) or "no" (dismiss).
  chip(answer) {
    const c = chipNow();
    if (!c) return;
    if (c.kind === "coach") {
      const s = coach.suggestion();
      if (answer === "yes" && !s.applied) actions.levelStep(s.dir); else coach.dismiss();
    } else if (c.kind === "wait") {
      if (answer === "no") waitHidden.add(waitsNow().find((w) => !waitHidden.has(w.id)).id);
    } else if (c.kind === "warn") {
      if (answer === "yes") openSettings(); else warnDismissed = connectWarn();
    } else {
      if (answer === "yes" && notice.file) shell.openPath(notice.file);
      notice = null;
    }
    refreshTray();
  },
  // More packs from the tray's Genre menu: the catalog is fetched when the menu opens (as the widget's genre menu does),
  // so the list is there the next time it opens.
  trayOpened() { if (settings.packCatalog && !(catalog && Date.now() - catalogAt < 3600 * 1000)) loadCatalog().catch((e) => console.warn(`pack catalog: ${e.message}`)).then(refreshTray); },   // offline too: "Looking for more packs…" goes
  downloadPack(name) { if (typeof name === "string" && PACK_NAME.test(name) && !listPacks().includes(name)) downloadPack(name); },
  quit: () => app.quit(),
};
ipcMain.on("checkin:done", (e, a) => { if (checkinWin && e.sender === checkinWin.webContents) finishCheckin(a); });
ipcMain.on("widget:toggle", (e) => { if (fromWidget(e)) actions.togglePlay(); });
const fromWidget = (e) => e.sender === widget?.webContents;
ipcMain.on("chip", (e, answer) => { if (fromWidget(e)) actions.chip(answer); });
ipcMain.on("widget:level", (e, dir) => { if (e.sender === widget?.webContents && (dir === 1 || dir === -1)) actions.levelStep(dir); });
// The DJ mixed in a new track: mark it with a drop.
// A track is about to end: every one or two, the DJ makes the next one a neighboring genre.
ipcMain.on("dj:ending", (e) => {
  if (!fromEngine(e) || !settings.djMoves || settings.muted || settings.cuesOnly) return;
  if (++djTracks < 2 && Math.random() < 0.5) return;
  const p = nextGenre(packs(), homePack(), settings.pack, djRecent);
  if (!p) return;
  djRecent.push(p);   // even if it fails to load, so it isn't the first choice again
  console.log(`dj: moving to ${p} (you picked ${homePack()})`);
  actions.setPack(p, false, true);
});
ipcMain.on("dj:track", (e) => { if (fromEngine(e) && settings.liveVocals) { const d = lyrics.dropOf(activePack); if (d) chop(d); } });
ipcMain.on("widget:shuffle", (e) => { if (fromWidget(e)) actions.shuffleNow(); });
// Volume slider: heard live while dragging; saved (and the tray updated) once you let go.
ipcMain.on("widget:volume", (e, v, done) => {
  if (!fromWidget(e) || typeof v !== "number" || !Number.isFinite(v)) return;
  settings.volume = Math.round(Math.min(1, Math.max(0, v)) * 100) / 100;
  sendOutput();
  if (done) { saveSettings(); refreshTray(); }
});
ipcMain.on("sound:now", (e, picks) => { if (fromEngine(e)) { soundNow = picks && typeof picks === "object" ? { melody: String(picks.melody), typing: String(picks.typing), mood: String(picks.mood) } : null; refreshTray(); } });
ipcMain.on("widget:lyrics", (e) => { if (fromWidget(e)) actions.setExtra("lyrics", !settings.lyrics); });
ipcMain.on("widget:hide", (e) => { if (fromWidget(e)) actions.setWidget(false); });
ipcMain.on("widget:settings", (e) => { if (fromWidget(e)) openSettings(); });
ipcMain.handle("widget:menu", (e, px) => (fromWidget(e) ? widgetMenu(Number(px) || 0) : 0));
ipcMain.on("widget:pack", (e, name) => { if (fromWidget(e) && typeof name === "string") actions.setPack(name); });
ipcMain.on("widget:record", (e) => { if (fromWidget(e)) actions.setRecording(!recStream); });
ipcMain.on("widget:ready", (e) => { if (fromWidget(e)) refreshTray(); });

app.whenReady().then(async () => {
  if (!(await takeOver())) { console.log("The running Vibeflo didn't quit. Use Quit Vibeflo in its tray menu, then try again."); app.exit(1); return; }
  moveOldSongs();
  // Only the engine page gets MIDI and output-device names; nothing else is ever granted. Electron files even a plain
  // requestMIDIAccess() as "midiSysex"; the engine never sends SysEx, only notes and all-notes-off.
  const MIDI = new Set(["midi", "midiSysex"]);
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(wc === engine?.webContents && MIDI.has(perm)));
  session.defaultSession.setPermissionCheckHandler((wc, perm) => wc === engine?.webContents && (MIDI.has(perm) || perm === "media" || perm === "speaker-selection"));
  logFile = path.join(app.getPath("userData"), "hooks.jsonl");
  settingsFile = path.join(app.getPath("userData"), "settings.json");
  const firstRun = !fs.existsSync(settingsFile);
  checkinLog = path.join(app.getPath("userData"), "checkins.jsonl");
  sessionlog.init(path.join(app.getPath("userData"), "sessions"));
  loadSettings();
  if (firstRun) saveSettings();   // so a relaunch before anything else saves isn't a first run again
  mood.setBaseline(baselineFor(settings.checkin));
  sessions.setMode(settings.leadMode === "busiest" ? "busiest" : "follow");
  // Still inside the last work block (restarted within 30 min)? Keep logging into it.
  if (settings.block?.file && Date.now() - settings.lastActivity <= BLOCK_GAP_MS) sessionlog.resume(settings.block.file);
  console.log(`payload log: ${logFile}\npack: ${settings.pack} (available: ${packs().map((p) => p.name).join(", ")})`);
  if (!packs().length) { console.error("no music packs found: this build is missing packs/, so nothing can play"); notice = { text: "No music packs found: reinstall Vibeflo" }; }
  tray = createTray(actions);
  refreshTray();
  showWidget(settings.widget);
  engine = new BrowserWindow({
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true, sandbox: true,
      autoplayPolicy: "no-user-gesture-required",
      backgroundThrottling: false,
    },
  });
  engine.webContents.on("console-message", (e) => console.log("[engine]", e.message));
  // The engine page crashed (out of memory, a GPU or audio driver): bring the music back instead of going silent for good.
  engine.webContents.on("render-process-gone", (e, d) => {
    console.warn(`engine: gone (${d.reason}); reloading`);
    engineReady = false; songBusy = false; songJob = null; flJob = null;
    setTimeout(() => engine?.webContents.reload(), 1000);
  });
  engine.loadFile("engine.html");
  if (hooks.upgrade()) console.log(`claude code: hooks brought up to date in ${hooks.file()}`);   // connected with an older Vibeflo
  checkHooks();   // before the first view, so "not connected" isn't flashed (or missed) at start-up
  startServer();
  startTyping();
  applyHotkeys();
  updater.set(settings.appUpdates, (v) => { notice = { text: `Vibeflo ${v} ready: installs when you quit` }; refreshTray(); });
  // your own mix: first run, or the generator has new sounds since the last render (same seed, so it stays yours)
  setTimeout(() => {
    if (settings.ownMix && (settings.ownSeed === null || settings.ownStamp !== genStamp() || !fs.existsSync(ownDir()))) renderMix(settings.ownSeed ?? undefined);
  }, 15000);
  if (process.env.VIBEFLO_OPEN === "gallery") openGallery();   // for testing: these windows without the tray
  if (process.env.VIBEFLO_OPEN === "settings" || (firstRun && hooks.status() !== "on")) openSettings();   // first run: Settings opens on Connect Claude Code
  tts.voices().then((v) => { voiceList = v; refreshTray(); }).catch((err) => console.warn(`voices: none found (${err.message})`));
  let hookTick = 0;
  setInterval(() => {
    if (++hookTick % 30 === 0) { const was = connectWarn(); checkHooks(); if (connectWarn() !== was) refreshTray(); }   // hooks edited outside the app
    const energyOf = transcript.poll();
    escapes();
    if (sessions.tick()) { leadChanged(); refreshTray(); }
    mood.setTokenEnergy(energyOf(sessions.lead()?.transcript));
    mood.setIntensity(settings.modelIntensity ? intensityOf(sessions.lead()).value : 0.5);
    mood.tick();
    nudge();
    push();
    // Only time when Claude is working and the music is audible counts (not Play-with-no-Claude, not muted).
    const snap = mood.snapshot();
    const sug = settings.coach && !settings.cuesOnly && coach.tick({ ...snap, active: snap.active && !settings.muted && mood.claudeActive() }, settings.checkin?.aim, (d) => levelOf(settings.pack) !== null && !!packStep(d));   // off the dial: no suggestions
    if (sug) {
      console.log(`coach: ${sug.dir > 0 ? "harder" : "softer"} (${sug.reason})${settings.autoLevel ? ", auto-adjusting" : ""}`);
      if (settings.autoLevel) { coach.applied(); actions.levelStep(sug.dir, false); }
    }
    const ck = JSON.stringify([chipNow(), waitsNow().map((w) => w.text)]);
    if (ck !== lastChip) { lastChip = ck; refreshTray(); }
    sessionlog.tick(Date.now(), { ...snap, active: snap.active && !settings.muted }, settings.djMoves ? homePack() : activePack, sessions.view().lead);
    // Block over (30 min without Claude)? Make its song, once.
    if (settings.autoSong && settings.block && !settings.block.song && Date.now() - settings.lastActivity > BLOCK_GAP_MS) makeSong(settings.block, true);
  }, 1000);
});

app.on("will-quit", () => { recStream?.end(); globalShortcut.unregisterAll(); mixJob?.child.kill(); });   // a recording cut short is still a playable MP3
app.on("window-all-closed", () => {});   // lives in the tray; quit from its menu
