// Coach: notices when you're working flat out, coasting, or getting frustrated, and suggests going a level
// harder or softer. It only suggests (or, with Auto-adjust on, acts); the level itself lives in main.
//
// Frustration signals: tool failures, you interrupting Claude, rapid short follow-ups, and the wording of your
// prompts. Prompt text is pattern-matched right here and dropped: never logged, stored or sent anywhere.

const WORK_WINDOW_MS = 10 * 60 * 1000;   // judge "working hard" / "quiet" over this long
const HARD = 0.6, QUIET = 0.22;          // average energy above / below which a step is suggested
const COOLDOWN_MS = 30 * 60 * 1000;      // after any suggestion or level change, stay quiet this long
const FRUSTRATION_COOLDOWN_MS = 10 * 60 * 1000;
const SHOW_MS = 2 * 60 * 1000;           // an unanswered suggestion goes away after this
const FRUSTRATED = 3;                    // score that counts as frustrated
const HALF_LIFE_MS = 5 * 60 * 1000;      // frustration fades by half this often

const STRONG = /\b(wtf|ffs|ugh+|argh+|seriously|come on|what the hell|not working|doesn'?t work|didn'?t work|still (broken|failing|not|doesn'?t|wrong))\b/gi;
const WEAK = /\b(still|again|why|wrong|broken|nope|stuck)\b/gi;

let samples = [];   // { t, e } once a second while the music is active
let frustration = 0, frustrationAt = 0, lastPromptAt = 0, cooldownUntil = 0, current = null;

const level = (now) => frustration * 0.5 ** ((now - frustrationAt) / HALF_LIFE_MS);
function add(x, now) { frustration = level(now) + x; frustrationAt = now; }

function promptScore(text, now) {
  let s = (text.match(STRONG) || []).length * 1.5 + (text.match(WEAK) || []).length * 0.4;
  const letters = text.replace(/[^a-z]/gi, "");
  if (letters.length >= 8 && letters.replace(/[^A-Z]/g, "").length / letters.length > 0.6) s += 1.5;   // SHOUTING
  s += Math.min(1.5, (text.match(/!{2,}|\?!|!\?/g) || []).length * 0.5);
  if (now - lastPromptAt < 30000 && text.length < 60) s += 0.5;                                       // quick, short follow-up
  return Math.min(4, s);
}

// Every hook event, from any session: frustration is about you, not one session.
function onHook(p, now = Date.now()) {
  if (p.hook_event_name === "PostToolUseFailure") add(p.is_interrupt ? 1.5 : 0.6, now);
  if (p.hook_event_name === "UserPromptSubmit") {
    if (typeof p.prompt === "string") add(promptScore(p.prompt, now), now);
    lastPromptAt = now;
  }
}

// Once a second. aim: the check-in's "match" | "lift" (frustrated + lift = calm down; + match = push through).
// can(dir): whether there's a level that way. Returns a new suggestion { dir, reason } when one appears.
function tick(m, aim, can, now = Date.now()) {
  if (m.active) samples.push({ t: now, e: m.energy });
  while (samples.length && now - samples[0].t > WORK_WINDOW_MS) samples.shift();
  if (current && now - current.at > SHOW_MS) dismiss(now);
  if (current || now < cooldownUntil) return null;

  let next = null;
  if (level(now) >= FRUSTRATED) next = { dir: aim === "match" ? 1 : -1, reason: "frustrated" };
  else if (samples.length > 0.8 * WORK_WINDOW_MS / 1000) {   // music on for most of the window
    const avg = samples.reduce((s, x) => s + x.e, 0) / samples.length;
    if (avg >= HARD) next = { dir: 1, reason: "hard" };
    else if (avg <= QUIET) next = { dir: -1, reason: "quiet" };
  }
  if (!next || !can(next.dir)) return null;
  current = { ...next, at: now };
  return current;
}

const TEXT = {
  hard: ["You're flying. Push it?", ""], quiet: ["Quiet room. Bring it down?", ""],
  frustrated: ["Rough patch. Bring it down?", "Rough patch. Push through?"],
};
// What the widget shows: { dir, text, applied } or null.
function suggestion() {
  if (!current) return null;
  if (current.applied) return { dir: current.dir, text: current.dir > 0 ? "Pushed it up a level" : "Brought it down a level", applied: true };
  const [down, up] = TEXT[current.reason];
  return { dir: current.dir, text: current.reason === "frustrated" && current.dir > 0 ? up : down };
}

function settle(now, ms) { current = null; samples = []; frustration = 0; cooldownUntil = now + ms; }
function dismiss(now = Date.now()) { if (current) settle(now, current.reason === "frustrated" ? FRUSTRATION_COOLDOWN_MS : COOLDOWN_MS); }
// Auto-adjust applied it: keep a short "took it up/down" note on screen, then cool down.
function applied(now = Date.now()) { if (current) { current.applied = true; current.at = now - SHOW_MS + 8000; } }
// You changed level yourself: that's your answer for a while.
function levelChanged(now = Date.now()) { if (!current?.applied) settle(now, COOLDOWN_MS); }

module.exports = { onHook, tick, suggestion, dismiss, applied, levelChanged };
