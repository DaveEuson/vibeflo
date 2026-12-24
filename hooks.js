// Vibeflo's hooks in the user-level settings of the coding tools it listens to: check, add, take out. Used by the app
// (Settings) and by scripts/install-hooks.js.
//   Claude Code: http hooks in settings.json. Claude Code POSTs each event's JSON to the app; if the app isn't running the
//   connection fails as a non-blocking error, so Claude is never held up.
//   Codex: command hooks in hooks.json (Codex has no http handler): curl posts the event to the app's /hook/codex route.
//   Cursor and Antigravity: the same with curl, each in its own hooks.json layout.
const fs = require("fs");
const os = require("os");
const path = require("path");

const URL = "http://127.0.0.1:4777/hook";
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// Writes a hooks file. The first backup is the one from before Vibeflo.
function save(f, settings) {
  try { f = fs.realpathSync(f); } catch {}   // the file may be a symlink (dotfiles repo): write through it, don't replace it with a plain file
  if (fs.existsSync(f) && !fs.existsSync(f + ".vibeflo.bak")) fs.copyFileSync(f, f + ".vibeflo.bak");
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f + ".tmp", JSON.stringify(settings, null, 2) + "\n");
  fs.renameSync(f + ".tmp", f);
}

// One tool's hooks file, in the layout Claude Code and Codex share. events: [event, matcher]; since: those a later version added (see upgrade); ours(h): is this handler Vibeflo's; entry(): the handler to add.
function make({ file, events, since = [], ours, entry }) {
  // null = no file. Throws on invalid JSON, and on a layout we'd trip over (hooks not an object, an event not a list of groups).
  function read() {
    if (!fs.existsSync(file())) return null;
    const s = JSON.parse(fs.readFileSync(file(), "utf8"));
    const odd = !isObj(s) || (s.hooks !== undefined && !isObj(s.hooks))
      || events.some(([ev]) => { const g = s.hooks?.[ev]; return g !== undefined && !(Array.isArray(g) && g.every(isObj)); });
    if (odd) throw new Error("unexpected layout");
    return s;
  }

  // Is our hook there for this event?
  const has = (s, [ev, matcher]) => (s?.hooks?.[ev] ?? []).some((g) => (g.matcher ?? undefined) === matcher && Array.isArray(g.hooks) && g.hooks.some(ours));

  // "on" (every event), "partial" (some: an older install or a hand edit), "off", or "error" (file unreadable or an odd layout)
  function status() {
    let s;
    try { s = read(); } catch { return "error"; }
    const n = events.filter((e) => has(s, e)).length;
    return n === events.length ? "on" : n ? "partial" : "off";
  }

  // Adds (on) or takes out (off) our hooks; yours stay, even in a group that also held ours. Never overwrites a file it
  // can't parse.
  function set(on) {
    let settings = read();
    if (!settings) { if (!on) return; settings = {}; }
    const hooks = (settings.hooks ??= {});
    for (const [ev, matcher] of events) {
      const groups = (hooks[ev] ?? []).map((g) => (Array.isArray(g.hooks) ? { ...g, hooks: g.hooks.filter((h) => !ours(h)) } : g)).filter((g) => !Array.isArray(g.hooks) || g.hooks.length);
      if (on) groups.push({ ...(matcher && { matcher }), hooks: [entry()] });
      if (groups.length) hooks[ev] = groups; else delete hooks[ev];
    }
    if (!Object.keys(hooks).length) delete settings.hooks;
    save(file(), settings);
  }

  // An older Vibeflo's full set, from before `since` was added: bring it up to date. Anything less was trimmed by hand:
  // left alone. Returns whether it changed the file; if it can't, the status stays "partial" and the app says so.
  function upgrade() {
    try {
      const s = read();
      if (!since.length || !events.every((e) => has(s, e) !== since.includes(e[0]))) return false;
      set(true);
      return true;
    } catch { return false; }
  }

  return { status, set, upgrade, file };
}

// Claude Code. PostToolUse is shell-only (Bash, and PowerShell on Windows): it ends the grace window for fast commands and spots
// passing tests / commits; other tools' results (file contents etc.) never need to leave Claude Code.
const claude = make({
  file: () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), "settings.json"),
  events: [["UserPromptSubmit"], ["PreToolUse"], ["PostToolUse", "Bash|PowerShell"], ["PostToolUseFailure"], ["Notification"], ["Stop"], ["PermissionRequest"], ["StopFailure"]],
  since: ["PermissionRequest", "StopFailure"],   // added in 0.1.8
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

