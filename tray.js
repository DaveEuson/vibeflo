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

// Four equalizer bars: tall while playing, flat when idle or muted.
function icon(on) {
  const mac = process.platform === "darwin";
  const H = on ? [7, 13, 10, 5] : [2, 2, 2, 2];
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
    tray.setToolTip(`Vibeflo: ${s.nowPlaying}`);
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: s.nowPlaying, enabled: false },
      ...(s.warn ? [{ label: `${s.warn}: fix in Settings…`, click: actions.openSettings }] : []),
      { label: `${MODE_LABEL[ss.mode]}: ${ss.lead ?? "no session yet"}${s.intensity ? ` (${s.intensity})` : ""}`, enabled: false },
      ...(ss.band.length ? [{ label: `Band: ${ss.band.join(", ")}${ss.silent ? ` (+${ss.silent} silent)` : ""}`, enabled: false }] : []),
      { label: s.baseline, enabled: false },
      { type: "separator" },
      { label: "Check in now…", click: actions.checkin },
      { label: "Mute", type: "checkbox", checked: s.muted, click: (item) => actions.setMuted(item.checked) },
      { label: "Level", submenu: [
        ...s.packs.flatMap((p, i) => [
          ...(p.level === null && s.packs[i - 1]?.level !== null && i > 0 ? [{ type: "separator" }] : []),   // packs off the dial (jazz) below a line
          { label: p.level === null ? p.name : `${p.level > 0 ? "+" : ""}${p.level}   ${p.name}`, type: "radio", checked: p.name === s.pack, click: () => actions.setPack(p.name) },
        ]),
        { type: "separator" },
        { label: "Push it (harder)", enabled: s.canUp, click: () => actions.levelStep(1) },
        { label: "Bring it down (softer)", enabled: s.canDown, click: () => actions.levelStep(-1) },
      ] },
      { label: "Shuffle now", click: actions.shuffleNow },
      { label: "Record (MP3)", type: "checkbox", checked: s.recording, click: (item) => actions.setRecording(item.checked) },
      { label: "Songs", submenu: [
        { label: "Make your set from this session", sublabel: "the session as a song", click: actions.makeSongNow },
        { label: s.lastSong ? `Export "${s.lastSong}" for FL Studio` : "Export for FL Studio (make a song first)", enabled: !!s.lastSong, click: actions.exportFL },
        { label: "Song gallery…", sublabel: "play, read and tidy your saved songs", click: actions.openGallery },
        { label: "Open songs folder", click: actions.openSongs },
      ] },
      { label: `Volume (${Math.round(s.volume * 100)}%)`, submenu: VOLUMES.map(([label, v]) => ({ label, type: "radio", checked: s.volume === v, click: () => actions.setVolume(v) })) },
      { label: "Settings…", sublabel: "sound, sessions, vocals, hotkeys, outputs", click: actions.openSettings },
      { type: "separator" },
      ...(s.updateReady ? [{ label: `Restart to update (${s.updateReady})`, click: actions.installUpdate }] : []),
      { label: "Quit Vibeflo", click: actions.quit },
    ]));
  }
  return { refresh };
}

module.exports = { createTray };
