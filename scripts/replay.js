// Replays a work session through the mood model and prints what the music would do, second by second, with no audio.
// For tuning mood.js by reading numbers instead of waiting for a real session.
//
//   node scripts/replay.js                      every built-in scenario
//   node scripts/replay.js spiral               one scenario (smooth | spiral | flake | search | dig | shells | think | quick)
//   node scripts/replay.js latest               your newest recorded session (or a path to a .jsonl block)
//   node scripts/replay.js spiral --vs old.js   side by side with another mood.js (e.g. `git show HEAD:mood.js > old.js`)
//   node scripts/replay.js --check              assert the behaviours below still hold (npm run mood:check)
//   --every N   seconds per row (default 10)
//
// A recorded block holds only the sounds that played, so replaying it rebuilds the events approximately: commands
// that finished quickly were silent and are missing, and the model/effort and token rate aren't recorded.
const fs = require("fs");
const os = require("os");
const path = require("path");

const mine = path.join(__dirname, "..", "mood.js");   // the model under test
const T0 = 1e12;   // arbitrary fake clock start, ms
const rep = (t0, kind, n, gap) => Array.from({ length: n }, (_, i) => [t0 + i * gap, kind]);

// [seconds, kind]: prompt | read | edit | run | fail | test | commit | perm | stop | key
const SCENARIOS = {
  smooth: [[0, "prompt"], ...rep(3, "read", 3, 3), ...rep(14, "edit", 6, 8), [64, "test"], [72, "commit"], [84, "stop"]],
  // five red test runs with a fix between each, then green
  spiral: [[0, "prompt"], ...rep(3, "read", 2, 3), ...rep(10, "edit", 3, 6),
    ...[0, 1, 2, 3, 4].flatMap((i) => [[34 + i * 40, "fail"], [38 + i * 40, "read"], [42 + i * 40, "edit"], [47 + i * 40, "edit"]]),
    [234, "test"], [244, "commit"], [256, "stop"]],
  // one red run and a quick fix: should not count as a struggle
  flake: [[0, "prompt"], ...rep(4, "edit", 4, 6), [30, "fail"], [36, "edit"], [44, "test"], [56, "stop"]],
  // twelve reads and no edit: looking around
  search: [[0, "prompt"], ...rep(3, "read", 14, 4), [70, "edit"], [76, "edit"], [90, "stop"]],
  // hard work, then ten reads and no edit: the beat should drop out, and return with the next edit
  dig: [[0, "prompt"], ...rep(3, "edit", 12, 5), ...rep(70, "read", 10, 4), [115, "edit"], [120, "edit"], [135, "stop"]],
  // a session that works through the shell (PowerShell edits, builds): no Edit calls at all
  shells: [[0, "prompt"], ...rep(4, "run", 24, 4), [110, "test"], [120, "stop"]],
  // a long think: Claude is working but nothing arrives for a while
  think: [[0, "prompt"], [60, "read"], [150, "edit"], [156, "edit"], [180, "stop"]],
  // a burst of quick commands (each done inside the 1.5 s grace window, so none plays a sound): a stress test, a script
  quick: [[0, "prompt"], ...rep(3, "quick", 30, 3), [100, "stop"]],
};

const bash = (command) => ({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command } });
const post = (command, ev = "PostToolUse") => ({ hook_event_name: ev, tool_name: "Bash", tool_input: { command } });
const PAYLOADS = {
  prompt: () => [{ hook_event_name: "UserPromptSubmit" }],
  read: () => [{ hook_event_name: "PreToolUse", tool_name: "Read" }],
  edit: () => [{ hook_event_name: "PreToolUse", tool_name: "Edit" }],
  run: () => [bash("ls")],
  fail: () => [bash("npm test"), post("npm test", "PostToolUseFailure")],
  test: () => [bash("npm test"), post("npm test")],
  commit: () => [bash("git commit -m x"), post("git commit -m x")],
  perm: () => [{ hook_event_name: "Notification", notification_type: "permission_prompt" }],
  stop: () => [{ hook_event_name: "Stop" }],
};

