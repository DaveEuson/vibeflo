// Settings window: everything the tray used to hold. Main pushes the tray's view model; each control calls an action by
// name (main checks the name and its arguments). Rebuilt on each change, keeping focus; held while the volume drags.
const $ = (id) => document.getElementById(id);
const act = (name, ...args) => vt.settingsDo(name, ...args);
const MAC = /Mac/i.test(navigator.platform);
let last = "", pending = null, dragging = false;

const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter((k) => k != null && k !== false)); return e; };
const row = (label, sub, ctl, on = true) =>
  el("div", { className: `row${on ? "" : " off"}` }, el("div", { className: "text" }, el("div", { textContent: label }), sub ? el("div", { className: "sub", textContent: sub }) : null), el("div", { className: "ctl" }, ...[ctl].flat()));
const toggle = (id, label, sub, checked, fn, on = true) => {
  const box = el("input", { id, type: "checkbox", className: "switch", role: "switch", checked: !!checked, disabled: !on, ariaLabel: label });
  box.onchange = () => fn(box.checked);
  return row(label, sub, box, on);
};
// opts: [[value, label]]; values are strings
const choose = (id, label, sub, opts, value, fn, on = true) => {
  const sel = el("select", { id, disabled: !on, ariaLabel: label }, ...opts.map(([v, t]) => el("option", { value: v, textContent: t })));
  sel.value = value;
  sel.onchange = () => fn(sel.value);
  return row(label, sub, sel, on);
};
const button = (id, text, fn, on = true) => { const b = el("button", { id, textContent: text, disabled: !on }); b.onclick = fn; return b; };
const section = (title, ...rows) => el("section", {}, el("h2", { textContent: title }), ...rows.flat());

// Your own mix: a switch plus Reroll (a fresh seed), with the render's progress while it runs.
function ownMixRow(s) {
  const sub = s.mixing ? `making your loops: ${s.mixing.done} of ${s.mixing.total} packs (the music plays on)`
    : !s.ownMix ? "off: the same loops every install gets" : s.ownReady ? "every pack's loops made for this computer" : "your loops start rendering shortly";
  const box = el("input", { id: "ownMix", type: "checkbox", className: "switch", role: "switch", checked: !!s.ownMix, ariaLabel: "Your own mix" });
  box.onchange = () => act("setOwnMix", box.checked);
  return row("Your own mix", sub, [button("reroll", "Reroll", () => act("rerollMix"), s.ownMix && s.ownReady && !s.mixing), box]);
}

// Mixer: one slider per live group, 0-200%. Shares the volume slider's drag handling (the window rebuilds on each push).
const MIXER = [["music", "Music", "the loops"], ["typing", "Your typing", null], ["hits", "Claude's hits", "reads, edits, commands, results"], ["melody", "Melody", null],
  ["band", "Other sessions", "the band voices"], ["bass", "Bass", "drum & bass and bass music: their own bass layer"], ["chops", "Vocal chops", "needs Live vocal chops on"]];
function mixRow(key, label, sub, v) {
  const r = el("input", { id: `mix-${key}`, type: "range", min: 0, max: 200, step: 5, value: Math.round(v * 100), ariaLabel: label });
  const t = el("span", { textContent: `${Math.round(v * 100)}%` });
  r.oninput = () => { t.textContent = `${r.value}%`; };
  r.onchange = () => act("setMix", key, r.value / 100);
  r.onpointerdown = () => { dragging = true; };
  return row(label, sub, [r, t]);
}

