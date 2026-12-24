// Cursor hook payloads -> Claude Code's shape, like codex.js. One Cursor event can stand for two of Claude Code's, so
// this returns a list, or null for what means nothing to the music.
//
// Built from Cursor's hooks docs (December 2026, now under the name Grok Build), not yet from a real session. Two limits
// come from what we choose to listen to (see hooks.js): a command is heard once it has finished, and Cursor has no event
// for "waiting for your approval", so there is no "needs you".
const EDIT = /^(Write|Edit|StrReplace|MultiEdit|Delete)$/;
const str = (v) => (typeof v === "string" && v ? v : undefined);

function exitCode(out) {
  try { const r = typeof out === "string" ? JSON.parse(out) : out; return r?.exitCode ?? r?.exit_code ?? 0; } catch { return 0; }
}

function normalise(p) {
  const sid = str(p?.conversation_id), ev = p?.hook_event_name;
  if (!sid) return null;
  const root = str(p.cwd) ?? (Array.isArray(p.workspace_roots) ? str(p.workspace_roots[0]) : undefined);
  const make = (hook_event_name, more) => ({ hook_event_name, session_id: sid, cwd: root?.replace(/^\/(?=[a-z]:)/i, ""), ...more });   // "/c:/x" on Windows
  // Only what the music needs goes on: never the output, the edits or the account's email.
  const shell = (end) => {
    const t = { tool_name: "Bash", tool_input: { command: str(p.tool_input?.command) ?? "" }, tool_use_id: str(p.tool_use_id) ?? `${sid}:shell` };
    return [make("PreToolUse", t), make(end, t)];
  };
  switch (ev) {
    case "beforeSubmitPrompt": return [make("UserPromptSubmit", { prompt: str(p.prompt) })];
    case "postToolUse":
      if (p.tool_name === "Shell") return shell(exitCode(p.tool_output) ? "PostToolUseFailure" : "PostToolUse");
      return EDIT.test(p.tool_name) ? [make("PreToolUse", { tool_name: "Edit" })] : null;
    case "postToolUseFailure":
      if (p.is_interrupt === true || p.failure_type === "permission_denied") return null;   // you said no: nothing broke
      return p.tool_name === "Shell" ? shell("PostToolUseFailure") : EDIT.test(p.tool_name) ? [make("PostToolUseFailure", { tool_name: "Edit" })] : null;
    case "stop": return [make(p.status === "aborted" ? "Interrupted" : p.status === "error" ? "StopFailure" : "Stop")];
    default: return null;
  }
}

module.exports = { normalise };
