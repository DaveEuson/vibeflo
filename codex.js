// Codex hook payloads -> the shape the rest of the app already understands (Claude Code's), so mood.js, sessions.js and
// coach.js need no Codex cases. Returns null for events that mean nothing to the music.
//
// What Codex sends is read from OpenAI's hooks docs, not yet from a real session: the result of a tool call
// (tool_response) is undocumented, so `failed` guesses at the usual shapes. main.js logs the response's key names (never
// values) for Codex events, so the first real run shows what to match.
const EDIT = /^(apply_patch|Edit|Write)$/;
const SHELL = /^(Bash|exec_command|shell|local_shell)$/;

// The shell result says it failed: a non-zero exit code, an error flag or an error status, or text saying so.
function failed(r) {
  if (r == null) return false;
  if (typeof r === "string") return /\bexit(?:ed with)?(?: code)?[: ]+[1-9]\d*\b/i.test(r.slice(0, 400));
  if (typeof r !== "object") return false;
  for (const o of [r, r.metadata, r.output, r.result]) {
    if (o && typeof o === "object") {
      const code = o.exit_code ?? o.exitCode ?? o.code;
      if (typeof code === "number" && code !== 0) return true;
      if (o.is_error === true || o.isError === true || o.success === false) return true;
      if (typeof o.status === "string" && /^(error|failed|failure)$/i.test(o.status)) return true;
    } else if (typeof o === "string" && o === r.output && failed(o)) return true;
  }
  return false;
}

function commandOf(input) {
  const c = input?.command ?? input?.cmd;
  return Array.isArray(c) ? c.join(" ") : typeof c === "string" ? c : "";
}

function normalise(p) {
  if (!p || typeof p !== "object" || Array.isArray(p) || typeof p.hook_event_name !== "string") return null;
  const tool = typeof p.tool_name === "string" ? p.tool_name : "";
  const q = { ...p };
  delete q.transcript_path;   // Codex's session file is a different format; the Claude transcript reader would misread it
  switch (p.hook_event_name) {
    case "UserPromptSubmit": case "Stop": return q;
    case "Interrupt": q.hook_event_name = "Stop"; return q;   // you cut it off: the work is over
    case "PermissionRequest": q.hook_event_name = "Notification"; q.notification_type = "permission_prompt"; return q;
    case "PreToolUse": case "PostToolUse": {
      if (SHELL.test(tool)) { q.tool_name = "Bash"; q.tool_input = { command: commandOf(p.tool_input) }; }
      else if (EDIT.test(tool)) q.tool_name = "Edit";
      else return null;   // plans, MCP, sub-agents: nothing to play
      if (p.hook_event_name === "PostToolUse" && q.tool_name === "Bash" && failed(p.tool_response)) q.hook_event_name = "PostToolUseFailure";
      // An edit's PostToolUse plays nothing (the music reacts to the edit starting), but it still goes through: it is what
      // ends the duck after you approve a patch (a PermissionRequest ducks the music until the session's next event).
      delete q.tool_response;
      return q;
    }
    default: return null;
  }
}

// The shape of a tool result without its content: key names and value types only.
function shapeOf(r) {
  if (r == null || typeof r !== "object") return typeof r;
  return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v !== null && typeof v === "object" ? (Array.isArray(v) ? "array" : shapeOf(v)) : typeof v]));
}

module.exports = { normalise, failed, shapeOf };
