// Menu bar / system tray: icon + native menu. Holds no state; main passes a view model and actions.
const { Tray, Menu, nativeImage } = require("electron");
const zlib = require("zlib");

const VOLUMES = [["Low", 0.3], ["Medium", 0.55], ["High", 0.8], ["Max", 1]];
const MODE_LABEL = { follow: "Following", busiest: "Busiest", pinned: "Pinned" };

// Tiny RGBA PNG encoder, so the icon is drawn in code and needs no asset files.
function png(size, px) {
  const row = size * 4 + 1, raw = Buffer.alloc(row * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) raw.set(px(x, y), y * row + 1 + x * 4);
  const chunk = (type, data) => {
    const td = Buffer.concat([Buffer.from(type), data]), len = Buffer.alloc(4), crc = Buffer.alloc(4);
    len.writeUInt32BE(data.length); crc.writeUInt32BE(zlib.crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;   // 8-bit RGBA
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

// Four equalizer bars: tall while playing, short when idle or muted (still tall enough to spot in a crowded menu bar).
function icon(on) {
  const mac = process.platform === "darwin";
  const H = on ? [7, 13, 10, 5] : [4, 6, 5, 3];
  const col = mac ? [0, 0, 0, 255] : on ? [245, 166, 35, 255] : [160, 160, 160, 255];
  const buf = png(32, (x, y) => {
    const gx = x >> 1, gy = y >> 1, bar = gx >> 2;
    return gx % 4 !== 3 && gy < 15 && gy >= 15 - H[bar] ? col : [0, 0, 0, 0];
  });
  const img = nativeImage.createFromBuffer(buf, { scaleFactor: 2 });
  if (mac) img.setTemplateImage(true);   // macOS tints it to match the menu bar
  return img;
}

function createTray(actions) {
  const tray = new Tray(icon(false));
  let lastKey = "";
  if (process.platform !== "darwin") tray.on("click", () => tray.popUpContextMenu());   // Windows: left click opens it too

  // s: { nowPlaying, baseline, sessions: { mode, pinned, lead, band, silent, list }, playing, muted, pack, packs, volume, widget }
  function refresh(s) {
    const key = JSON.stringify(s);
    if (key === lastKey) return;
    lastKey = key;
    const ss = s.sessions;
    tray.setImage(icon(s.playing && !s.muted));
    tray.setToolTip(`Vibeflo: ${s.waits[0] ?? s.nowPlaying}`.slice(0, 120));   // Windows cuts tooltips at 127
    const c = s.chip, mb = (n) => `${Math.round(n / 1e6)} MB`;
    const menu = Menu.buildFromTemplate([
      ...s.waits.map((label) => ({ label, enabled: false })),   // who needs you, longest wait first
      { label: s.nowPlaying, enabled: false },
      // the widget's chip, for when the widget is off: a coach suggestion (click to take it) or a notice (click to play the song)
      ...(c?.kind === "coach" ? [{ label: c.applied ? c.text : `${c.icon} ${c.text}`, click: () => actions.chip("yes") }] : []),
      ...(c?.kind === "notice" ? [{ label: c.icon === "▶" ? `▶ ${c.text}` : c.text, click: () => actions.chip("yes") }] : []),
      ...(s.warn ? [{ label: `${s.warn}: fix in Settings…`, click: actions.openSettings }] : []),
      { label: `${MODE_LABEL[ss.mode]}: ${ss.lead ?? "no session yet"}${s.intensity ? ` (${s.intensity})` : ""}`, enabled: false },
      ...(ss.band.length ? [{ label: `Band: ${ss.band.join(", ")}${ss.silent ? ` (+${ss.silent} silent)` : ""}`, enabled: false }] : []),
      { label: s.baseline, enabled: false },
      { type: "separator" },
      // Same as the widget's play button: Stop mutes; Play unmutes and keeps playing with no agent activity, until stopped.
      { label: s.playing && !s.muted ? "Stop" : "Play", click: actions.togglePlay },
      { label: "Cues only (no music)", type: "checkbox", checked: s.cuesOnly, click: (item) => actions.setExtra("cuesOnly", item.checked) },
      { label: "Shuffle now", click: actions.shuffleNow },
      { label: "Push it (harder)", enabled: s.canUp, click: () => actions.levelStep(1) },
      { label: "Bring it down (softer)", enabled: s.canDown, click: () => actions.levelStep(-1) },
      { label: `Genre (${s.pack})`, submenu: s.packs.flatMap((p, i) => [
        ...(p.level === null && s.packs[i - 1]?.level !== null && i > 0 ? [{ type: "separator" }] : []),   // packs off the dial (jazz) below a line
        { label: p.level === null ? p.name : `${p.level > 0 ? "+" : ""}${p.level}   ${p.name}`, type: "radio", checked: p.name === s.pack, click: () => actions.setPack(p.name) },
      ]).concat(
        s.downloading ? [{ type: "separator" }, { label: `Downloading ${s.downloading.name}… ${s.downloading.pct}%`, enabled: false }]
        : s.more === null ? [{ type: "separator" }, { label: "Looking for more packs…", enabled: false }]
        : s.more?.length ? [{ type: "separator" }, { label: "Download more", enabled: false }, ...s.more.map((p) => ({ label: `⬇ ${p.name} (${mb(p.size)})`, click: () => actions.downloadPack(p.name) }))]
        : []).concat([{ type: "separator" }, { label: "Let the DJ change genre", type: "checkbox", checked: s.djMoves, click: (item) => actions.setDjMoves(item.checked) }]) },
      { label: `Volume (${Math.round(s.volume * 100)}%)`, submenu: VOLUMES.map(([label, v]) => ({ label, type: "checkbox", checked: Math.abs(s.volume - v) < 0.005,   // checkboxes: a radio group always ticks one, and 65% is none of these
        click: (item) => { item.checked = true; actions.setVolume(v); } })) },
      { type: "separator" },
      { label: "Floating widget", type: "checkbox", checked: s.widget, click: (item) => actions.setWidget(item.checked) },
      { label: "Record (MP3)", type: "checkbox", checked: s.recording, click: (item) => actions.setRecording(item.checked) },
      { label: "Songs", submenu: [
        { label: "Make your set from this session", sublabel: "the session as a song", click: actions.makeSongNow },
        { label: s.lastSong ? `Export "${s.lastSong}" for FL Studio` : "Export for FL Studio (make a song first)", enabled: !!s.lastSong, click: actions.exportFL },
        { label: "Song gallery…", sublabel: "play, read and tidy your saved songs", click: actions.openGallery },
        { label: "Open songs folder", click: actions.openSongs },
      ] },
      { label: "Check in now…", click: actions.checkin },
      { label: "Settings…", sublabel: "sound, sessions, vocals, hotkeys, outputs", click: actions.openSettings },
      { type: "separator" },
      ...(s.updateReady ? [{ label: `Restart to update (${s.updateReady})`, click: actions.installUpdate }] : []),
      { label: "Quit Vibeflo", click: actions.quit },
    ]);
    menu.on("menu-will-show", actions.trayOpened);
    tray.setContextMenu(menu);
  }
  return { refresh };
}

module.exports = { createTray };
