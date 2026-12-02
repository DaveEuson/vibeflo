// Vibeflo's hooks in the user-level settings of the coding tools it listens to: check, add, take out. Used by the app
// (Settings) and by scripts/install-hooks.js.
//   Claude Code: http hooks in settings.json. Claude Code POSTs each event's JSON to the app; if the app isn't running the
//   connection fails as a non-blocking error, so Claude is never held up.
//   Codex: command hooks in hooks.json (Codex has no http handler): curl posts the event to the app's /hook/codex route.
const fs = require("fs");
const os = require("os");
const path = require("path");

const URL = "http://127.0.0.1:4777/hook";
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// One tool's hooks file. events: [event, matcher]; ours(h): is this handler Vibeflo's; entry(): the handler to add.
function make({ file, events, ours, entry }) {
  // null = no file. Throws on invalid JSON, and on a layout we'd trip over (hooks not an object, an event not a list of groups).
  function read() {
    if (!fs.existsSync(file())) return null;
    const s = JSON.parse(fs.readFileSync(file(), "utf8"));
    const odd = !isObj(s) || (s.hooks !== undefined && !isObj(s.hooks))
      || events.some(([ev]) => { const g = s.hooks?.[ev]; return g !== undefined && !(Array.isArray(g) && g.every(isObj)); });
    if (odd) throw new Error("unexpected layout");
    return s;
  }

  // "on" (every event), "partial" (some: an older install or a hand edit), "off", or "error" (file unreadable or an odd layout)
  function status() {
    let s;
    try { s = read(); } catch { return "error"; }
    const n = events.filter(([ev, matcher]) => (s?.hooks?.[ev] ?? []).some((g) => (g.matcher ?? undefined) === matcher && Array.isArray(g.hooks) && g.hooks.some(ours))).length;
    return n === events.length ? "on" : n ? "partial" : "off";
  }

  // Adds (on) or takes out (off) our hooks; yours stay, even in a group that also held ours. Never overwrites a file it
  // can't parse. The first backup is the one from before Vibeflo.
  function set(on) {
    let f = file();
    let settings = read();
    try { f = fs.realpathSync(f); } catch {}   // the file may be a symlink (dotfiles repo): write through it, don't replace it with a plain file
    if (!settings) { if (!on) return; settings = {}; }
    else if (!fs.existsSync(f + ".vibeflo.bak")) fs.copyFileSync(f, f + ".vibeflo.bak");
    const hooks = (settings.hooks ??= {});
    for (const [ev, matcher] of events) {
      const groups = (hooks[ev] ?? []).map((g) => (Array.isArray(g.hooks) ? { ...g, hooks: g.hooks.filter((h) => !ours(h)) } : g)).filter((g) => !Array.isArray(g.hooks) || g.hooks.length);
      if (on) groups.push({ ...(matcher && { matcher }), hooks: [entry()] });
      if (groups.length) hooks[ev] = groups; else delete hooks[ev];
    }
    if (!Object.keys(hooks).length) delete settings.hooks;
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f + ".tmp", JSON.stringify(settings, null, 2) + "\n");
    fs.renameSync(f + ".tmp", f);
  }

  return { status, set, file };
}

// Claude Code. PostToolUse is shell-only (Bash, and PowerShell on Windows): it ends the grace window for fast commands and spots
// passing tests / commits; other tools' results (file contents etc.) never need to leave Claude Code.
const claude = make({
  file: () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), "settings.json"),
  events: [["UserPromptSubmit"], ["PreToolUse"], ["PostToolUse", "Bash|PowerShell"], ["PostToolUseFailure"], ["Notification"], ["Stop"]],
  ours: (h) => h?.type === "http" && h.url === URL,
  entry: () => ({ type: "http", url: URL, timeout: 2 }),
});

// Codex. Shell and file edits only (Codex has no separate failure event: the route reads it from the shell result).
// `|| exit 0`: with Vibeflo not running, curl's failure must not show up as a failing hook. async: never holds Codex up.
// Windows: which shell Codex runs hooks in isn't documented, so the command uses nothing shell-specific: `curl.exe`, as
// in Windows PowerShell `curl` means Invoke-WebRequest, and no `||`, which Windows PowerShell can't parse. The cost:
// with Vibeflo not running, the (async) hook exits non-zero there.
const CODEX_URL = `${URL}/codex`;
const CURL = `-s -m 2 -X POST -H "Content-Type: application/json" --data-binary "@-" ${CODEX_URL}`;
const CODEX_CMD = process.platform === "win32" ? `curl.exe ${CURL}` : `curl ${CURL} || exit 0`;
const TOOLS = "Bash|exec_command|apply_patch|Edit|Write";
const codex = make({
  file: () => path.join(process.env.CODEX_HOME || path.join(os.homedir(), ".codex"), "hooks.json"),
  events: [["UserPromptSubmit"], ["PreToolUse", TOOLS], ["PostToolUse", TOOLS], ["PermissionRequest"], ["Stop"], ["Interrupt"]],
  ours: (h) => h?.type === "command" && typeof h.command === "string" && h.command.includes(CODEX_URL),
  entry: () => ({ type: "command", command: CODEX_CMD, async: true, timeout: 5 }),
});

module.exports = { ...claude, codex };
