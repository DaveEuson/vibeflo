// Claude Code sessions seen through hooks, keyed by session_id. Picks the lead; gives up to 4 a voice.
const path = require("path");

const SLOTS = 4;                   // sessions that make sound at once (lead + band); the rest stay silent
const GONE_MS = 10 * 60 * 1000;    // no events this long: session has left the band
const BUSY_WINDOW_MS = 60 * 1000;  // "busiest" = most hook events in this window
const HYSTERESIS_MS = 30 * 1000;   // a busier session must stay busier this long to take the lead

const sessions = new Map();   // id -> { id, cwd, transcript, slot, last, events: [t] }
let mode = "follow", pinned = null, leadId = null, prompted = null, challenger = null, challengerSince = 0;

function freeSlot() {
  const used = new Set([...sessions.values()].map((s) => s.slot));
  for (let i = 0; i < SLOTS; i++) if (!used.has(i)) return i;
  return null;
}

// Returns the session for this event (or null when the payload has no session_id).
function note(p, now = Date.now()) {
  const id = p.session_id;
  if (!id) return null;
  let s = sessions.get(id);
  if (!s) { s = { id, slot: null, events: [] }; sessions.set(id, s); s.slot = freeSlot(); }
  s.last = now;
  s.events.push(now);
  if (p.cwd) s.cwd = p.cwd;
  if (p.transcript_path) s.transcript = p.transcript_path;
  if (typeof p.effort === "string") s.effort = p.effort;   // "low" | "medium" | "high" | "xhigh" | "max"
  if (p.hook_event_name === "UserPromptSubmit") { prompted = id; s.promptAt = now; }
  tick(now);
  return s;
}

const busy = (id) => sessions.get(id)?.events.length ?? 0;
const mostRecent = () => [...sessions.values()].sort((a, b) => b.last - a.last)[0]?.id ?? null;

// Once a second and after every event: drop departed sessions, hand out freed voices, pick the lead.
// Returns true when the lead changed.
function tick(now = Date.now()) {
  for (const [id, s] of sessions) {
    if (now - s.last > GONE_MS) { sessions.delete(id); continue; }
    while (s.events.length && now - s.events[0] > BUSY_WINDOW_MS) s.events.shift();
  }
  for (const s of [...sessions.values()].sort((a, b) => b.last - a.last)) if (s.slot === null) s.slot = freeSlot();
  if (mode === "pinned" && !sessions.has(pinned)) { mode = "follow"; pinned = null; }   // pinned session left

  const before = leadId;
  if (!sessions.has(leadId)) leadId = null;
  if (mode === "pinned") leadId = pinned;
  else if (mode === "follow") leadId = sessions.has(prompted) ? prompted : leadId ?? mostRecent();
  else {
    const top = [...sessions.keys()].sort((a, b) => busy(b) - busy(a))[0] ?? null;
    if (!leadId) leadId = top;
    else if (top !== leadId && busy(top) > busy(leadId)) {
      if (challenger !== top) { challenger = top; challengerSince = now; }
      else if (now - challengerSince >= HYSTERESIS_MS) { leadId = top; challenger = null; }
    } else challenger = null;
  }
  return leadId !== before;
}

function setMode(m, id = null, now = Date.now()) {
  mode = m; pinned = m === "pinned" ? id : null; challenger = null;
  if (m === "busiest") leadId = null;   // re-pick straight away rather than wait out the hysteresis
  tick(now);
}

// Display names: folder name, plus a short id when two sessions share a folder.
function nameOf(s) {
  const base = s.cwd ? path.basename(s.cwd) : "session";
  const dup = [...sessions.values()].some((o) => o !== s && o.cwd === s.cwd);
  return dup ? `${base} ${s.id.slice(0, 4)}` : base;
}

// Band = up to SLOTS-1 other sessions holding a slot, most recently active first, so lead + band never exceeds SLOTS.
const band = () => [...sessions.values()].filter((s) => s.id !== leadId && s.slot !== null).sort((a, b) => b.last - a.last).slice(0, SLOTS - 1);

// Engine voice for a session: 0 = lead, 1..SLOTS = band instrument (stable per session), null = silent.
function voiceOf(id) {
  if (!id || id === leadId) return 0;
  const s = band().find((b) => b.id === id);
  return s ? 1 + s.slot : null;
}

function view() {
  const lead = sessions.get(leadId), b = band();
  return {
    mode, pinned,
    lead: lead ? nameOf(lead) : null,
    band: b.map(nameOf),
    silent: sessions.size - b.length - (lead ? 1 : 0),
    list: [...sessions.values()].map((s) => ({ id: s.id, name: nameOf(s) })),
  };
}

const lead = () => sessions.get(leadId) ?? null;
const folderOf = (id) => { const c = sessions.get(id)?.cwd; return c ? path.basename(c) : null; };
const nameFor = (id) => (sessions.has(id) ? nameOf(sessions.get(id)) : "Claude");
// The session whose file recorded an Esc at that time; null when you have prompted it again since (old news).
const escaped = (file, at) => [...sessions.values()].find((s) => s.transcript === file && at >= (s.promptAt ?? 0))?.id ?? null;

module.exports = { note, tick, setMode, view, lead, voiceOf, folderOf, nameFor, escaped };
