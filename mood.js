// Mood state: the only thing inputs write and the only thing the music engine reads.
// Holds targets; the engine smooths every change with multi-second ramps.
const READ_TOOLS = /^(Read|Grep|Glob|LS|WebFetch|WebSearch|NotebookRead|ToolSearch)$/;
const EDIT_TOOLS = /^(Edit|Write|MultiEdit|NotebookEdit)$/;
const SHELL_TOOLS = /^(Bash|PowerShell)$/;   // Claude Code on Windows runs commands through PowerShell as well as Bash
const isShell = (tool) => SHELL_TOOLS.test(tool || "");
// Wins: a shell call that finished without error (failures arrive as PostToolUseFailure). The command is only
// pattern-matched here, never logged or stored.
const TEST_CMD = /\b(npm|pnpm|yarn|bun)\s+(run\s+)?test\b|\b(pytest|jest|vitest|rspec|phpunit|ctest)\b|\b(go|cargo|dotnet|deno|mix)\s+test\b|\bnode\s+--test\b|\bplaywright\s+test\b|\bpython3?\s+-m\s+(pytest|unittest)\b|\b(mvn|gradlew?)\b.*\btest\b/;
const COMMIT_CMD = /\bgit\b[^|;&\n]*\bcommit\b/;
const BUILD_HOLD_MS = 45000;   // an edit keeps the rhythm in this long, so a quick Read doesn't flap it out
const IDLE_MS = 90000;         // silence after this long with no events once resolved
const STALE_MS = 300000;       // or after this long with no events at all
// Momentum: the music remembers how hard you've been going. Only AI activity raises it. Your keyboard or mouse
// keeps it going (it barely eases), Claude mid-task with you idle (a long think) eases it slowly, and only once
// everything is quiet does it land, over a minute or two instead of dropping straight to rest.
const INPUT_HALF_S = 900, HOLD_HALF_S = 300, LAND_HALF_S = 40;
const WORKING_MS = 30000;      // keyboard, mouse or another session's event this recent = still working
const GROOVE = 0.55;           // momentum this high keeps the beat in

const mood = { energy: 0.15, tension: 0, vibe: "explore", duck: false, active: false };
let boost = 0, tokenEnergy = 0, lastEdit = 0, lastEvent = 0, lastHook = 0, stopped = false, manual = false, momentum = 0, lastWork = 0, lastInput = 0;
let base = { energy: 0.15, tension: 0 };   // from the check-in (or time of day): where the music rests
let intensity = 0.5;                       // lead session's model + effort, 0..1; 0.5 = neutral

const clamp = (v) => Math.max(0, Math.min(1, v));

const DUCK_MAX_MS = 600000;   // a prompt nobody answers (or a session that vanished) stops ducking after this
const ducking = new Map();   // session -> when its permission prompt appeared; any one ducks the music

// Every session keeps the music awake and can duck it; only the lead session shapes the bed.
function onHook(p, isLead = true, now = Date.now()) {
  const ev = p.hook_event_name, tool = p.tool_name || "", sid = p.session_id ?? "";
  lastEvent = now; lastHook = now;
  if (ev !== "Stop") lastWork = now;   // any session doing something; Claude finishing isn't work
  mood.active = true;
  if (ev === "Notification" && p.notification_type === "permission_prompt") ducking.set(sid, now);
  else if (ev !== "Notification") ducking.delete(sid);
  if (!isLead) return derive(now);
  switch (ev) {
    case "UserPromptSubmit":
      stopped = false; boost = Math.max(boost, 0.3); break;
    case "PreToolUse":
      stopped = false;
      if (EDIT_TOOLS.test(tool)) { lastEdit = now; boost = clamp(boost + 0.15); }
      else if (isShell(tool)) { mood.tension = clamp(mood.tension + 0.25); if (now - lastEdit < BUILD_HOLD_MS) lastEdit = now; }   // tests mid-build keep the groove going
      else if (READ_TOOLS.test(tool)) boost = Math.max(0, boost - 0.05);
      break;
    case "PostToolUse":
      if (winFor(p)) mood.tension = 0; break;   // tests passed / committed: whatever was tense is resolved
    case "PostToolUseFailure":
      mood.tension = clamp(mood.tension + 0.4); break;
    case "Stop":
      stopped = true; boost = 0; mood.tension = 0; break;
  }
  derive(now);
}

