// Cursor and Antigravity: their hook payloads in Claude Code's shape, and their hooks files. The payloads are the
// examples in each tool's docs (December 2026), not yet from real sessions.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs"), os = require("os"), path = require("path");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "vibeflo-test-"));
process.env.VIBEFLO_HOME = home;
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const cursor = require("../cursor"), anti = require("../antigravity"), hooks = require("../hooks");

const C = (event, more = {}) => cursor.normalise({ conversation_id: "c1", hook_event_name: event, cursor_version: "3.1", workspace_roots: ["/d:/work/cart"], user_email: "a@b.c", transcript_path: null, ...more });
const names = (qs) => (qs ?? []).map((q) => q.hook_event_name + (q.tool_name ? `:${q.tool_name}` : ""));
const shell = (out, command = "npm test") => ({ tool_name: "Shell", tool_input: { command }, tool_output: JSON.stringify(out), tool_use_id: "t1", cwd: "" });

test("Cursor: a prompt starts the work, in the workspace's folder, and nothing personal comes along", () => {
  const [q] = C("beforeSubmitPrompt", { prompt: "hi", attachments: [{ file_path: "x" }] });
  assert.deepEqual(q, { hook_event_name: "UserPromptSubmit", session_id: "c1", cwd: "d:/work/cart", prompt: "hi" });
});

test("Cursor: a finished command is a start and an end, and its exit code says which end", () => {
  assert.deepEqual(names(C("postToolUse", shell({ exitCode: 0, stdout: "secret" }))), ["PreToolUse:Bash", "PostToolUse:Bash"]);
  assert.deepEqual(names(C("postToolUse", shell({ exitCode: 1 }))), ["PreToolUse:Bash", "PostToolUseFailure:Bash"]);
  const qs = C("postToolUse", shell({ exitCode: 0, stdout: "secret" }));
  assert.equal(qs[1].tool_input.command, "npm test"); assert.equal(qs[0].tool_use_id, qs[1].tool_use_id);
  assert.ok(!JSON.stringify(qs).includes("secret"));
});

test("Cursor: edits play; a tool you refused or stopped isn't a failure", () => {
  assert.deepEqual(names(C("postToolUse", { tool_name: "Write", tool_input: { content: "x" } })), ["PreToolUse:Edit"]);
  const bad = (more) => names(C("postToolUseFailure", { tool_name: "Shell", tool_input: { command: "npm test" }, tool_use_id: "t2", ...more }));
  assert.deepEqual(bad({ failure_type: "error" }), ["PreToolUse:Bash", "PostToolUseFailure:Bash"]);
  assert.deepEqual(bad({ failure_type: "permission_denied" }), []);
  assert.deepEqual(bad({ failure_type: "error", is_interrupt: true }), []);
});

test("Cursor: how a turn ended", () => {
  assert.deepEqual([names(C("stop", { status: "completed" })), names(C("stop", { status: "aborted" })), names(C("stop", { status: "error" }))], [["Stop"], ["Interrupted"], ["StopFailure"]]);
  assert.equal(C("afterAgentThought", { text: "x" }), null);
});

const A = (event, more = {}, id = "a1") => anti.normalise({ hookEventName: event, cwd: "/w/cart", conversationId: id, rootConversationId: "a1", workspacePaths: ["/w/cart"], transcriptPath: "/x/transcript.jsonl", ...more });
const run = (args, name = "run_command") => ({ toolCall: { id: "t1", name, args }, stepIdx: 5 });

test("Antigravity: only the first model call of a turn is the prompt", () => {
  assert.deepEqual(A("PreInvocation", { invocationNum: 0, lastUserInput: "hi" }), [{ hook_event_name: "UserPromptSubmit", session_id: "a1", cwd: "/w/cart", prompt: "hi" }]);
  assert.equal(A("PreInvocation", { invocationNum: 1 }), null);
  assert.deepEqual(names(A("Stop", { terminationReason: "NO_TOOL_CALL", fullyIdle: true })), ["Stop"]);
  assert.deepEqual(names(A("PreInvocation", { invocationNum: 7 })), ["UserPromptSubmit"]);
  A("Stop");
});

