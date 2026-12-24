// Mood state: the only thing inputs write and the only thing the music engine reads.
// Holds targets; the engine smooths every change with multi-second ramps.
const READ_TOOLS = /^(Read|Grep|Glob|LS|WebFetch|WebSearch|NotebookRead|ToolSearch)$/;
const EDIT_TOOLS = /^(Edit|Write|MultiEdit|NotebookEdit)$/;
const SHELL_TOOLS = /^(Bash|PowerShell)$/;   // Claude Code on Windows runs commands through PowerShell as well as Bash
const isShell = (tool) => SHELL_TOOLS.test(tool || "");
// Wins: a shell call that finished without error (failures arrive as PostToolUseFailure). The command is only
// pattern-matched here, never logged or stored.
// A command counts only where it is the thing being run: at the start, or after && || ; | or a new line, behind any
// env settings and runners (npx, uv run...). "pip install pytest" and "git log --grep=commit" run neither.
const PRE = String.raw`^\s*(?:(?:\w+=\S*|sudo|time|env|wsl|timeout\s+\S+|npx|bunx|bun\s+x|npm\s+exec(?:\s+--)?|pnpm\s+(?:exec|dlx)|yarn(?:\s+(?:run|exec|dlx))?|uv\s+run|poetry\s+run|pipenv\s+run|bundle\s+exec)\s+)*(?:\S*[\\/])?`;
const TESTS = String.raw`(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test\b|(?:pytest|jest|vitest|rspec|phpunit|ctest)(?![\w.-])|(?:go|cargo|dotnet|deno|mix)\s+test\b|node\s+--test\b|playwright\s+test\b|(?:python3?|py)\s+-m\s+(?:pytest|unittest)\b|(?:mvnw?|gradlew?)\b.*\btest\b)`;
const TEST_CMD = new RegExp(`${PRE}(?:${TESTS}|(?:docker(?:-compose)?|podman)\\s.*\\s${TESTS})`);   // or run inside a container
const COMMIT_CMD = new RegExp(String.raw`${PRE}git(?:\s+(?:-[Cc]\s+(?:"[^"]*"|'[^']*'|\S+)|--?[\w-]+(?:=\S+)?))*\s+commit(?![\w-])`);
const runs = (re, c) => c.split(/&&|\|\||[;|\n]/).some((part) => re.test(part));
const BUILD_HOLD_MS = 45000;   // an edit keeps the rhythm in this long, so a quick Read doesn't flap it out
const IDLE_MS = 90000;         // silence after this long with no events once resolved
const STALE_MS = 300000;       // or after this long with no events at all
// Momentum: the music remembers how hard you've been going. Only AI activity raises it. Your keyboard or mouse
// keeps it going (it barely eases), Claude mid-task with you idle (a long think) eases it slowly, and only once
// everything is quiet does it land, over a minute or two instead of dropping straight to rest.
const INPUT_HALF_S = 900, HOLD_HALF_S = 300, LAND_HALF_S = 40;
const WORKING_MS = 30000;      // keyboard, mouse or another session's event this recent = still working
const GROOVE = 0.55;           // momentum this high keeps the beat in
// Failure streak: tension alone fades in ~20 s, so five red runs in a row sounded like one. Failures in the last
// STREAK_MS now hold a floor under the tension (from the second one, rising with each) until a test passes, a commit
// lands or Claude stops. A pass that ends a streak of STREAK_WIN or more is a breakthrough: a lift in energy that
// eases off with a RELIEF_S half-life (the engine already turns any win major for 90 s).
const STREAK_MS = 300000, STREAK_WIN = 2, RELIEF_S = 30, RELIEF_LIFT = 0.8;
const streakFloor = (n) => (n < 2 ? 0 : Math.min(0.5, 0.15 + 0.1 * (n - 1)));
// Pace: edits and commands in the last PACE_MS lift the music (PACE_FULL of them = PACE_LIFT of full energy).
// SEARCH_READS reads in SEARCH_MS with no edit is searching: the beat drops out (even on a high momentum) and the
// energy eases to SEARCH_DAMP of itself, a sparse, curious bed. The next edit brings it back.
const PACE_MS = 60000, PACE_FULL = 12, PACE_LIFT = 0.5, SEARCH_MS = 45000, SEARCH_READS = 4, SEARCH_DAMP = 0.85;

const mood = { energy: 0.15, tension: 0, vibe: "explore", duck: false, active: false };
let boost = 0, tokenEnergy = 0, lastEdit = 0, lastEvent = 0, lastHook = 0, stopped = false, manual = false, momentum = 0, lastWork = 0, lastInput = 0;
let fails = [], calls = [], relief = 0, paceNow = 0, searching = false;   // fail times; [time, "edit"|"shell"|"read"] of the lead's tool calls
let base = { energy: 0.15, tension: 0 };   // from the check-in (or time of day): where the music rests
let intensity = 0.5;                       // lead session's model + effort, 0..1; 0.5 = neutral

