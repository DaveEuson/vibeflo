// The DJ: which section plays next, and which genre it moves to.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { pickSection, nextGenre } = require("../dj");

const seeded = (s) => () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
const pack = { sections: Array.from({ length: 12 }, (_, i) => ({ mode: i < 8 ? "minor" : "major" })) };
function play(n, want, rand) {
  const heard = new Map(), out = [];
  for (let k = 0, last = -1; k < n; k++) { last = pickSection(pack, want, last, rand, heard); heard.set(last, k); out.push(last); }
  return out;
}

test("every section plays before any comes back", () => {
  for (let s = 1; s <= 50; s++) assert.equal(new Set(play(12, null, seeded(s))).size, 12);
});

test("after that, a section stays away for at least eight others", () => {
  for (let s = 1; s <= 50; s++) {
    const at = {};
    play(300, null, seeded(s)).forEach((i, k) => { if (i in at) assert.ok(k - at[i] >= 8, `section ${i} back after ${k - at[i]}`); at[i] = k; });
  }
});

test("later passes come in a different order", () => {
  const p = play(24, null, seeded(7));
  assert.notDeepEqual(p.slice(0, 12), p.slice(12));
});

test("the mood still picks the key, and never the same section twice running", () => {
  const p = play(60, "major", seeded(3));
  assert.ok(p.every((i) => i >= 8));
  assert.ok(p.every((i, k) => i !== p[k - 1]));
  assert.equal(new Set(p.slice(0, 4)).size, 4);
});

test("a pack with one section, and a song's own picks, still work", () => {
  assert.equal(pickSection({ sections: [{}] }, "minor", 0, Math.random, new Map([[0, 1]])), 0);
  assert.ok(pickSection(pack, "major", 9, seeded(1)) >= 8);
});

const dial = [["extreme focus", -4], ["ambient", -3], ["jazz", -2], ["lofi", -1], ["boom bap", -1], ["botanica", 0], ["house", 0], ["bass", 1], ["techno", 2], ["liquid", 2], ["dnb", 3], ["mine", null]]
  .map(([name, level]) => ({ name, level }));
const only = (...names) => dial.filter((p) => names.includes(p.name));

test("the DJ stays within a step of the genre you picked, however long it plays", () => {
  let now = "lofi"; const recent = ["lofi"], seen = new Set();
  for (let k = 0; k < 200; k++) {
    const p = nextGenre(dial, "lofi", now, recent, seeded(k + 1));
    assert.notEqual(p, now);
    seen.add(p); recent.push(now = p);
  }
  assert.deepEqual([...seen].sort(), ["boom bap", "botanica", "house", "jazz", "lofi"]);
});

test("the genre it hasn't played for longest comes next", () => {
  assert.equal(nextGenre(dial, "dnb", "liquid", ["dnb", "techno", "liquid"], Math.random), "dnb");
});

test("with few genres installed it reaches two steps, never further", () => {
  assert.equal(nextGenre(only("lofi", "ambient", "dnb"), "lofi", "lofi", [], Math.random), "ambient");
  assert.equal(nextGenre(only("lofi", "ambient", "dnb"), "dnb", "dnb", [], Math.random), null);
});

test("a genre off the dial stays put", () => {
  assert.equal(nextGenre(dial, "mine", "mine", [], Math.random), null);
});

test("extreme focus is left alone: the DJ neither leaves it nor drops into it", () => {
  assert.equal(nextGenre(dial, "extreme focus", "extreme focus", [], Math.random), null);
  assert.notEqual(nextGenre(only("extreme focus", "ambient", "jazz"), "ambient", "ambient", ["jazz"], Math.random), "extreme focus");
});
