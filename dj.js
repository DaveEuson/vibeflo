// The DJ's choices: which section plays next, and which genre it moves to. No state of its own. Loaded by the engine
// page as a plain script and by main.js as a module.

// Keys follow the mood: sections can say their mode ("minor" darker, "major" brighter). want: the mode the moment
// calls for, or null for any. Packs without modes (or without that mode) pick from all their sections.
// Never the same section twice in a row. heard (a Map of section -> when it last played, any rising number): sections
// that haven't played yet come first; once all have, one of the third that has been away longest.
function pickSection(manifest, want, last, rand = Math.random, heard = null) {
  const all = manifest.sections.map((_, i) => i), fit = want ? all.filter((i) => manifest.sections[i].mode === want) : all;
  const pool = fit.length ? fit : all;
  let cand = pool.length > 1 ? pool.filter((i) => i !== last) : pool;
  if (heard) {
    const fresh = cand.filter((i) => !heard.has(i));
    cand = fresh.length ? fresh : cand.sort((a, b) => heard.get(a) - heard.get(b)).slice(0, Math.ceil(cand.length / 3));
  }
  return cand[Math.floor(rand() * cand.length)];
}

// The genre to move to: near `home`, the one you picked, so the music never drifts away from it. Within one level on
// the dial, or two when nothing closer is installed; the one played longest ago (recent: names, oldest first).
// Extreme focus is picked so that nothing changes: never left, never entered. null: nowhere to go.
const STILL = "extreme focus";
function nextGenre(packs, home, now, recent, rand = Math.random) {
  const level = packs.find((p) => p.name === home)?.level ?? null;
  if (level === null || home === STILL) return null;
  for (const reach of [1, 2]) {
    const near = packs.filter((p) => p.name !== now && p.name !== STILL && p.level !== null && Math.abs(p.level - level) <= reach).map((p) => p.name);
    if (!near.length) continue;
    const oldest = Math.min(...near.map((n) => recent.lastIndexOf(n))), cand = near.filter((n) => recent.lastIndexOf(n) === oldest);
    return cand[Math.floor(rand() * cand.length)];
  }
  return null;
}

if (typeof module !== "undefined") module.exports = { pickSection, nextGenre };
