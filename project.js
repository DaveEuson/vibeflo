// A project's own sound and words: the short motif played before its "needs you" and "done", and how a wait reads.
const RHYTHMS = [[0, 0.5, 1], [0, 0.5, 1.5], [0, 1, 1.5]];   // in 8ths; the cue itself starts two 8ths in

// name: the project's folder name. The same name always gives the same three notes (scale degrees 0-4, so they fit
// every pack's key), never the same note twice in a row. No name: no motif.
function motifOf(name) {
  if (!name) return null;
  let h = 2166136261;   // FNV-1a
  for (const c of String(name).toLowerCase()) h = Math.imul(h ^ c.codePointAt(0), 16777619) >>> 0;
  const take = (n) => { h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0; return (h >>> 8) % n; };
  const a = take(5), b = (a + 1 + take(4)) % 5, c = (b + 1 + take(4)) % 5;
  return { notes: [a, b, c], at: RHYTHMS[take(RHYTHMS.length)] };
}

const waitText = (name, ms) => { const min = Math.floor(ms / 60000); return `${name} needs you${min ? `, ${min} min` : ""}`; };

module.exports = { motifOf, waitText };