const clamp = (v) => Math.max(0, Math.min(1, v));

// Claude needs you: a permission prompt, or a form or link from an MCP server. PermissionRequest comes the moment Claude
// asks; Claude Code's own reminder (the Notification) only once the prompt has waited about 6 s. Answering sends no event
// of its own, so a request without its reminder by UNSURE_MS was answered: the music comes back up.
const ASKS = /^(permission_prompt|elicitation_dialog|elicitation_url_dialog)$/, ANSWERED = /^elicitation_(response|complete)$/;
const asks = (p) => p.hook_event_name === "PermissionRequest" || (p.hook_event_name === "Notification" && ASKS.test(p.notification_type));
const UNSURE_MS = 8000;
const DUCK_MAX_MS = 600000;   // a prompt nobody answers (or a session that vanished) stops ducking after this
const ducking = new Map();   // session -> { at, sure, since, told }: its open prompt, whether Claude Code's reminder has come, when it opened, our reminders so far; any one ducks the music
const REMIND_MS = [30000, 90000, 210000, 450000];   // still open this long after it asked: play "needs you" again
let newAsk = false;          // the last event opened a prompt, rather than reminding of one: only that plays the cue

// Claude's turn ended but its sub-agents or workflows haven't: it carries on when they report back. A background shell
// doesn't count: it may be a dev server, which never finishes.
const agentsLeft = (p) => Array.isArray(p.background_tasks) && p.background_tasks.some((t) => /^(subagent|workflow)$/.test(t?.type));
// "Interrupted" is ours: you pressed Esc, read from the session file (see transcript.js), since no hook says so on every version.
const done = (p) => p.hook_event_name === "StopFailure" || p.hook_event_name === "Interrupted" || (p.hook_event_name === "Stop" && !agentsLeft(p));

// Every session keeps the music awake and can duck it; only the lead session shapes the bed.
function onHook(p, isLead = true, now = Date.now()) {
  const ev = p.hook_event_name, tool = p.tool_name || "", sid = p.session_id ?? "";
  lastEvent = now; lastHook = now;
  if (!done(p)) lastWork = now;   // any session doing something; Claude finishing isn't work
  mood.active = true;
  newAsk = asks(p) && !ducking.has(sid);
  if (asks(p)) ducking.set(sid, { since: now, told: 0, ...ducking.get(sid), at: now, sure: ev === "Notification" });
  else if (ev !== "Notification" || ANSWERED.test(p.notification_type)) ducking.delete(sid);
  if (!isLead) return derive(now);
  switch (ev) {
    case "UserPromptSubmit":
      stopped = false; boost = Math.max(boost, 0.3); break;
    case "PreToolUse":
      stopped = false;
      if (EDIT_TOOLS.test(tool)) { lastEdit = now; boost = clamp(boost + 0.15); calls.push([now, "edit"]); }
      else if (isShell(tool)) { mood.tension = clamp(mood.tension + 0.25); if (now - lastEdit < BUILD_HOLD_MS) lastEdit = now; calls.push([now, "shell"]); }   // tests mid-build keep the groove going
      else if (READ_TOOLS.test(tool)) { boost = Math.max(0, boost - 0.05); calls.push([now, "read"]); }
      break;
    case "PostToolUse":
      if (winFor(p)) {   // tests passed / committed: whatever was tense is resolved
        if (streak(now) >= STREAK_WIN) relief = 1;   // ...and after a struggle that's a breakthrough
        fails = []; mood.tension = 0;
      }
      break;
    case "PostToolUseFailure":
      fails.push(now); mood.tension = clamp(mood.tension + 0.4); break;
    case "Stop": case "Interrupted": case "StopFailure":   // StopFailure: an API error or a usage limit ended the turn
      if (!done(p)) break;
      stopped = true; boost = 0; mood.tension = 0; fails = []; calls = []; relief = 0; break;
  }
  derive(now);
}

