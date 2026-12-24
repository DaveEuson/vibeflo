// The session card: what a block's log says, as numbers for the picture the gallery draws. Counts, times, the project's
// folder name and the packs that played; never prompts, commands, file names or paths.
const BARS = 72;
const STREAK_S = 300;   // like mood.js: failures this recent make the next pass a breakthrough

function cardData({ start, entries }) {
  const T = entries.length;   // one entry per second of music
  if (!T) return null;
  const n = { edit: 0, commit: 0, win: 0, fail: 0 }, led = {}, packs = [];
  const bars = Array.from({ length: BARS }, () => ({ e: 0, x: 0, n: 0, commit: false, breakthrough: false }));
  let lead = null, fails = [], breakthroughs = 0;
  entries.forEach((s, i) => {
    if (s.l) lead = s.l;
    if (lead) led[lead] = (led[lead] || 0) + 1;
    if (s.p && !packs.includes(s.p)) packs.push(s.p);
    const b = bars[Math.floor(i * BARS / T)];
    b.e += s.e; b.x += s.x || 0; b.n++;
    for (const [k] of s.h || []) {
      if (k in n) n[k]++;
      if (k === "fail") fails.push(i);
      if (k === "commit") b.commit = true;
      if (k === "win" || k === "commit") {
        if (fails.filter((f) => i - f < STREAK_S).length >= 2) { breakthroughs++; b.breakthrough = true; }
        fails = [];
      }
    }
  });
  let last = { e: entries[0].e, x: 0 };   // under a second per bar: a bar with nothing in it repeats the one before
  const out = bars.map((b) => {
    if (b.n) last = { e: b.e / b.n, x: b.x / b.n };
    return { e: +last.e.toFixed(3), hard: last.x >= 0.25, commit: b.commit, breakthrough: b.breakthrough };
  });
  return { project: Object.entries(led).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "session", start, seconds: T, packs,
    edits: n.edit, commits: n.commit, wins: n.win, fails: n.fail, breakthroughs, bars: out };
}

module.exports = { cardData, BARS };
