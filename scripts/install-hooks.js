// Adds (or with --remove, removes) Vibeflo http hooks in the user-level Claude Code settings.
// Hooks are pure config: Claude Code POSTs each event's JSON to the app. If the app isn't running
// the connection fails as a non-blocking error, so Claude is never held up.
const fs = require("fs");
const os = require("os");
const path = require("path");

const URL = "http://127.0.0.1:4777/hook";
// [event, matcher]. PostToolUse is shell-only (Bash, and PowerShell on Windows): it ends the grace window for fast commands and spots
// passing tests / commits; other tools' results (file contents etc.) never need to leave Claude Code.
const EVENTS = [["UserPromptSubmit"], ["PreToolUse"], ["PostToolUse", "Bash|PowerShell"], ["PostToolUseFailure"], ["Notification"], ["Stop"]];
const file = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), "settings.json");
const remove = process.argv.includes("--remove");

let settings = {};
if (fs.existsSync(file)) {
  settings = JSON.parse(fs.readFileSync(file, "utf8"));   // throws on invalid JSON: never overwrite what we can't parse
  if (!fs.existsSync(file + ".vibeflo.bak")) fs.copyFileSync(file, file + ".vibeflo.bak");   // the first backup is the one before Vibeflo
} else if (remove) { console.log(`no ${file}: nothing to remove`); process.exit(0); }
const hooks = (settings.hooks ??= {});
const ours = (h) => h.type === "http" && h.url === URL;

for (const [ev, matcher] of EVENTS) {
  // our hooks out of every group (yours stay, even in a group that also held ours); groups left empty go
  const groups = (hooks[ev] ?? []).map((g) => (Array.isArray(g.hooks) ? { ...g, hooks: g.hooks.filter((h) => !ours(h)) } : g)).filter((g) => !Array.isArray(g.hooks) || g.hooks.length);
  if (!remove) groups.push({ ...(matcher && { matcher }), hooks: [{ type: "http", url: URL, timeout: 2 }] });
  if (groups.length) hooks[ev] = groups; else delete hooks[ev];
}
if (!Object.keys(hooks).length) delete settings.hooks;

fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file + ".tmp", JSON.stringify(settings, null, 2) + "\n");
fs.renameSync(file + ".tmp", file);
console.log(`${remove ? "removed" : "installed"} Vibeflo hooks in ${file} (backup: settings.json.vibeflo.bak)`);