// A recorded block back into events: [seconds, kind, isLead], plus what the music did then.
const HIT = { edit: "edit", read: "read", bash: "run", win: "test", commit: "commit", fail: "fail", permission: "perm", stop: "stop" };
function fromLog(file) {
  const lines = fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const events = [], was = new Map();
  for (const e of lines.slice(1)) {
    was.set(e.t, e);
    for (let i = 0; i < (e.k || 0); i++) events.push([e.t, "key"]);
    for (const [kind, voice] of e.h || []) if (HIT[kind]) events.push([e.t, HIT[kind], voice === 0]);
  }
  return { events, was };
}

// Runs one mood module over the events; returns one row per second.
function run(modPath, events, end) {
  const id = require.resolve(modPath);
  delete require.cache[id];
  const mood = require(id);
  const byT = new Map();
  for (const ev of events) (byT.get(ev[0]) ?? byT.set(ev[0], []).get(ev[0])).push(ev);
  const rows = [];
  for (let t = 0; t <= end; t++) {
    const now = T0 + t * 1000, hits = [];
    for (const [, kind, lead = true] of byT.get(t) ?? []) {
      hits.push(kind);
      if (kind === "key") { mood.input(now); continue; }
      if (kind === "quick") { mood.quickShell?.(lead, now); mood.onHook({ session_id: "s", ...post("ls") }, lead, now); continue; }   // as main.js does: the start was silent
      for (const p of PAYLOADS[kind]()) mood.onHook({ session_id: "s", ...p }, lead, now);
    }
    mood.tick(now);
    const s = mood.snapshot();
    rows.push({ t, hits, e: s.energy, x: s.tension, v: s.active ? s.vibe : "-", why: mood.explain?.(now) });
  }
  return rows;
}

const f = (n) => n.toFixed(2).padStart(4);
const cell = (r) => `${f(r.e)} ${f(r.x)} ${r.v.padEnd(7)}`;
function print(name, a, b, every, was) {
  console.log(`\n== ${name}${b ? "   (left: this mood.js, right: --vs)" : ""}`);
  console.log(`${"t".padStart(4)}  ${"energy tens vibe".padEnd(20)}${b ? "  " + "energy tens vibe".padEnd(20) : ""}  ${was ? "was (recorded)".padEnd(22) : "why".padEnd(33)}events`);
  for (let i = 0; i < a.length; i += every) {
    const win = a.slice(i, i + every), hits = win.flatMap((r) => r.hits);
    const r = win[win.length - 1], w = was && [...Array(every).keys()].map((k) => was.get(a[i].t + every - 1 - k)).find(Boolean);
    const why = r.why ? `streak ${r.why.streak} pace ${r.why.pace.toFixed(2)} ${r.why.searching ? "search" : "      "} rel ${r.why.relief.toFixed(2)}` : "";
    const tail = was ? (w ? `${f(w.e)} ${f(w.x)} ${(w.v || "").padEnd(7)}` : "(idle)".padEnd(20)) : why.padEnd(31);
    console.log(`${String(r.t).padStart(4)}  ${cell(r)}${b ? "  " + cell(b[i + win.length - 1]) : ""}  ${tail}  ${hits.join(" ")}`);
  }
}

