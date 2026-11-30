// Vibeflo's http hooks in the user-level Claude Code settings: check, add, take out. Used by the app (Settings →
// Claude Code) and by scripts/install-hooks.js. Hooks are pure config: Claude Code POSTs each event's JSON to the app.
// If the app isn't running the connection fails as a non-blocking error, so Claude is never held up.
const fs = require("fs");
const os = require("os");
const path = require("path");

const URL = "http://127.0.0.1:4777/hook";
// [event, matcher]. PostToolUse is shell-only (Bash, and PowerShell on Windows): it ends the grace window for fast commands and spots
// passing tests / commits; other tools' results (file contents etc.) never need to leave Claude Code.
const EVENTS = [["UserPromptSubmit"], ["PreToolUse"], ["PostToolUse", "Bash|PowerShell"], ["PostToolUseFailure"], ["Notification"], ["Stop"]];
const file = () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), "settings.json");
const ours = (h) => h?.type === "http" && h.url === URL;
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
// null = no file. Throws on invalid JSON, and on a layout we'd trip over (hooks not an object, an event not a list of groups).
function read() {
  if (!fs.existsSync(file())) return null;
  const s = JSON.parse(fs.readFileSync(file(), "utf8"));
  const odd = !isObj(s) || (s.hooks !== undefined && !isObj(s.hooks))
    || EVENTS.some(([ev]) => { const g = s.hooks?.[ev]; return g !== undefined && !(Array.isArray(g) && g.every(isObj)); });
  if (odd) throw new Error("unexpected layout");
  return s;
}

// "on" (every event), "partial" (some: an older install or a hand edit), "off", or "error" (settings.json unreadable or an odd layout)
function status() {
  let s;
  try { s = read(); } catch { return "error"; }
  const n = EVENTS.filter(([ev, matcher]) => (s?.hooks?.[ev] ?? []).some((g) => (g.matcher ?? undefined) === matcher && Array.isArray(g.hooks) && g.hooks.some(ours))).length;
  return n === EVENTS.length ? "on" : n ? "partial" : "off";
}

// Adds (on) or takes out (off) our hooks; yours stay, even in a group that also held ours. Never overwrites a file it
// can't parse. The first backup is the one from before Vibeflo.
function set(on) {
  let f = file();
  let settings = read();
  try { f = fs.realpathSync(f); } catch {}   // settings.json may be a symlink (dotfiles repo): write through it, don't replace it with a plain file
  if (!settings) { if (!on) return; settings = {}; }
  else if (!fs.existsSync(f + ".vibeflo.bak")) fs.copyFileSync(f, f + ".vibeflo.bak");
  const hooks = (settings.hooks ??= {});
  for (const [ev, matcher] of EVENTS) {
    const groups = (hooks[ev] ?? []).map((g) => (Array.isArray(g.hooks) ? { ...g, hooks: g.hooks.filter((h) => !ours(h)) } : g)).filter((g) => !Array.isArray(g.hooks) || g.hooks.length);
    if (on) groups.push({ ...(matcher && { matcher }), hooks: [{ type: "http", url: URL, timeout: 2 }] });
    if (groups.length) hooks[ev] = groups; else delete hooks[ev];
  }
  if (!Object.keys(hooks).length) delete settings.hooks;
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f + ".tmp", JSON.stringify(settings, null, 2) + "\n");
  fs.renameSync(f + ".tmp", f);
}

module.exports = { status, set, file };