function setTokenEnergy(v) { tokenEnergy = clamp(v); }
function setIntensity(v) { intensity = clamp(v); }
function setBaseline(b) { base = { energy: clamp(b.energy), tension: clamp(b.tension) }; derive(Date.now()); }

// Play pressed on the widget: music stays on without Claude activity until stopped.
function setManual(v, now = Date.now()) { manual = v; if (v) { mood.active = true; lastEvent = now; } }

// Your keyboard or mouse (that it happened, nothing else): you're at it, maybe working on what Claude just did.
// Keeps playing music going and holds its momentum; never raises it, never wakes silent music.
function input(now = Date.now()) { if (mood.active) { lastWork = lastInput = lastEvent = now; } }
const working = (now) => now - lastWork < WORKING_MS;

// Called once a second: decay, then recompute derived fields.
function tick(now = Date.now()) {
  boost *= 0.97;
  mood.tension *= 0.95;
  momentum *= 0.5 ** (1 / (now - lastInput < WORKING_MS ? INPUT_HALF_S : !stopped || working(now) ? HOLD_HALF_S : LAND_HALF_S));
  for (const [sid, t] of ducking) if (now - t > DUCK_MAX_MS) ducking.delete(sid);
  if (mood.active && !manual && now - lastEvent > (stopped ? IDLE_MS : STALE_MS)) mood.active = false;
  derive(now);
}

function derive(now) {
  mood.duck = ducking.size > 0;
  // Intensity moves the resting point (±0.08) and how hard activity pushes (x0.8..x1.2). Neutral at 0.5.
  const floor = clamp(base.energy + 0.16 * (intensity - 0.5));
  const live = stopped ? Math.min(0.1, base.energy) : clamp(floor + Math.max(boost, tokenEnergy) * (0.8 + 0.4 * intensity) * (1 - floor));
  momentum = Math.max(momentum, live);
  const landing = stopped && !working(now);   // Claude's done and you're not typing: resolve. Still at it: keep going.
  mood.vibe = landing ? "resolve" : now - lastEdit < BUILD_HOLD_MS || momentum >= GROOVE ? "build" : "explore";
  mood.energy = Math.max(live, 0.9 * momentum);
}

function winFor(p) {
  if (!isShell(p.tool_name) || p.tool_input?.run_in_background) return null;   // a background run only *started*
  const c = String(p.tool_input?.command ?? "");
  return COMMIT_CMD.test(c) ? "commit" : TEST_CMD.test(c) ? "win" : null;
}

// Which on-beat phrase (if any) an event plays. Typing hits ("key") come straight from the key counter.
function hitFor(p) {
  const ev = p.hook_event_name, tool = p.tool_name || "";
  if (ev === "PreToolUse") return EDIT_TOOLS.test(tool) ? "edit" : isShell(tool) ? "bash" : READ_TOOLS.test(tool) ? "read" : null;
  if (ev === "PostToolUse") return winFor(p);
  if (ev === "PostToolUseFailure") return "fail";
  if (ev === "Notification" && p.notification_type === "permission_prompt") return "permission";
  if (ev === "Stop") return "stop";
  return null;
}

const snapshot = () => ({ ...mood, energy: +mood.energy.toFixed(3), tension: +clamp(mood.tension + base.tension).toFixed(3) });

const waiting = (sid) => ducking.has(sid ?? "");
// Any Claude event in the last two minutes: "working", as opposed to music left playing with the widget's Play.
const claudeActive = (now = Date.now()) => now - lastHook < 120000;

module.exports = { isShell, claudeActive, waiting, onHook, hitFor, setTokenEnergy, setIntensity, setBaseline, setManual, input, tick, snapshot };