function render(s) {
  const ss = s.sessions, o = s.outputs, so = s.sound;
  $("now").textContent = [s.nowPlaying, ss.lead && `Lead: ${ss.lead}${s.intensity ? ` (${s.intensity})` : ""}`, ss.band.length && `Band: ${ss.band.join(", ")}`].filter(Boolean).join(" · ");

  const vol = el("input", { id: "volume", type: "range", min: 0, max: 100, value: Math.round(s.volume * 100), ariaLabel: "Volume" });
  const volText = el("span", { textContent: `${Math.round(s.volume * 100)}%` });
  vol.oninput = () => { volText.textContent = `${vol.value}%`; };
  vol.onchange = () => act("setVolume", vol.value / 100);
  vol.onpointerdown = () => { dragging = true; };

  const leadOpts = [["follow", "Follow me"], ["busiest", "Busiest"], ...ss.list.map((x, i) => [`pin${i}`, `Pin: ${x.name}`])];
  const pinIx = ss.mode === "pinned" ? ss.list.findIndex((x) => x.id === ss.pinned) : -1;

  const ports = [...o.midiPorts, ...(o.midiOut && !o.midiPorts.includes(o.midiOut) ? [o.midiOut] : [])];
  const devices = [...o.audioDevices, ...(o.audioOut && !o.audioDevices.some((d) => d.id === o.audioOut) ? [{ id: o.audioOut, name: "Saved device (not connected)" }] : [])];
  const voices = [...new Set([...s.voices, ...(s.voice ? [s.voice] : [])])];

  const other = (id, name, limits) => {
    const f = s[`${id}File`], state = s[id];
    return toggle(id, `Connect ${name}`, {
      on: `${name} tells Vibeflo what it's doing (hooks in ${f}). Your own hooks stay. Early support: ${limits}.`,
      partial: `Some of Vibeflo's ${name} hooks are missing: switch on to add them again.`,
      off: `Early support: ${limits}. Adds hooks to ${f} (a backup is kept); your own hooks stay. Needs curl.`,
      error: `${f} can't be read as ${name} hooks (bad JSON or an unexpected layout), so Vibeflo won't touch it. Fix it, then reopen Settings.`,
    }[state], state === "on", (v) => act(`set${name}`, v), state !== "error");
  };

  $("main").replaceChildren(
    section("Coding tools",
      s.warn ? el("div", { className: "callout", role: "alert" }, el("span", { textContent: `${s.warn}. The music can't follow your work until it is.` }),
        ["Codex", "Cursor", "Antigravity"].some((t) => s.warn.startsWith(t)) ? button("fix", "Repair", () => act(`set${s.warn.split(" ")[0]}`, true))   // the button fixes the tool the warning names
        : s.claude !== "on" && s.claude !== "error" ? button("fix", s.claude === "partial" ? "Repair" : "Connect Claude Code", () => act("setClaude", true)) : null) : null,
      toggle("claude", "Connect Claude Code", {
        on: `Claude Code tells Vibeflo what it's doing (hooks in ${s.claudeFile}). Your own hooks stay.`,
        partial: "Some of Vibeflo's hooks are missing: switch on to add them again.",
        off: `Vibeflo hears nothing from Claude Code until this is on. It adds hooks to ${s.claudeFile} (a backup is kept); your own hooks stay.`,
        error: `${s.claudeFile} isn't valid Claude Code settings (bad JSON or an unexpected hooks layout), so Vibeflo won't touch it. Fix it, then reopen Settings.`,
      }[s.claude], s.claude === "on", (v) => act("setClaude", v), s.claude !== "error"),
      toggle("codex", "Connect Codex", {
        on: `Codex tells Vibeflo what it's doing (hooks in ${s.codexFile}). Codex asks you to trust new hooks once: run /hooks in Codex and trust Vibeflo's. Your own hooks stay.`,
        partial: "Some of Vibeflo's Codex hooks are missing: switch on to add them again.",
        off: `Vibeflo hears nothing from Codex until this is on. It adds hooks to ${s.codexFile} (a backup is kept); your own hooks stay. Needs curl (built into Windows 10 and 11). Early support.`,
        error: `${s.codexFile} isn't valid Codex hooks (bad JSON or an unexpected layout), so Vibeflo won't touch it. Fix it, then reopen Settings.`,
      }[s.codex], s.codex === "on", (v) => act("setCodex", v), s.codex !== "error"),
      other("cursor", "Cursor", "commands are heard when they finish, and it can't tell when Cursor is waiting for your approval. For the desktop app Cursor's docs now call Grok Build"),
      other("antigravity", "Antigravity", "Google's follow-up to Gemini CLI: its app, CLI and IDE. It hears questions Antigravity asks you, but not when it's waiting for your approval")),
    section("Music",
      choose("pack", "Pack", "the level dial: + harder, − softer", s.packs.map((p) => [p.name, p.level === null ? p.name : `${p.level > 0 ? "+" : ""}${p.level}  ${p.name}`]), s.pack, (v) => act("setPack", v)),
      ownMixRow(s),
      toggle("packCatalog", "More packs", "the Genre menu (in the tray, and on the widget) lists packs you can download; nothing downloads until you pick one", s.packCatalog, (v) => act("setPackCatalog", v)),
      row("Level", "one step along the dial", [button("down", "Bring it down", () => act("levelStep", -1), s.canDown), button("up", "Push it", () => act("levelStep", 1), s.canUp)]),
      toggle("djMoves", "Let the DJ change genre", "every track or two it moves to a neighbor of the genre you picked, and comes back", s.djMoves, (v) => act("setDjMoves", v)),
      toggle("projectStyle", "Style per project", "each project keeps the pack you pick while it leads", s.projectStyle, (v) => act("setProjectStyle", v)),
      s.projectStyle && s.project ? row(`Leading session's folder: ${s.project.name}`, `${s.project.pack ? `its style: ${s.project.pack}` : "no style saved yet: the pack you pick now becomes its style"} · only the folder name is used`, button("forget", "Forget", () => act("forgetProjectStyle"), !!s.project.pack)) : null,
      row("Volume", null, [vol, volText]),
      toggle("muted", "Mute", null, s.muted, (v) => act("setMuted", v)),
      toggle("cuesOnly", "Cues only", "no music: just the alerts and the big moments (tests, commits, failures, done), to play over your own", s.cuesOnly, (v) => act("setExtra", "cuesOnly", v)),
      toggle("widget", "Floating widget", null, s.widget, (v) => act("setWidget", v))),
    section("When Claude needs you",
      toggle("motifs", "A sound per project", "three notes of the project's own before \"needs you\" and \"done\"", s.motifs, (v) => act("setExtra", "motifs", v)),
      toggle("remind", "Remind me", "plays again while a prompt waits: after 30 seconds, then less and less often", s.remind, (v) => act("setExtra", "remind", v)),
      toggle("sayNeeds", "Say the project's name", "your computer's voice, once per prompt: \"cart needs you\"", s.sayNeeds, (v) => act("setExtra", "sayNeeds", v))),
    section("Sound",
      choose("melody", "Melody", null, [["auto", "Pack default"], ["on", "On"], ["low", "Low and quiet"], ["off", "Off"]], so.melody, (v) => act("setSound", "melody", v)),
      choose("typing", "Typing sound", null, [["auto", "Pack default"], ["kalimba", "Kalimba"], ["low", "Low vibraphone"], ["off", "Off"]], so.typing, (v) => act("setSound", "typing", v)),
      choose("mood", "Mood", null, [["balanced", "Balanced"], ["brighter", "Brighter (more major)"], ["darker", "Darker (more minor)"]], so.mood, (v) => act("setSound", "mood", v)),
      toggle("fills", "Fills, breakdowns and variations", "drum fills, the odd breakdown, parts dropping in and out", so.fills !== false, (v) => act("setSound", "fills", v)),
      toggle("shuffle", "Shuffle every track", "new picks about every 5 minutes; Off stays off", so.shuffle, (v) => act("setSound", "shuffle", v)),
      row("Shuffle now", s.soundNow ? `last: melody ${s.soundNow.melody} · typing ${s.soundNow.typing} · ${s.soundNow.mood}` : null, button("shuffleNow", "Shuffle", () => act("shuffleNow")))),
    section("Mixer", ...MIXER.map(([k, l, sub]) => mixRow(k, l, sub, s.mix[k] ?? 1)),
      row("Reset the mixer", "live sound only: songs and FL exports keep their own balance", button("mixReset", "Reset", () => act("resetMix")))),
    section("Sessions",
      choose("lead", "Who leads", { follow: "the session you last prompted", busiest: "the most active over the last minute", pinned: "this one, until you change it" }[ss.mode] + (ss.list.length ? "" : " · no sessions to pin yet"), leadOpts, pinIx >= 0 ? `pin${pinIx}` : ss.mode === "pinned" ? "follow" : ss.mode,
        (v) => (v.startsWith("pin") ? act("setLeadMode", "pinned", ss.list[+v.slice(3)].id) : act("setLeadMode", v)))),
    section("Songs and vocals",
      toggle("autoSong", "Make your set after each session", null, s.autoSong, (v) => act("setExtra", "autoSong", v)),
      toggle("lyrics", "Lyrics in session songs", "from your prompts and Claude's replies; check them before sharing", s.lyrics, (v) => act("setExtra", "lyrics", v)),
      toggle("lyricsClaude", "Claude writes the words", "for session-song lyrics and call and response: sends words from your messages and Claude's replies to Claude (claude -p); off: made on this computer", s.lyricsClaude, (v) => act("setExtra", "lyricsClaude", v), s.lyrics || s.callResponse),
      toggle("vocals", "Sing the lyrics", "your computer's voice, in the song and its FL export", s.vocals, (v) => act("setExtra", "vocals", v), s.lyrics),
      toggle("liveVocals", "Live vocal chops", "faint words from your prompt, spoken as you work", s.liveVocals, (v) => act("setExtra", "liveVocals", v)),
      toggle("callResponse", "Call and response", "a line for your prompt, an answer from Claude's reply", s.callResponse, (v) => act("setExtra", "callResponse", v), s.liveVocals),
      choose("voice", "Voice", "for singing, vocal chops and spoken alerts", [["", "System default"], ...voices.map((v) => [v, v.replace(/^Microsoft /, "")])], s.voice, (v) => act("setVoice", v), s.vocals || s.liveVocals || s.sayNeeds),
      row("FL Studio template", s.flTemplate ? "set: exports include a .flp" : "an FL project with a Vibeflo export's stems in the Playlist",
        [button("flSet", s.flTemplate ? "Change…" : "Set…", () => act("setFlTemplate")), s.flTemplate ? button("flClear", "Clear", () => act("clearFlTemplate")) : null].filter(Boolean)),
      row("Your songs", null, [button("gallery", "Song gallery", () => act("openGallery")), button("folder", "Open folder", () => act("openSongs"))])),
    section("Extras",
      toggle("coach", "Level suggestions", "harder or softer when you're flying, coasting or frustrated", s.coach, (v) => act("setExtra", "coach", v)),
      toggle("autoLevel", "Auto-adjust level", "take those suggestions on its own", s.autoLevel, (v) => act("setAutoLevel", v), s.coach),
      toggle("mascot", "DJ in the widget", "off: the level meter only", s.mascot, (v) => act("setExtra", "mascot", v)),
      choose("avatar", "Avatar", "who DJs in the widget", [["auto", "Each pack's own"], ["bop", "Bop"], ["volt", "Volt (robot)"], ["fern", "Fern (sprout)"], ["nova", "Nova (star hat)"], ["scat", "Scat (cat)"], ["rue", "Rue (fox)"]], s.avatar ?? "auto", (v) => act("setAvatar", v), s.mascot),
      toggle("modelIntensity", "Match the model and effort", "bigger models and higher effort play harder", s.modelIntensity, (v) => act("setExtra", "modelIntensity", v))),
    section("Hotkeys",
      toggle("hotkeys", "Hotkeys", "work from any app", s.hotkeys, (v) => act("setHotkeys", v)),
      s.hotkeyList.map((h) => row(h.label, h.taken ? "taken by another app" : null, el("kbd", { textContent: h.keys }), s.hotkeys))),
    section("Outputs",
      choose("midiOut", "MIDI output", "Ch 1 Claude · Ch 2 typing · Ch 3–6 band · Ch 7 melody", [["", "Off"], ...ports.map((p) => [p, o.midiPorts.includes(p) ? p : `${p} (not connected)`])], o.midiOut ?? "", (v) => act("setMidiOut", v || null)),
      toggle("midiBuiltin", "Play built-in sounds with MIDI", null, o.midiBuiltin, (v) => act("setMidiBuiltin", v), !!o.midiOut),
      choose("audioOut", "Audio output", null, [["", "System default"], ...devices.map((d) => [d.id, d.name])], o.audioOut ?? "", (v) => act("setAudioOut", v))),
    section("Updates",
      MAC ? row("Update Vibeflo", `Vibeflo ${s.version} · no automatic updates on macOS yet: new versions are on GitHub`, null)
      : toggle("appUpdates", "Update Vibeflo", s.updateReady ? `Vibeflo ${s.updateReady} is downloaded: it installs when you quit (or Restart to update in the tray)`
        : s.appUpdates ? `Vibeflo ${s.version} · checks GitHub for a new version every 6 hours, downloads it in the background and installs it when you quit`
        : `Vibeflo ${s.version} · no update checks: new versions are on GitHub`, s.appUpdates, (v) => act("setAppUpdates", v))),
    // the CC BY sets must be credited wherever credits show (see CREDITS.md)
    section("Credits",
      row("Rhodes: jRhodes3d", "Samples are from jRhodes3d by Jeff Learman, CC BY 4.0 · github.com/sfzinstruments/jlearman.jRhodes3d", null),
      row("Grand piano: Salamander Grand Piano V3", "by Alexander Holm, CC BY 3.0", null),
      row("Software", "Electron, Tone.js, uiohook-napi and electron-updater (MIT) · lamejs for MP3 (LGPL-3.0, used unmodified) · see CREDITS.md", null),
      row("Other recordings","Versilian VCSL and VSCO-2, Virtuosity Drums, Karoryfer Swirly Drums, Sneakybass and Growlybass, lofi drum kits by Sami_Kullström and johnnypanic (Freesound): all public domain (CC0)", null)),
  );
}

function show(s) {
  const key = JSON.stringify(s);
  if (key === last) return;
  if (dragging) { pending = s; return; }
  last = key;
  const focus = document.activeElement?.id, y = scrollY;
  render(s);
  if (focus) $(focus)?.focus({ preventScroll: true });
  scrollTo(0, y);
}
// after the slider's own change event, which comes after pointerup
addEventListener("pointerup", () => setTimeout(() => { if (dragging) { dragging = false; if (pending) { const p = pending; pending = null; show(p); } } }));

vt.onSettings(show);
vt.settingsReady();