// What the scenarios are there to prove. Each returns an error string, or nothing.
const CHECKS = {
  "a streak keeps the music dark between failures": () => { const r = run(mine, SCENARIOS.spiral, 260); return r[134].x < 0.3 && `tension ${r[134].x} at 134 s, after the third failure`; },
  "a pass after a struggle lifts the energy": () => { const r = run(mine, SCENARIOS.spiral, 260); return r[239].e - r[233].e < 0.2 && `energy ${r[233].e} -> ${r[239].e}`; },
  "one flaky failure is not a struggle": () => { const r = run(mine, SCENARIOS.flake, 120); return r.some((x) => x.why.streak > 1 || x.why.relief > 0) && "streak or relief on a single failure"; },
  "reads with no edit count as searching": () => !run(mine, SCENARIOS.search, 80).some((x) => x.why.searching) && "never searching",
  "searching drops the beat, the next edit brings it back": () => { const r = run(mine, SCENARIOS.dig, 140); return !(r[99].v === "build" && r[109].v === "explore" && r[125].v === "build") && `vibes ${r[99].v}, ${r[109].v}, ${r[125].v} at 99, 109, 125 s`; },
  "a session that only runs commands still builds": () => { const r = run(mine, SCENARIOS.shells, 100); return r[60].e < 0.5 && `energy ${r[60].e} at 60 s`; },
  "quick commands count toward pace, without tension": () => { const r = run(mine, SCENARIOS.quick, 110); return (r[60].why.pace < 0.5 || r[60].x > 0.1) && `pace ${r[60].why.pace}, tension ${r[60].x} at 60 s`; },
  "only running the tests or committing is a win": () => {
    const want = {
      win: ["npm test", "cd app && pnpm run test:unit", "npx vitest run", "CI=1 yarn jest --ci", "./node_modules/.bin/jest", "uv run pytest -q", "python -m pytest tests", "cargo test | tail -5", "./gradlew clean test", "docker compose run --rm app pytest"],
      commit: ["git commit -m x", "git add -A && git commit -m \"fix; test\"", "git -C ../lib commit --amend --no-edit", "git -c user.name=x commit -m y"],
      null: ["pip install pytest", "cat jest.config.js", "npm install -D vitest", "grep -r vitest src", "git log --grep=commit", "git show --stat # last commit", "git commit-tree abc", "echo npm test", "ls"],
    };
    const { hitFor } = require(mine), got = (c) => String(hitFor(post(c)));
    const bad = Object.entries(want).flatMap(([hit, cmds]) => cmds.filter((c) => got(c) !== hit).map((c) => `"${c}" -> ${got(c)}, not ${hit}`));
    return bad.length && bad.join("; ");
  },
};
function check() {
  let bad = 0;
  for (const [name, fn] of Object.entries(CHECKS)) { const err = fn(); console.log(`${err ? "FAIL" : "ok  "}  ${name}${err ? `: ${err}` : ""}`); if (err) bad++; }
  process.exit(bad ? 1 : 0);
}

module.exports = { run, fromLog, SCENARIOS };
if (require.main === module) {
  const args = process.argv.slice(2);
  const opt = (k) => { const i = args.indexOf(k); return i < 0 ? null : args.splice(i, 2)[1]; };
  const vs = opt("--vs"), every = +(opt("--every") || 10);
  if (args.includes("--check")) check();
  const target = args[0];
  const other = vs && path.resolve(vs);

  if (target === "latest" || (target && fs.existsSync(target))) {
    let file = target;
    if (target === "latest") {
      const dir = path.join(process.env.APPDATA || path.join(os.homedir(), ".config"), "vibetunes", "sessions");
      file = fs.readdirSync(dir).filter((x) => x.endsWith(".jsonl")).sort().pop();
      if (!file) { console.error(`no recorded sessions in ${dir}`); process.exit(1); }
      file = path.join(dir, file);
    }
    const { events, was } = fromLog(file);
    const end = Math.max(0, ...events.map((e) => e[0])) + 60;
    print(path.basename(file), run(mine, events, end), other && run(other, events, end), every, was);
  } else {
    const names = target ? [target] : Object.keys(SCENARIOS);
    for (const n of names) {
      if (!SCENARIOS[n]) { console.error(`unknown scenario "${n}". Try: ${Object.keys(SCENARIOS).join(", ")}, latest, or a .jsonl path`); process.exit(1); }
      const end = Math.max(...SCENARIOS[n].map((e) => e[0])) + 150;
      print(n, run(mine, SCENARIOS[n], end), other && run(other, SCENARIOS[n], end), every);
    }
  }
}
