// Who is waiting, how often you're reminded, each project's own sound, and an Esc in the session file.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs"), os = require("os"), path = require("path");

const fresh = (m) => { delete require.cache[require.resolve(m)]; return require(m); };
const ask = (sid) => ({ session_id: sid, hook_event_name: "PermissionRequest", tool_name: "Edit" });
const reminder = (sid) => ({ session_id: sid, hook_event_name: "Notification", notification_type: "permission_prompt" });

test("waiting sessions are listed longest wait first, timed from when they asked", () => {
  const mood = fresh("../mood"), t = 1e12;
  mood.onHook(ask("a"), true, t);
  mood.onHook(ask("b"), false, t + 2000);
  mood.onHook(reminder("b"), false, t + 8000);
  mood.onHook(reminder("a"), true, t + 8500);   // the reminder doesn't restart the clock
  assert.deepEqual(mood.waits(), [{ sid: "a", since: t }, { sid: "b", since: t + 2000 }]);
  mood.onHook({ session_id: "a", hook_event_name: "PostToolUse", tool_name: "Edit" }, true, t + 9000);
  assert.deepEqual(mood.waits().map((w) => w.sid), ["b"]);
});

test("an open prompt is due a reminder after 30 s, then at growing gaps, four times in all", () => {
  const mood = fresh("../mood"), t = 1e12, due = [];
  mood.onHook(ask("a"), true, t);
  mood.onHook(reminder("a"), true, t + 6000);
  for (let s = 1; s < 600; s++) { mood.tick(t + s * 1000); if (mood.reminders(t + s * 1000).includes("a")) due.push(s); }
  assert.deepEqual(due, [30, 90, 210, 450]);
});

test("switching reminders on during a long wait plays one, not a burst", () => {
  const mood = fresh("../mood"), t = 1e12;
  mood.onHook(reminder("a"), true, t);
  assert.deepEqual(mood.reminders(t + 220000), ["a"]);
  assert.deepEqual(mood.reminders(t + 221000), []);
});

test("Esc ends the turn: the prompt closes, the music lands, no sound of its own", () => {
  const mood = fresh("../mood"), t = 1e12;
  mood.onHook(ask("a"), true, t);
  const esc = { session_id: "a", hook_event_name: "Interrupted" };
  mood.onHook(esc, true, t + 1000);
  assert.equal(mood.hitFor(esc), null);
  assert.equal(mood.snapshot().duck, false);
  for (let s = 2; s < 60; s++) mood.tick(t + s * 1000);
  assert.equal(mood.snapshot().vibe, "resolve");
  for (let s = 60; s < 120; s++) mood.tick(t + s * 1000);
  assert.equal(mood.snapshot().active, false);
});

const line = (text, more = {}) => JSON.stringify({ type: "user", isSidechain: false, timestamp: "2026-12-23T10:00:00.000Z", message: { role: "user", content: [{ type: "text", text }] }, ...more }) + "\n";
function tail(t, lines) {
  const transcript = fresh("../transcript"), dir = fs.mkdtempSync(path.join(os.tmpdir(), "vibeflo-test-")), f = path.join(dir, "s.jsonl");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(f, line("[Request interrupted by user]"));   // history: not news
  transcript.watch(f); transcript.poll();
  fs.appendFileSync(f, lines); transcript.poll();
  return { f, transcript };
}

test("an Esc written to the session file is reported once, with its time", (t) => {
  for (const text of ["[Request interrupted by user]", "[Request interrupted by user for tool use]"]) {
    const { f, transcript } = tail(t, line(text));
    assert.deepEqual(transcript.interrupts(), [{ file: f, at: Date.parse("2026-12-23T10:00:00.000Z") }]);
    assert.deepEqual(transcript.interrupts(), []);
  }
});

test("words about an interruption, or a sub-agent's, are not an Esc", (t) => {
  const { transcript } = tail(t, line("why does it say [Request interrupted by user]?") + line("[Request interrupted by user]", { isSidechain: true })
    + JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "[Request interrupted by user]" }] } }) + "\n");
  assert.deepEqual(transcript.interrupts(), []);
});

test("each project has its own motif, always the same for that folder", () => {
  const { motifOf } = require("../project");
  assert.deepEqual(motifOf("cart"), motifOf("cart"));
  assert.equal(motifOf(null), null);
  const names = ["cart", "api", "web", "vibeflo", "sparko", "docs", "infra", "mobile", "backend", "frontend", "cli", "site"];
  assert.ok(new Set(names.map((n) => JSON.stringify(motifOf(n)))).size >= 11);
  for (const n of names) {
    const { notes, at } = motifOf(n);
    assert.equal(notes.length, 3); assert.equal(at.length, 3);
    assert.ok(notes.every((d) => Number.isInteger(d) && d >= 0 && d < 5));
    assert.ok(notes[0] !== notes[1] && notes[1] !== notes[2], n);
  }
});

test("a waiting project reads as its name, then how long", () => {
  const { waitText } = require("../project");
  assert.equal(waitText("cart", 20000), "cart needs you");
  assert.equal(waitText("cart", 125000), "cart needs you, 2 min");
});

test("an Esc belongs to the session that wrote it, unless you've prompted it again since", () => {
  const sessions = fresh("../sessions"), t = 1e12, transcript_path = "C:/x/a.jsonl";
  sessions.note({ session_id: "a", cwd: "C:/code/cart", transcript_path, hook_event_name: "UserPromptSubmit" }, t);
  assert.equal(sessions.escaped(transcript_path, t + 5000), "a");
  assert.equal(sessions.escaped("C:/x/other.jsonl", t + 5000), null);
  sessions.note({ session_id: "a", hook_event_name: "UserPromptSubmit" }, t + 5400);
  assert.equal(sessions.escaped(transcript_path, t + 5000), null);
});

test("a session's folder and display name can be asked for by id", () => {
  const sessions = fresh("../sessions"), t = 1e12;
  for (const id of ["aaaa1", "bbbb2"]) sessions.note({ session_id: id, cwd: path.join(os.tmpdir(), "cart"), hook_event_name: "Stop" }, t);
  assert.equal(sessions.folderOf("aaaa1"), "cart");
  assert.equal(sessions.nameFor("aaaa1"), "cart aaaa");
  assert.equal(sessions.folderOf("gone"), null);
  assert.equal(sessions.nameFor("gone"), "Claude");
});
