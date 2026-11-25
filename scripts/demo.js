// Walks the running app through a fake work session so you can hear every move.
// Run: npm run demo            (one session)
//      npm run demo -- --band  (three sessions: lead, band voices, lead switching)
const SOLO = [
  [0, "explore: calm bed (type anything now: your keys play along)", { hook_event_name: "UserPromptSubmit" }],
  [4, "read: bell", { hook_event_name: "PreToolUse", tool_name: "Read" }],
  [8, "grep: bell", { hook_event_name: "PreToolUse", tool_name: "Grep" }],
  [9, "read: bell", { hook_event_name: "PreToolUse", tool_name: "Read" }],
  [14, "read x3 at once: queued on the beat", { hook_event_name: "PreToolUse", tool_name: "Read" }],
  [14, "", { hook_event_name: "PreToolUse", tool_name: "Read" }],
  [14, "", { hook_event_name: "PreToolUse", tool_name: "Glob" }],
  [20, "edit: rhythm comes in + keys chord", { hook_event_name: "PreToolUse", tool_name: "Edit" }],
  [25, "edit", { hook_event_name: "PreToolUse", tool_name: "Edit" }],
  [30, "edit", { hook_event_name: "PreToolUse", tool_name: "Edit" }],
  [40, "bash: tension rises", { hook_event_name: "PreToolUse", tool_name: "Bash" }],
  [45, "failure: darker turn", { hook_event_name: "PostToolUseFailure", tool_name: "Bash" }],
  [57, "needs permission: duck", { hook_event_name: "Notification", notification_type: "permission_prompt" }],
  [65, "back to work: unduck", { hook_event_name: "PreToolUse", tool_name: "Edit" }],
  [70, "fast command (done in 1s): stays silent", { hook_event_name: "PreToolUse", tool_name: "Bash", tool_use_id: "f1", tool_input: { command: "ls" } }],
  [71, "", { hook_event_name: "PostToolUse", tool_name: "Bash", tool_use_id: "f1", tool_input: { command: "ls" } }],
  [74, "slow command: knock comes in after 1.5s", { hook_event_name: "PreToolUse", tool_name: "Bash", tool_use_id: "s1", tool_input: { command: "npm test" } }],
  [80, "tests pass: win stinger, tension clears", { hook_event_name: "PostToolUse", tool_name: "Bash", tool_use_id: "s1", tool_input: { command: "npm test" } }],
  [88, "commit: commit stinger", { hook_event_name: "PreToolUse", tool_name: "Bash", tool_use_id: "c1", tool_input: { command: "git commit -m demo" } }],
  [89, "", { hook_event_name: "PostToolUse", tool_name: "Bash", tool_use_id: "c1", tool_input: { command: "git commit -m demo" } }],
  [96, "stop: resolve (fades to silence ~90s later)", { hook_event_name: "Stop" }],
].map(([at, label, body]) => [at, label, { session_id: "demo", cwd: "demo", ...body }]);

const A = { session_id: "demo-api", cwd: "C:/work/api" }, B = { session_id: "demo-web", cwd: "C:/work/web" }, C = { session_id: "demo-docs", cwd: "C:/work/docs" };
const ev = (s, e, tool) => ({ ...s, hook_event_name: e, ...(tool && { tool_name: tool }) });
const BAND = [
  [0, "you prompt api: api leads", ev(A, "UserPromptSubmit")],
  [3, "api edits (lead voice)", ev(A, "PreToolUse", "Edit")],
  [6, "web joins, reading: band voice", ev(B, "PreToolUse", "Read")],
  [8, "", ev(B, "PreToolUse", "Grep")],
  [10, "api edits", ev(A, "PreToolUse", "Edit")],
  [12, "", ev(B, "PreToolUse", "Read")],
  [15, "docs joins: second band voice", ev(C, "PreToolUse", "Read")],
  [17, "", ev(C, "PreToolUse", "Edit")],
  [19, "web runs bash (bed doesn't tense: web isn't lead)", ev(B, "PreToolUse", "Bash")],
  [22, "api edits", ev(A, "PreToolUse", "Edit")],
  [26, "web needs permission: everything ducks", { ...B, hook_event_name: "Notification", notification_type: "permission_prompt" }],
  [32, "web carries on: unduck", ev(B, "PreToolUse", "Edit")],
  [36, "you prompt web: web takes the lead", ev(B, "UserPromptSubmit")],
  [39, "web edits (lead voice now)", ev(B, "PreToolUse", "Edit")],
  [41, "api is band now", ev(A, "PreToolUse", "Read")],
  [44, "", ev(B, "PreToolUse", "Edit")],
  [47, "docs finishes", ev(C, "Stop")],
  [52, "api finishes", ev(A, "Stop")],
  [56, "web finishes: resolve", ev(B, "Stop")],
];
const STEPS = process.argv.includes("--band") ? BAND : SOLO;
const PORT = +process.env.VIBETUNES_PORT || 4777;

(async () => {
  const t0 = Date.now();
  for (const [at, label, body] of STEPS) {
    await new Promise((r) => setTimeout(r, Math.max(0, t0 + at * 1000 - Date.now())));
    try {
      await fetch(`http://127.0.0.1:${PORT}/hook`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (label) console.log(`${Math.floor(at / 60)}:${String(at % 60).padStart(2, "0")}  ${label}`);
    } catch { console.error("VibeTunes isn't running. Start it with: npm start"); process.exit(1); }
  }
})();