test("Antigravity: commands, edits and reads", () => {
  const pre = A("PreToolUse", run({ CommandLine: "npm test" }));
  assert.deepEqual([names(pre), pre[0].tool_input.command], [["PreToolUse:Bash"], "npm test"]);
  assert.deepEqual(names(A("PreToolUse", run({ Path: "a" }, "edit_file"))), ["PreToolUse:Edit"]);
  assert.deepEqual(names(A("PreToolUse", run({ Path: "a" }, "read_file"))), ["PreToolUse:Read"]);
  assert.equal(A("PreToolUse", run({}, "search_web")), null);
  const post = (more) => A("PostToolUse", { ...run({ CommandLine: "npm test" }), error: "", ...more });
  assert.deepEqual(names(post({ result: "Command exited with code 0.\n\nCommand output:\nsecret" })), ["PostToolUse:Bash"]);
  assert.deepEqual(names(post({ result: "Command exited with code 1.\n" })), ["PostToolUseFailure:Bash"]);
  assert.deepEqual(names(post({ error: "boom" })), ["PostToolUseFailure:Bash"]);
  assert.equal(post({ result: "Running in the background" })[0].tool_input.run_in_background, true);   // started, not passed
  assert.ok(!JSON.stringify(post({ result: "Command exited with code 0.\nsecret" })).includes("secret"));
});

test("Antigravity: a question for you is \"needs you\" until it's answered", () => {
  const [q] = A("PreToolUse", run({}, "ask_question"));
  assert.deepEqual([q.hook_event_name, q.notification_type], ["Notification", "permission_prompt"]);
  assert.deepEqual(names(A("PostToolUse", run({}, "ask_question"))), ["PostToolUse:AskUserQuestion"]);
});

test("Antigravity: a sub-agent works for its parent, and its end isn't the parent's", () => {
  assert.equal(A("PreToolUse", run({ CommandLine: "ls" }), "sub")[0].session_id, "a1");
  assert.equal(A("Stop", { terminationReason: "NO_TOOL_CALL" }, "sub"), null);
  assert.deepEqual([names(A("Stop", { terminationReason: "USER_CANCELED" })), names(A("Stop", { terminationReason: "ERROR" }))], [["Interrupted"], ["StopFailure"]]);
});

test("odd payloads are ignored, not thrown on", () => {
  for (const p of [{}, { hook_event_name: 3 }, { hook_event_name: "stop" }, { hookEventName: "PreToolUse", conversationId: "x" }, { hook_event_name: "postToolUse", conversation_id: "x", tool_name: "Shell", tool_output: "{" }])
    for (const t of [cursor, anti]) assert.doesNotThrow(() => t.normalise(p));
});

const at = (t) => (fs.existsSync(t.file()) ? JSON.parse(fs.readFileSync(t.file(), "utf8")) : null);
for (const [name, own] of [["cursor", { version: 1, hooks: { stop: [{ command: "./mine.sh" }], afterFileEdit: [{ command: "./fmt.sh" }] } }], ["antigravity", { "my-linter": { PostToolUse: [{ matcher: "run_command", hooks: [{ command: "./lint.sh" }] }] } }]]) {
  test(`${name}: the hooks go in and come out, and yours stay`, () => {
    const t = hooks[name];
    assert.equal(t.status(), "off");
    t.set(false); assert.equal(at(t), null);   // nothing there: nothing made
    fs.mkdirSync(path.dirname(t.file()), { recursive: true }); fs.writeFileSync(t.file(), JSON.stringify(own));
    t.set(true); t.set(true);
    assert.equal(t.status(), "on");
    assert.ok(JSON.stringify(at(t)).split("/hook/").length - 1 >= 4);
    t.set(false);
    assert.deepEqual(at(t), own); assert.equal(t.status(), "off");
    assert.deepEqual(JSON.parse(fs.readFileSync(t.file() + ".vibeflo.bak", "utf8")), own);
    fs.writeFileSync(t.file(), "{ not json"); assert.equal(t.status(), "error"); assert.throws(() => t.set(true));
    assert.equal(fs.readFileSync(t.file(), "utf8"), "{ not json");
  });
}

test("Cursor: no hook of ours can allow or block anything", () => {
  fs.rmSync(hooks.cursor.file(), { force: true }); hooks.cursor.set(true);
  const f = at(hooks.cursor);
  assert.equal(f.version, 1);
  assert.deepEqual(Object.keys(f.hooks).filter((e) => /^(preToolUse|subagentStart|before(Shell|MCP|Read|Tab))/.test(e)), []);
  assert.ok(Object.values(f.hooks).flat().every((h) => h.command.endsWith("; exit 0") && !h.failClosed));   // exit code 2 would block
});

test("Antigravity: a part missing shows as partial", () => {
  fs.rmSync(hooks.antigravity.file(), { force: true }); hooks.antigravity.set(true);
  const f = at(hooks.antigravity); delete f.vibeflo.Stop; fs.writeFileSync(hooks.antigravity.file(), JSON.stringify(f));
  assert.equal(hooks.antigravity.status(), "partial");
  hooks.antigravity.set(true); assert.equal(hooks.antigravity.status(), "on");
  f.vibeflo = { ...at(hooks.antigravity).vibeflo, enabled: false }; fs.writeFileSync(hooks.antigravity.file(), JSON.stringify(f));
  assert.equal(hooks.antigravity.status(), "partial");   // switched off by hand
});
