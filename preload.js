const { contextBridge, ipcRenderer } = require("electron");

// Listeners return nothing: handing ipcRenderer back across the bridge can't be cloned.
const on = (channel) => (cb) => { ipcRenderer.on(channel, (_e, v) => cb(v)); };

contextBridge.exposeInMainWorld("vt", {
  loadPack: (name) => ipcRenderer.invoke("pack:load", name),
  loadSamples: () => ipcRenderer.invoke("samples:load"),
  onPack: on("pack"),
  packActive: (name) => ipcRenderer.send("pack:active", name),
  packFailed: (name) => ipcRenderer.invoke("pack:failed", name),
  // recording + session songs
  onRecord: on("record"),
  recordData: (bytes) => ipcRenderer.send("record:data", bytes),
  recordEnd: () => ipcRenderer.send("record:end"),
  onRenderSong: on("render-song"),
  saveSong: (song) => ipcRenderer.invoke("song:save", song),
  songWords: (sections) => ipcRenderer.invoke("song:words", sections),
  songFailed: (msg) => ipcRenderer.send("song:failed", msg),
  onExportFL: on("export-fl"),
  flStem: (stem) => ipcRenderer.invoke("fl:stem", stem),
  flFinish: (r) => ipcRenderer.invoke("fl:finish", r),
  flFailed: (msg) => ipcRenderer.send("fl:failed", msg),
  onMood: on("mood"),
  onOutput: on("output"),
  onHit: on("hit"),
  onChop: on("chop"),
  // sound options (tray → Sound) and shuffle
  onSound: on("sound"),
  onMix: on("mix"),
  onCues: on("cues"),
  onSay: on("say"),
  onShuffle: on("shuffle"),
  soundNow: (picks) => ipcRenderer.send("sound:now", picks),
  trackChanged: () => ipcRenderer.send("dj:track"),
  trackEnding: () => ipcRenderer.send("dj:ending"),
  shuffleNow: () => ipcRenderer.send("widget:shuffle"),
  setVolume: (v, done) => ipcRenderer.send("widget:volume", v, !!done),
  ready: () => ipcRenderer.send("engine:ready"),
  // outputs (Settings menu): lists go up to main, choices come back down
  midiPorts: (names) => ipcRenderer.send("midi:ports", names),
  onMidiConfig: on("midi-config"),
  audioDevices: (list) => ipcRenderer.send("audio:devices", list),
  onAudioOut: on("audio-out"),
  // widget
  onState: on("state"),
  onCelebrate: on("celebrate"),
  togglePlay: () => ipcRenderer.send("widget:toggle"),
  levelStep: (dir) => ipcRenderer.send("widget:level", dir),
  toggleLyrics: () => ipcRenderer.send("widget:lyrics"),
  chip: (answer) => ipcRenderer.send("chip", answer),
  hideWidget: () => ipcRenderer.send("widget:hide"),
  openSettings: () => ipcRenderer.send("widget:settings"),
  packMenu: (px) => ipcRenderer.invoke("widget:menu", px),
  pickPack: (name) => ipcRenderer.send("widget:pack", name),
  toggleRecord: () => ipcRenderer.send("widget:record"),
  packCatalog: () => ipcRenderer.invoke("widget:catalog"),
  downloadPack: (name) => ipcRenderer.send("widget:download", name),
  updatePacks: () => ipcRenderer.send("widget:update"),
  widgetReady: () => ipcRenderer.send("widget:ready"),
  // song gallery: ids index the list main sent; never paths
  galleryList: () => ipcRenderer.invoke("gallery:list"),
  galleryPlaying: (on) => ipcRenderer.send("gallery:playing", !!on),
  galleryReveal: (id) => ipcRenderer.send("gallery:reveal", id),
  // the session card: its numbers down, the finished picture up ("save" next to the song, or "copy")
  galleryCard: (id) => ipcRenderer.invoke("gallery:card", id),
  galleryCardOut: (id, how, png) => ipcRenderer.invoke("gallery:card-out", id, how, png),
  galleryDelete: (id) => ipcRenderer.invoke("gallery:delete", id),
  // settings window: the tray's view comes down, action names (checked in main) go up
  onSettings: on("settings:state"),
  settingsReady: () => ipcRenderer.send("settings:ready"),
  settingsDo: (name, ...args) => ipcRenderer.send("settings:do", name, ...args),
  // check-in popup: answers object, or null for skip
  checkinDone: (a) => ipcRenderer.send("checkin:done", a),
});