// A shell command that finished inside main.js's grace window: too quick to play a sound or raise the tension, but it is
// still work, so it counts toward pace (and keeps a build going) like any other command. Its PostToolUse comes after.
function quickShell(isLead = true, now = Date.now()) {
  if (!isLead) return;
  calls.push([now, "shell"]);
  if (now - lastEdit < BUILD_HOLD_MS) lastEdit = now;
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
  relief *= 0.5 ** (1 / RELIEF_S);
  momentum *= 0.5 ** (1 / (now - lastInput < WORKING_MS ? INPUT_HALF_S : !stopped || working(now) ? HOLD_HALF_S : LAND_HALF_S));
  for (const [sid, d] of ducking) if (now - d.at > (d.sure ? DUCK_MAX_MS : UNSURE_MS)) ducking.delete(sid);
  if (mood.active && !manual && now - lastEvent > (stopped ? IDLE_MS : STALE_MS)) mood.active = false;
  derive(now);
}

const streak = (now) => { fails = fails.filter((t) => now - t < STREAK_MS); return fails.length; };

// How fast the lead is acting, and whether it is only looking around. Calls older than PACE_MS drop out.
function pace(now) {
  while (calls.length && now - calls[0][0] > PACE_MS) calls.shift();
  let acts = 0, reads = 0, edited = false;
  for (const [t, k] of calls) {
    if (k === "read") { if (now - t < SEARCH_MS) reads++; }
    else { acts++; if (k === "edit" && now - t < SEARCH_MS) edited = true; }
  }
  paceNow = clamp(acts / PACE_FULL);
  searching = reads >= SEARCH_READS && !edited;
}

function derive(now) {
  mood.duck = ducking.size > 0;
  pace(now);
  mood.tension = Math.max(mood.tension, streakFloor(streak(now)));   // a streak keeps it dark between failures
  // Intensity moves the resting point (±0.08) and how hard activity pushes (x0.8..x1.2). Neutral at 0.5.
  const floor = clamp(base.energy + 0.16 * (intensity - 0.5));
  const drive = Math.max(boost, tokenEnergy, PACE_LIFT * paceNow, RELIEF_LIFT * relief);
  const live = stopped ? Math.min(0.1, base.energy) : clamp(floor + drive * (0.8 + 0.4 * intensity) * (1 - floor));
  momentum = Math.max(momentum, live);
  const landing = stopped && !working(now);   // Claude's done and you're not typing: resolve. Still at it: keep going.
  mood.vibe = landing ? "resolve" : !searching && (now - lastEdit < BUILD_HOLD_MS || momentum >= GROOVE) ? "build" : "explore";
  mood.energy = Math.max(live, 0.9 * momentum) * (searching && !landing ? SEARCH_DAMP : 1);
}

function winFor(p) {
  if (!isShell(p.tool_name) || p.tool_input?.run_in_background) return null;   // a background run only *started*
  const c = String(p.tool_input?.command ?? "");
  return runs(COMMIT_CMD, c) ? "commit" : runs(TEST_CMD, c) ? "win" : null;
}

// Which on-beat phrase (if any) an event plays, once onHook has had it. Typing hits ("key") come straight from the key counter.
function hitFor(p) {
  const ev = p.hook_event_name, tool = p.tool_name || "";
  if (ev === "PreToolUse") return EDIT_TOOLS.test(tool) ? "edit" : isShell(tool) ? "bash" : READ_TOOLS.test(tool) ? "read" : null;
  if (ev === "PostToolUse") return winFor(p);
  if (ev === "PostToolUseFailure" || ev === "StopFailure") return "fail";
  if (asks(p)) return newAsk ? "permission" : null;
  if (done(p)) return ev === "Interrupted" ? null : "stop";   // you stopped it yourself: nothing to announce
  return null;
}

const snapshot = () => ({ ...mood, energy: +mood.energy.toFixed(3), tension: +clamp(mood.tension + base.tension).toFixed(3) });

// Why the music is where it is, for the replay tool (not part of the snapshot the engine sees).
const explain = (now = Date.now()) => ({ streak: streak(now), pace: +paceNow.toFixed(2), searching, relief: +relief.toFixed(2) });

const waiting = (sid) => ducking.has(sid ?? "");
// Every open prompt, longest wait first.
const waits = () => [...ducking].map(([sid, { since }]) => ({ sid, since })).sort((a, b) => a.since - b.since);
// The sessions due a reminder now. Several overdue at once (reminders just switched on) count as one.
function reminders(now = Date.now()) {
  const due = [];
  for (const [sid, d] of ducking) {
    const n = REMIND_MS.filter((ms) => now - d.since >= ms).length;
    if (n > d.told) { d.told = n; due.push(sid); }
  }
  return due;
}
// Any Claude event in the last two minutes: "working", as opposed to music left playing with the widget's Play.
const claudeActive = (now = Date.now()) => now - lastHook < 120000;

module.exports = { isShell, claudeActive, waiting, waits, reminders, explain, onHook, quickShell, hitFor, setTokenEnergy, setIntensity, setBaseline, setManual, input, tick, snapshot };
