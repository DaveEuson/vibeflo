// Vibeflo's own updates (Settings → Updates). The installed app checks GitHub Releases 10 s after launch and every
// 6 hours, downloads a newer version in the background (only the changed blocks, when it can) and installs it when you
// quit. It never restarts by itself: "Restart to update" in the tray does that when you choose.
// VIBEFLO_UPDATE_URL: another feed (a folder holding latest.yml), for testing. It also stops the install on quit, so a
// test copy never installs over this PC's Vibeflo.
const { app } = require("electron");

const FIRST_MS = 10 * 1000, EVERY_MS = 6 * 60 * 60 * 1000;
const TEST_URL = process.env.VIBEFLO_UPDATE_URL;
let au = null, first = null, timer = null, ready = null, onChange = () => {};

function updater() {
  if (au) return au;
  au = require("electron-updater").autoUpdater;
  au.autoDownload = true;
  au.autoInstallOnAppQuit = !TEST_URL;
  au.logger = { info: () => {}, debug: () => {}, warn: (m) => console.warn(`updates: ${m}`), error: () => {} };   // errors: once, below
  if (TEST_URL) au.setFeedURL({ provider: "generic", url: TEST_URL });
  au.on("update-available", (i) => console.log(`updates: ${i.version} found, downloading`));
  au.on("update-downloaded", (i) => { ready = i.version; console.log(`updates: ${i.version} downloaded; installs when you quit`); onChange(ready); });
  au.on("error", (e) => console.warn(`updates: ${String(e?.message ?? e).split("\n")[0]}`));   // offline, no release yet: try again next time
  return au;
}
const check = () => { try { updater().checkForUpdates().catch(() => {}); } catch (e) { console.warn(`updates: ${e.message}`); } };   // a failed check is reported by the "error" event

// on: start checking (or keep checking); off: stop, and don't install one already downloaded
function set(on, changed = onChange) {
  onChange = changed;
  clearTimeout(first); clearInterval(timer); first = timer = null;
  if (process.platform === "darwin") return;   // macOS only installs updates to a signed app, and ours isn't: new versions are downloaded by hand
  if (!on) ready = null;   // off: Settings and the tray stop offering a download that won't install
  if (!app.isPackaged && !TEST_URL) return;   // npm start: nothing to update
  if (au) au.autoInstallOnAppQuit = on && !TEST_URL;
  if (!on) return;
  first = setTimeout(check, FIRST_MS);
  timer = setInterval(check, EVERY_MS);
}

// A second launch makes this copy quit so the new one takes over: installing then would kill the new one (and nothing
// restarts it), so that quit skips the install. The update installs on the next real quit.
const skipInstall = () => { if (au) au.autoInstallOnAppQuit = false; };

// "Restart to update": quit now, install silently, start the new version
const install = () => { if (ready && !TEST_URL) updater().quitAndInstall(true, true); };

module.exports = { set, install, skipInstall, ready: () => ready };