// Tools with a layout of their own. want: our entries; have(s): how many of them are in the file; put(s) / drop(s): add
// them, take them out; odd(s): a layout we'd trip over.
function custom({ file, want, have, put, drop, odd }) {
  function read() {
    if (!fs.existsSync(file())) return null;
    const s = JSON.parse(fs.readFileSync(file(), "utf8"));
    if (!isObj(s) || odd(s)) throw new Error("unexpected layout");
    return s;
  }
  function status() {
    let s;
    try { s = read(); } catch { return "error"; }
    const n = s ? have(s) : 0;
    return n === want ? "on" : n ? "partial" : "off";
  }
  function set(on) {
    const s = read() ?? (on ? {} : null);
    if (!s) return;
    drop(s);
    if (on) put(s);
    save(file(), s);
  }
  return { status, set, file };
}
const home = () => process.env.VIBEFLO_HOME ?? os.homedir();   // VIBEFLO_HOME: another home folder, for testing

// Cursor: { version, hooks: { event: [{ command, matcher }] } }. Only events that can't allow or block a command: Cursor's
// "before" hooks for tools block on an answer they don't like, and answering "allow" could skip your own approval. The
// price is that a command is heard when it ends. `; exit 0`: exit code 2 would block a prompt, and it works in
// PowerShell (which runs hooks on Windows) and sh alike.
const CURSOR_URL = `${URL}/cursor`;
const CURSOR_CMD = `${process.platform === "win32" ? "curl.exe" : "curl"} -s -m 2 -X POST --data-binary '@-' ${CURSOR_URL}; exit 0`;
const CURSOR_TOOLS = "Shell|Write|Edit|StrReplace|MultiEdit|Delete";
const CURSOR_EVENTS = [["beforeSubmitPrompt"], ["postToolUse", CURSOR_TOOLS], ["postToolUseFailure", CURSOR_TOOLS], ["stop"]];
const cursorOurs = (h) => typeof h?.command === "string" && h.command.includes(CURSOR_URL);
const cursor = custom({
  file: () => path.join(home(), ".cursor", "hooks.json"),
  want: CURSOR_EVENTS.length,
  odd: (s) => s.hooks !== undefined && (!isObj(s.hooks) || CURSOR_EVENTS.some(([ev]) => s.hooks[ev] !== undefined && !Array.isArray(s.hooks[ev]))),
  have: (s) => CURSOR_EVENTS.filter(([ev, matcher]) => s.hooks?.[ev]?.some((h) => cursorOurs(h) && h.matcher === matcher)).length,
  put: (s) => { s.version ??= 1; s.hooks ??= {}; for (const [ev, matcher] of CURSOR_EVENTS) (s.hooks[ev] ??= []).push({ command: CURSOR_CMD, timeout: 5, ...(matcher && { matcher }) }); },
  drop: (s) => { for (const [ev] of CURSOR_EVENTS) if (s.hooks?.[ev]) { s.hooks[ev] = s.hooks[ev].filter((h) => !cursorOurs(h)); if (!s.hooks[ev].length) delete s.hooks[ev]; } },
});

// Antigravity (app, CLI and IDE read the same file): { name: { event: ... } }, so ours is one entry of its own. Its hooks
// answer in JSON: the app sends {}, and so does `echo {}` when Vibeflo isn't running ("no opinion": your approvals stay
// as they are). No quotes in the command: cmd.exe runs it on Windows.
const ANTI_CMD = `${process.platform === "win32" ? "curl.exe" : "curl"} -s -m 2 -X POST --data-binary @- ${URL}/antigravity || echo {}`;
const antiHook = { type: "command", command: ANTI_CMD, timeout: 5 };
const ANTI = {
  PreInvocation: [antiHook], Stop: [antiHook],
  PreToolUse: [{ matcher: "run_command|write_file|edit_file|read_file|ask_question", hooks: [antiHook] }],
  PostToolUse: [{ matcher: "run_command|ask_question", hooks: [antiHook] }],
};
const antigravity = custom({
  file: () => path.join(home(), ".gemini", "config", "hooks.json"),
  want: Object.keys(ANTI).length + 1,
  odd: () => false,   // we only touch our own entry
  have: (s) => (isObj(s.vibeflo) ? Object.keys(ANTI).filter((ev) => JSON.stringify(s.vibeflo[ev]) === JSON.stringify(ANTI[ev])).length + (s.vibeflo.enabled !== false) : 0),
  put: (s) => { s.vibeflo = ANTI; },
  drop: (s) => { delete s.vibeflo; },
});

module.exports = { ...claude, codex, cursor, antigravity };
