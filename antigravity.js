// Google Antigravity hook payloads (its app, CLI and IDE; it took over from Gemini CLI) -> Claude Code's shape, like
// codex.js. Returns a list, or null for what means nothing to the music.
//
// Built from Antigravity's hooks docs (December 2026), not yet from a real session. It has no event for "waiting for
// your approval"; only a question it asks you (ask_question) counts as "needs you".
const str = (v) => (typeof v === "string" && v ? v : undefined);
const working = new Set();   // conversations in the middle of a turn: there is no prompt event, so a turn's first model call stands for it

function normalise(p) {
  const id = str(p?.conversationId), ev = p?.hookEventName;
  if (!id) return null;
  const sid = str(p.rootConversationId) ?? id;   // a sub-agent has its own conversation: its work counts as its parent's
  const cwd = str(p.cwd) ?? (Array.isArray(p.workspacePaths) ? str(p.workspacePaths[0]) : undefined);
  const make = (hook_event_name, more) => [{ hook_event_name, session_id: sid, cwd, ...more }];
  if (ev === "PreInvocation") {
    if (working.has(sid)) return null;
    working.add(sid);
    return make("UserPromptSubmit", { prompt: str(p.lastUserInput) });
  }
  if (ev === "Stop") {
    if (id !== sid) return null;
    working.delete(sid);
    return make(p.terminationReason === "USER_CANCELED" ? "Interrupted" : p.terminationReason === "ERROR" ? "StopFailure" : "Stop");
  }
  if (ev !== "PreToolUse" && ev !== "PostToolUse") return null;
  const tool = p.toolCall?.name, args = p.toolCall?.args, pre = ev === "PreToolUse";
  if (tool === "ask_question") return pre ? make("Notification", { notification_type: "permission_prompt" }) : make(ev, { tool_name: "AskUserQuestion" });
  if (tool === "write_file" || tool === "edit_file") return pre ? make(ev, { tool_name: "Edit" }) : null;
  if (tool === "read_file") return pre ? make(ev, { tool_name: "Read" }) : null;
  if (tool !== "run_command") return null;
  // The result opens with "Command exited with code N."; one that doesn't is still running in the background.
  const code = /^Command exited with code (-?\d+)/.exec(typeof p.result === "string" ? p.result : "")?.[1];
  const failed = !pre && (!!str(p.error) || (code !== undefined && code !== "0"));
  return make(failed ? "PostToolUseFailure" : ev, {
    tool_name: "Bash", tool_use_id: `${id}:${str(p.toolCall.id) ?? p.stepIdx}`,
    tool_input: { command: str(args?.CommandLine) ?? "", ...(!pre && !failed && code === undefined && { run_in_background: true }) },
  });
}

module.exports = { normalise };
