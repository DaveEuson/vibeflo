// "Claude needs you" and "Claude is done": when the music hears about them, and which hooks bring the news.
// npm test. Uses a scratch settings folder, never your own ~/.claude.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs"), os = require("os"), path = require("path");

// A fresh mood with its own clock: send(event, seconds since the start), then at(seconds) for the state by then.
function session() {
  delete require.cache[require.resolve("../mood")];
  const mood = require("../mood"), t0 = Date.now();
  let clock = 0;
  const run = (s) => { while (clock < s) mood.tick(t0 + ++clock * 1000); };
  return {
    send(p, s) { run(s); const e = { session_id: "a", ...p }; mood.onHook(e, true, t0 + s * 1000); return mood.hitFor(e); },
    at(s) { run(s); return mood.snapshot(); },
  };
}
const EDIT = { hook_event_name: "PreToolUse", tool_name: "Edit" };
const ASK = { hook_event_name: "PermissionRequest", tool_name: "Edit" };
const note = (type) => ({ hook_event_name: "Notification", notification_type: type });
const stop = (...types) => ({ hook_event_name: "Stop", background_tasks: types.map((type, i) => ({ id: String(i), type, status: "running" })) });

test("a permission request dips the music and plays its cue straight away", () => {
  const s = session();
  s.send(EDIT, 0);
  assert.equal(s.send(ASK, 1), "permission");
  assert.equal(s.at(1).duck, true);
});

test("a request answered before Claude Code's reminder lets the music back up", () => {   // answering sends no event of its own
  const s = session();
  s.send(ASK, 0);
  assert.equal(s.at(7).duck, true);
  assert.equal(s.at(9).duck, false);
});

test("a request still open at the reminder stays dipped, without a second cue", () => {
  const s = session();
  s.send(ASK, 0);
  assert.equal(s.send(note("permission_prompt"), 6), null);
  assert.equal(s.at(60).duck, true);
  s.send(EDIT, 61);
  assert.equal(s.at(61).duck, false);
});

test("a reminder with no request before it still dips and plays the cue", () => {   // Codex, and network prompts
  const s = session();
  assert.equal(s.send(note("permission_prompt"), 0), "permission");
  assert.equal(s.at(60).duck, true);
});

for (const [opened, closed] of [["elicitation_dialog", "elicitation_response"], ["elicitation_url_dialog", "elicitation_complete"]]) {
  test(`${opened} dips until ${closed}`, () => {
    const s = session();
    assert.equal(s.send(note(opened), 0), "permission");
    assert.equal(s.at(60).duck, true);
    s.send(note(closed), 61);
    assert.equal(s.at(61).duck, false);
  });
}

test("a stop with a sub-agent or workflow still running is not the end", () => {
  for (const type of ["subagent", "workflow"]) {
    const s = session();
    s.send(EDIT, 0);
    assert.equal(s.send(stop(type), 1), null, type);
    assert.notEqual(s.at(60).vibe, "resolve", type);
    assert.equal(s.at(120).active, true, type);
    assert.equal(s.send(stop(), 121), "stop", type);
    assert.equal(s.at(160).vibe, "resolve", type);
  }
});

test("a stop with only a background shell running is the end", () => {   // could be a dev server, which never finishes
  const s = session();
  s.send(EDIT, 0);
  assert.equal(s.send(stop("shell", "monitor"), 1), "stop");
  assert.equal(s.at(60).vibe, "resolve");
});

test("a turn that dies on an API error plays the failure hit and lands", () => {
  const s = session();
  s.send(EDIT, 0);
  assert.equal(s.send({ hook_event_name: "StopFailure", error: "rate_limit" }, 1), "fail");
  assert.equal(s.at(60).vibe, "resolve");
  assert.equal(s.at(120).active, false);
});

// --- the hooks in Claude Code's settings ---
const OLD = ["UserPromptSubmit", "PreToolUse", "PostToolUse", "PostToolUseFailure", "Notification", "Stop"];   // what 0.1.7 and before added
function scratch(settings) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vibeflo-test-"));
  process.env.CLAUDE_CONFIG_DIR = dir;
  const file = path.join(dir, "settings.json");
  if (settings) fs.writeFileSync(file, JSON.stringify(settings));
  return { file, read: () => JSON.parse(fs.readFileSync(file, "utf8")), done: () => { delete process.env.CLAUDE_CONFIG_DIR; fs.rmSync(dir, { recursive: true, force: true }); } };
}
const ours = { type: "http", url: "http://127.0.0.1:4777/hook", timeout: 2 };
const connected = (events) => ({ hooks: Object.fromEntries(events.map((ev) => [ev, [{ ...(ev === "PostToolUse" && { matcher: "Bash|PowerShell" }), hooks: [ours] }]])) });
const hooks = require("../hooks");

test("connecting asks for permission requests and API errors too", (t) => {
  const s = scratch(); t.after(s.done);
  hooks.set(true);
  for (const ev of [...OLD, "PermissionRequest", "StopFailure"]) assert.ok(s.read().hooks[ev], ev);
  assert.equal(hooks.status(), "on");
});

test("an older Vibeflo's full set is brought up to date, your own hooks kept", (t) => {
  const mine = { hooks: [{ type: "command", command: "echo hi" }] };
  const before = connected(OLD); before.hooks.Stop.push(mine); before.model = "opus";
  const s = scratch(before); t.after(s.done);
  assert.equal(hooks.upgrade(), true);
  assert.equal(hooks.status(), "on");
  assert.equal(s.read().model, "opus");
  assert.deepEqual(s.read().hooks.Stop.filter((g) => g.hooks[0].type === "command"), [mine]);
  assert.equal(hooks.upgrade(), false);
});

test("a set you trimmed by hand, or switched off, is left alone", (t) => {
  for (const events of [OLD.slice(1), []]) {
    const s = scratch(connected(events)), text = fs.readFileSync(s.file, "utf8"); t.after(s.done);
    assert.equal(hooks.upgrade(), false);
    assert.equal(fs.readFileSync(s.file, "utf8"), text);
  }
});

test("settings that can't be written don't stop Vibeflo from starting", (t) => {
  const s = scratch(connected(OLD)); t.after(s.done);
  fs.mkdirSync(s.file + ".tmp");   // in the way of the write
  assert.equal(hooks.upgrade(), false);
  assert.equal(hooks.status(), "partial");
});
