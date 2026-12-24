// The session card's numbers, from a block's log.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs"), os = require("os"), path = require("path");
const { cardData, BARS } = require("../card");
const secs = (n, more = {}) => Array.from({ length: n }, (_, i) => ({ t: i, e: 0.4, x: 0, v: "build", ...(more[i] ?? {}) }));
const h = (...kinds) => ({ h: kinds.map((k) => [k, 0]) });

test("counts what happened, whichever session did it", () => {
  const c = cardData({ start: 5, entries: secs(600, { 0: { l: "cart", p: "lofi" }, 10: { h: [["edit", 0], ["edit", 2]] }, 20: h("commit"), 30: h("win"), 40: h("fail") }) });
  assert.deepEqual([c.project, c.seconds, c.start, c.edits, c.commits, c.wins, c.fails, c.packs], ["cart", 600, 5, 2, 1, 1, 1, ["lofi"]]);
});

test("the project is the one that led longest", () => {
  assert.equal(cardData({ start: 0, entries: secs(100, { 0: { l: "api" }, 20: { l: "cart" } }) }).project, "cart");
});

test("a pass or commit after two recent failures is a breakthrough; after one, or long after, it isn't", () => {
  const breaks = (m, n = 1000) => cardData({ start: 0, entries: secs(n, m) }).breakthroughs;
  assert.equal(breaks({ 10: h("fail"), 50: h("fail"), 100: h("win") }), 1);
  assert.equal(breaks({ 10: h("fail"), 50: h("fail"), 100: h("win"), 110: h("commit") }), 1);
  assert.equal(breaks({ 50: h("fail"), 100: h("win") }), 0);
  assert.equal(breaks({ 10: h("fail"), 20: h("fail"), 900: h("win") }), 0);
});

test("the bars follow the energy, mark the hard stretches and place the commits", () => {
  const c = cardData({ start: 0, entries: secs(BARS * 10).map((s, i) => ({ ...s, e: i < BARS * 5 ? 0.2 : 0.8, x: i < 100 ? 0.5 : 0, ...(i === 105 ? h("commit") : {}) })) });
  assert.equal(c.bars.length, BARS);
  assert.ok(c.bars[0].e < c.bars[BARS - 1].e);
  assert.equal(c.bars[0].hard, true); assert.equal(c.bars[20].hard, false);
  assert.equal(c.bars.findIndex((b) => b.commit), 10);
});

test("a short block still fills every bar, and an empty one gives no card", () => {
  const c = cardData({ start: 0, entries: secs(7) });
  assert.equal(c.bars.length, BARS); assert.ok(c.bars.every((b) => b.e > 0));
  assert.equal(cardData({ start: 0, entries: [] }), null);
});

test("nothing but numbers, times and names reaches the card", () => {
  const c = cardData({ start: 0, entries: secs(60, { 0: { l: "cart", p: "lofi", tr: ["C:/secret/a.jsonl"] } }) });
  assert.ok(!JSON.stringify(c).includes("secret"));
});

test("the logs still on disk are listed with their start times", (t) => {
  const log = require("../sessionlog"), dir = fs.mkdtempSync(path.join(os.tmpdir(), "vibeflo-test-")); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  log.init(dir); const f = log.begin(1e12);
  fs.writeFileSync(path.join(dir, "broken.jsonl"), "{");
  assert.deepEqual(log.starts(), [{ file: f, start: 1e12 }]);
});
