// Lyrics from the session's own words: your prompts and Claude's replies, read from the Claude Code transcripts
// only while a song is being made. Code, tool output, paths, links, numbers and token-like strings never become
// words. Nothing here is logged or kept; only the finished lyrics are (in the song's tags and notes, and the last song's
// in settings so its FL export can sing them too, until lyrics are switched off).
// Local by default: a chant built from the words. Optional: Claude writes real verses from the key words.
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");

const STOP = new Set(`a about above after again against all am an and any are aren't as at be because been before being below
between both but by can can't cannot could couldn't did didn't do does doesn't doing don't down during each few for from further
had hadn't has hasn't have haven't having he he'd he'll he's her here here's hers herself him himself his how how's i i'd i'll i'm
i've if in into is isn't it it's its itself let's me more most my myself no nor not of off on once only or other ought our ours
ourselves out over own same she she'd she'll she's should shouldn't so some such than that that's the their theirs them themselves
then there there's these they they'd they'll they're they've this those through to too under until up very was wasn't we we'd
we'll we're we've were weren't what what's when when's where where's which while who who's whom why why's with won't would
wouldn't you you'd you'll you're you've your yours yourself yourselves
just like also now really actually okay yes yeah sure please thanks thank let get got gets make makes made need needs want wants
use used uses using way thing things one still will maybe might much many well even back see look looks going goes go done new
old first next last right instead already every via etc ok file files line lines code function call calls run runs test tests
change changes add added adds set sets put take takes give gives say says said know think try tried keep kept true false null
should shall must per lot bit able there's whether either neither since though although else yet`.split(/\s+/));

const NUM = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const NAME = { intro: "Intro", explore: "Verse", winding: "Winding down", flow: "Build", struggle: "Struggle", breakthrough: "Drop", outro: "Outro" };
// A build carries the chorus every other time (and always the last one); the rest are verses about that stretch.
const nameOf = (s) => (s.chorus && s.role === "flow" ? "Chorus" : NAME[s.role] ?? "Verse");
const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;

// Prose only: code blocks, inline code, tags (system notes, pasted content, command output) and table rows go.
const prose = (s) => humanLines(s).replace(/```[\s\S]*?(```|$)/g, "\n").replace(/`[^`\n]*`/g, " ").replace(/<([\w-]+)[^>]*>[\s\S]*?<\/\1>/g, "\n")
  .replace(/<[^>]*>/g, " ").replace(/^\s*\|.*$/gm, "").replace(/\[[^\]\n]*\]/g, " ")
  .replace(/\b[A-Za-z]:[\\/][^\n"'`]*/g, " ").replace(/(?:~|\.{1,2})?\/[\w.-]+(?:\/[\w. -]+)+/g, " ");   // paths, even ones with spaces in them
// Pasted logs and machine output aren't your words: drop any line that's mostly symbols and digits, or carries
// several of : ( ) [ ] { } = / | (e.g. "audio outputs: Speakers (2- M-Audio...) (08bb:29c0)", "[engine] ...", JSON).
const humanLines = (s) => s.split("\n").filter((l) => {
  const t = l.trim();
  if (!t) return true;
  const plain = (t.match(/[A-Za-z\s.,!?'’-]/g) || []).length / t.length, marks = (t.match(/[:()[\]{}=\/|]/g) || []).length;
  return plain >= 0.92 && marks < 3 && !/^(hook|mood|\[|PS [A-Z]:|>|\$)/.test(t);
}).join("\n");
const DANGLING = new Set("a an the and or but of to in on at for with from by is are was my your our its".split(" "));   // a phrase cut mid-sentence

// A word is plain letters (one apostrophe allowed), 1-14 long, no inner capitals unless shouted. Anything with a
// digit, slash, dot, underscore, @, = or hyphen inside (paths, links, identifiers, keys) breaks the phrase instead.
function wordOf(tok) {
  const core = tok.replace(/^[("'*_\[“‘]+|[)"'*_\].,!?;:”’]+$/g, "");
  if (!/^[A-Za-z]+(?:'[a-z]+)?$/.test(core) || core.length > 14) return null;
  if (/[a-z][A-Z]/.test(core) && core !== core.toUpperCase()) return null;   // camelCase
  return core.toLowerCase();
}

// One pass: content words and short phrases (2-5 words that hold at least one content word).
function analyse(text) {
  const words = [], phrases = [];
  let cur = [];
  const flush = () => {
    while (cur.length && DANGLING.has(cur.at(-1))) cur.pop();
    while (cur.length && DANGLING.has(cur[0])) cur.shift();
    if (cur.length >= 2 && cur.length <= 5 && cur.some(isContent)) phrases.push(cur.join(" ")); cur = []; };
  for (const tok of prose(text).split(/\s+/)) {
    if (!tok) continue;
    const w = wordOf(tok);
    if (!w) { flush(); continue; }
    cur.push(w);
    if (isContent(w)) words.push(w);
    if (/[.!?;:,]["')”’]*$/.test(tok)) flush();
  }
  flush();
  return { words, phrases };
}
const isContent = (w) => w.length >= 3 && !STOP.has(w) && /[aeiouy]/.test(w);

// The text of every prompt and reply in [from, to] (ms), from all of a block's transcripts.
function readMessages(files, from, to) {
  const out = [], seen = new Set();
  for (const f of files) {
    let data;
    try { data = fs.readFileSync(f, "utf8"); } catch { continue; }
    for (const line of data.split("\n")) {
      const ts = /"timestamp":"([^"]+)"/.exec(line);
      if (!ts || !/"type":"(user|assistant)"/.test(line)) continue;
      const t = Date.parse(ts[1]);
      if (!(t >= from && t <= to)) continue;
      let o; try { o = JSON.parse(line); } catch { continue; }
      if (o.isSidechain || o.isMeta || o.isCompactSummary || (o.type !== "user" && o.type !== "assistant")) continue;   // subagents and system notes aren't your words
      const c = o.message?.content, user = o.type === "user";
      const blocks = typeof c === "string" ? [{ type: "text", text: c }] : Array.isArray(c) ? c : [];
      if (user && blocks.some((b) => b.type === "tool_result")) continue;   // tool output, not you
      for (const b of blocks) {
        if (b.type !== "text" || typeof b.text !== "string") continue;
        const key = `${o.message?.id ?? o.uuid}:${b.text.length}:${b.text.slice(0, 40)}`;   // a reply is written once per streamed copy
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ t, user, text: b.text });
      }
    }
  }
  return out;
}

const count = (arr, wt = 1, into = new Map()) => { for (const x of arr) into.set(x, (into.get(x) || 0) + wt); return into; };
const top = (m, n, skip = new Set()) => [...m].filter(([k]) => !skip.has(k)).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k]) => k);

// Words per section of the song. sections: [{ role, from, to, at, len, fails }] where from/to are active seconds
// of the block (the song plan's cuts); times: each active second's block time (s); start: the block's start (ms).
function gather({ files, start, times, sections }) {
  const T = times.length, msgs = readMessages(files, start, start + ((times[T - 1] ?? 0) + 120) * 1000);
  const idxOf = (t) => {   // active second at block time t (s): how many active seconds came before it
    let lo = 0, hi = T;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (times[mid] <= t) lo = mid + 1; else hi = mid; }
    return Math.max(0, Math.min(T - 1, lo - 1));
  };
  const story = sections.filter((s) => s.role !== "outro");
  const per = story.map(() => ({ words: new Map(), phrases: new Map(), mine: new Map() }));
  const all = new Map(), mine = new Map();
  for (const m of msgs) {
    const i = idxOf((m.t - start) / 1000), k = Math.max(0, story.findIndex((s) => i >= s.from && i < s.to));
    const { words, phrases } = analyse(m.text), wt = m.user ? 3 : 1;   // your words count triple
    count(words, wt, per[k].words); count(words, wt, all);
    count(phrases, 1, per[k].phrases);
    if (m.user) { count(phrases, 1, per[k].mine); count(phrases, 1, mine); }
  }
  // Distinct words per section: frequent there, rare elsewhere. Hooks: the words repeated most overall.
  const df = new Map();
  for (const p of per) for (const w of p.words.keys()) df.set(w, (df.get(w) || 0) + 1);
  const hooks = top(all, 3), skip = new Set(hooks.slice(0, 2));
  const fill = top(all, 12, skip);
  const chorus = top(new Map([...mine].filter(([, n]) => n >= 2)), 1)[0] ?? (hooks.length >= 2 ? `${hooks[0]} and ${hooks[1]}` : hooks[0] ?? "here we go");
  return {
    hooks, chorus, messages: msgs.length,
    sections: story.map((s, k) => {
      const score = new Map([...per[k].words].map(([w, n]) => [w, n * Math.log(1 + story.length / df.get(w))]));
      return { ...s, words: top(score, 6, skip), fill, phrase: top(per[k].mine, 1)[0] ?? null, phrases: top(per[k].mine, 3) };
    }),
  };
}

function seeded(seed) {   // mulberry32: the same song gets the same lyrics
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Local lyrics: lines shaped by the section's role, filled with that stretch's own words.
const LINES = {
// Your own phrases first (what you actually said in that stretch); words only fill the gaps. No invented verses.
  intro: (x) => [x.project, x.p(0) ?? `${x.w(0)} and ${x.w(1)}`],
  explore: (x) => [x.p(0) ?? `${x.w(0)}, ${x.w(1)}`, x.p(1) ?? `${x.w(2)}, ${x.w(3)}`],
  winding: (x) => [x.p(0) ?? `${x.w(0)}, slower now`, "nearly there"],
  flow: (x) => (x.hasChorus ? [x.p(0) ?? `${x.w(0)} into ${x.w(1)}`, x.chorus, x.p(1) ?? `${x.w(2)}, ${x.w(3)}`, x.chorus]
    : [x.p(0) ?? `${x.w(0)} into ${x.w(1)}`, x.p(1) ?? `${x.w(2)}, ${x.w(3)}`]),
  struggle: (x) => { const p = x.p(0) ?? "round and round"; return [p, p, x.fails >= 2 ? `${NUM[x.fails] ?? "so many"} fails and counting` : "one more time", "one more time"]; },
  breakthrough: (x) => [x.chorus, x.chorus, "tests pass", x.chorus].map((l) => `${l.toUpperCase()}!`),
  outro: (x) => [x.chorus, x.commits ? "shipped it, let it ring" : "let it ring"],
};
// Each genre sings differently: ambient drifts on a few vague words, house loops one line, bass shouts short and
// repeats, drum & bass chops words like an MC. Lo-fi (and any pack not listed) tells the story plainly.
const cut = (l, n) => {   // the first n words, never ending on "the" / "at"
  const w = l.replace(/[.!?,;:]+$/, "").split(/\s+/).slice(0, n);
  while (w.length > 1 && DANGLING.has(w.at(-1).toLowerCase())) w.pop();
  return w.join(" ");
};
const STYLE = {
  ambient: { lines: 2, rate: -3, brief: "ambient: very few words, vague and dreamy, lots of space; 2 lines of 3-5 syllables, lowercase",
    shape: (b, x) => [`${cut(b[0], 2)}...`, `${x.w(1)}, ${x.w(2)}`].map((l) => l.toLowerCase()) },
  lofi: { lines: 4, rate: -1, brief: "lo-fi: mellow, plain, conversational, tells what happened; 4 lines of 6-8 syllables", shape: (b) => b },
  house: { lines: 4, rate: 0, brief: "house: vague and uplifting, one line looped; 4 lines of 5-7 syllables where lines 1 and 3 are the same and 2 and 4 are the same",
    shape: (b) => [b[0], "house music", b[1], "house music"] },   // your line, answered by the genre's own call
  bass: { lines: 4, rate: 1, brief: "bass music: short hype shouts of 2-4 syllables, in capitals, heavy repetition; 4 lines",
    shape: (b) => { const s = b.map((l) => `${cut(l, 3).toUpperCase()}!`); return [s[0], s[0], s[2], s[2]]; } },
  liquid: { lines: 4, rate: 0, brief: "liquid drum & bass: soulful, smooth and a little melancholy, long rolling phrases; 4 lines of 7-10 syllables", shape: (b) => b },
  dnb: { lines: 4, rate: 3, brief: "drum & bass: fast MC flow, rhythmic, chopped repeats (\"build, build, build the stems\"); 4 lines of 8-11 syllables",
    shape: (b) => { const mc = (l) => { const w = cut(l, 1); return `${w}, ${w}, ${l}`; }; return [mc(b[0]), b[1], mc(b[2]), b[3]]; } },
  jazz: { lines: 4, rate: -1, brief: "jazz: a cool lounge singer, warm and a little playful, conversational, the odd scat answer; 4 lines of 6-9 syllables",
    shape: (b) => [b[0], b[1], b[2], "doo be doo, " + cut(b[3], 4)] },   // the last line gets a scat lead-in
};
// Drops: each genre's stock phrases, the things a DJ or MC throws in. Live chops use them between your words (house
// leans on them hardest), and Claude is asked to weave them into a set's lyrics. rate: how often a live chop is a drop.
const DROPS = {
  ambient: { rate: 0.2, words: ["breathe", "drift away", "slow it down"] },
  lofi: { rate: 0.25, words: ["late night", "take it easy", "lofi", "slow down"] },
  house: { rate: 0.55, words: ["house music", "house music", "house music", "feel it", "move your body", "all night", "deeper"] },
  bass: { rate: 0.35, words: ["here it comes", "heavy", "bass", "drop it"] },
  liquid: { rate: 0.3, words: ["liquid", "rollers", "smooth", "drum and bass"] },
  dnb: { rate: 0.4, words: ["drum and bass", "rewind", "selecta", "come again", "big up"] },
  jazz: { rate: 0.25, words: ["oh yeah", "smooth", "swing it", "doo be doo", "cool", "one more time"] },
};
const dropRateOf = (pack) => DROPS[pack]?.rate ?? 0;
const dropOf = (pack) => { const d = DROPS[pack]?.words; return d ? d[Math.floor(Math.random() * d.length)] : null; };
for (const [pack, st] of Object.entries(STYLE)) if (DROPS[pack]) st.brief += `; weave in the genre's stock phrases where they fit (${[...new Set(DROPS[pack].words)].map((w) => `"${w}"`).join(", ")})`;
STYLE.house.brief += '; "house music" should come round again and again';

const styleOf = (s) => STYLE[s.pack] ?? STYLE.lofi;

function localLyrics(g, { project, seed, commits, outro }) {
  const rnd = seeded(seed), chorus = g.chorus.replace(/[.!?,;:]+$/, "");
  const parts = [...g.sections, outro].map((s, k) => {
    const fill = s.fill ?? g.sections[0]?.fill ?? [], turn = (k * 3) % Math.max(1, fill.length);   // quiet stretches borrow different session words
    const pool = [...s.words ?? [], ...fill.slice(turn), ...fill.slice(0, turn)].filter((w, i, a) => a.indexOf(w) === i);
    const x = { project, chorus, commits, hooks: g.hooks, fails: s.fails, role: s.role, hasChorus: !!s.chorus,
      w: (i) => pool[i % Math.max(1, pool.length)] ?? project.toLowerCase(), alt: (a, b) => (rnd() < 0.5 ? a : b),
      p: (i) => s.phrases?.[i] ?? null };   // your own words from this stretch
    const base = LINES[s.role]?.(x) ?? LINES.explore(x), four = [0, 1, 2, 3].map((i) => base[i % base.length]);   // genre shapes read four lines
    const lines = s.pack in STYLE && !["lofi", "liquid"].includes(s.pack) ? styleOf(s).shape(four, x) : base;
    return { at: s.at, len: s.len, pack: s.pack, name: nameOf(s), lines };
  });
  return parts;
}

// Claude-written lyrics: the key words, your short phrases and the story go to the `claude` command (no tools,
// no settings, no saved session); verses come back as JSON. Any failure falls back to the local lyrics.
const HAPPENED = { intro: "getting started", explore: "looking around, reading, figuring it out", winding: "slowing down, tidying up",
  flow: "building fast, in the zone", struggle: "things kept failing", breakthrough: "it finally worked", outro: "done, letting it settle" };
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
function claudeLyrics(g, { project, commits, outro, cwd }) {
  const sections = [...g.sections, outro];
  const brief = sections.map((s, i) => {
    const facts = [s.edits && plural(s.edits, "edit"), s.reads && plural(s.reads, "file read"), s.fails && plural(s.fails, "failure"),
      s.wins && plural(s.wins, "passing test run"), s.commits && plural(s.commits, "commit")].filter(Boolean).join(", ");
    return `${i + 1}. ${nameOf(s)}: ${HAPPENED[s.role] ?? "working"}${facts ? ` (${facts})` : ""}${s.role === "outro" && commits ? " (the work was committed)" : ""}.` +
      ` Style: ${styleOf(s).brief}.` + (s.phrases?.length ? ` The coder said: ${s.phrases.map((p) => `"${p}"`).join(", ")}.` : "") +
      (s.words?.length ? ` Key words: ${s.words.join(", ")}.` : "");
  }).join("\n");
  const prompt = `You're writing the lyrics for a song that tells the story of one coding session on "${project}". The listener is the coder, so it should feel like their session, in their words.

The song, section by section, in order (the genre changes where the coder changed level):
${brief}

Words the coder repeated most: ${g.hooks.join(", ") || "none"}. Their most repeated phrase: "${g.chorus}".

How to write it:
- First write a 4-line chorus built on the coder's most repeated words or phrase. It should be catchy and singable. Every Chorus section is that chorus word for word, and the Drop is the chorus in capitals. Build sections are verses about what happened, leading into it.
- The other sections tell what happened in that stretch, in order, with the coder's own phrases and key words. Concrete and specific, never generic.
- Rhyme within each section (AABB or ABAB), and keep each line to its section's syllable count so it sits on the beat.
- Struggle sections are short and repetitive. The outro winds down.
- Don't use filler like "session", "code", "coding", "music", "song", "journey", "vibe" or "digital" unless the coder said it.
- No file names, paths, numbers, people's names or anything that looks like a secret.

Reply with JSON only, no other text: {"chorus": ["line", "line", "line", "line"], "sections": [["line", ...], ...]} with exactly ${sections.length} section arrays, in order.`;
  return askClaude(prompt, { cwd, model: "opus", timeout: 180000 }).then((out) => {
    try {
      const j = JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1));
      if (!Array.isArray(j.sections) || j.sections.length !== sections.length) throw new Error("wrong number of sections");
      return sections.map((s, i) => {
        const lines = (Array.isArray(j.sections[i]) ? j.sections[i] : []).filter((l) => typeof l === "string" && l.trim()).slice(0, 8).map((l) => l.trim().slice(0, 80));
        if (!lines.length) throw new Error(`section ${i + 1} is empty`);
        return { at: s.at, len: s.len, pack: s.pack, name: nameOf(s), lines };
      });
    } catch (e) { throw new Error(`unreadable reply (${e instanceof SyntaxError ? "not JSON" : e.message})`); }   // a parse error quotes the reply: keep it out of the log
  });
}

// The `claude` command with no tools, no user settings (so no hooks) and no saved session; the prompt goes in on stdin.
// On Windows an npm install is claude.cmd, which only runs through the shell: then the (fixed) arguments are quoted here.
function claudeCommand() {
  if (process.platform !== "win32") return null;
  for (const dir of (process.env.PATH ?? "").split(";").filter(Boolean)) {
    if (fs.existsSync(path.join(dir, "claude.exe"))) return null;
    if (fs.existsSync(path.join(dir, "claude.cmd"))) return path.join(dir, "claude.cmd");
  }
  return null;
}
function askClaude(prompt, { cwd, model, timeout }) {
  return new Promise((resolve, reject) => {
    const args = ["-p", "--tools", "", "--setting-sources", "project", "--no-session-persistence", "--model", model], cmd = claudeCommand();
    const child = execFile(cmd ? `"${cmd}"` : "claude", cmd ? args.map((a) => `"${a}"`) : args,
      { cwd, timeout, windowsHide: true, maxBuffer: 1 << 20, shell: !!cmd }, (err, out) => {
        if (err) return reject(new Error(err.killed ? "timed out" : err.code === "ENOENT" ? "claude command not found" : err.message.split("\n")[0]));
        resolve(out);
      });
    child.stdin.end(prompt);
  });
}

// Live call and response: one short line, sung as a chop, that sums up your prompt (the call) or Claude's reply (the
// response), so the pair reads like a verse. Claude writes it when "Claude writes the lyrics" is on; otherwise it's
// the message's first plain sentence, cut short. Read in memory only; never logged.
const plainLine = (l, max) => {
  const toks = l.replace(/["“”]/g, "").trim().split(/\s+/).filter(Boolean);
  if (toks.length < 2 || toks.some((t) => !wordOf(t))) return null;   // a path, number or identifier: not singable
  const line = cut(toks.join(" ").replace(/[.!?;:]+(\s|$)/g, "$1").trim(), max);   // commas stay: the voice breathes there
  return line.split(" ").some((w) => isContent(w.toLowerCase())) ? line : null;
};
function localLine(text, user) {
  const max = user ? 7 : 8, sentences = prose(text).split(/(?<=[.!?])\s+|\n+/);
  for (const s of sentences) for (const c of s.split(/[,;:—–]\s+/)) {   // a whole clause that fits reads best
    const n = c.trim().split(/\s+/).length;
    if (n >= 3 && n <= max) { const l = plainLine(c, max); if (l) return l; }
  }
  for (const s of sentences) { const l = plainLine(s, max); if (l) return l; }
  const words = [...new Set(analyse(text).words)].sort((a, b) => b.length - a.length).slice(0, 2);
  return words.length ? words.join(", ") : null;
}
async function singLine(text, { user, pack, claude, cwd }) {
  if (!analyse(text).words.length) return null;   // only code or paths: nothing to sing
  if (claude) {
    const genre = styleOf({ pack }).brief.split(":")[0];
    const prompt = `Sum up this ${user ? "request a coder typed to their AI assistant" : "reply from an AI coding assistant to the coder"} as one short line to be sung in a ${genre} track, as the ${user ? "call" : "response"} in a call and response. ${user ? "2-5 words: what they asked for" : "4-7 words: what got done, found or answered"}. Plain, singable, makes sense on its own. No code, file names, paths, numbers, names or secrets. Reply with the line only.

<message>
${prose(text).slice(0, 3000)}
</message>`;
    try {
      const first = (await askClaude(prompt, { cwd, model: "haiku", timeout: 30000 })).split("\n").find((x) => x.trim()) ?? "";
      const l = plainLine(first, 10);
      if (l) return l;
    } catch (e) { console.warn(`chop: Claude couldn't write the line (${e.message}); using local`); }
  }
  return localLine(text, user);
}

const textOf = (parts) => parts.map((p) => `[${mmss(p.at)} ${p.name}]\n${p.lines.join("\n")}`).join("\n\n");

// opts: { files, start, times, sections, project, seed, commits, claude, cwd } -> { parts, text, by } or null (no words found).
async function makeLyrics(opts) {
  const g = gather(opts);
  if (!g.messages) return null;
  const outro = opts.sections.find((s) => s.role === "outro") ?? { role: "outro", at: opts.sections.at(-1)?.at ?? 0, len: 8 };
  const builds = g.sections.filter((s) => s.role === "flow");
  builds.forEach((s, k) => { s.chorus = k % 2 === 0 || k === builds.length - 1; });
  let parts = null, by = "local";
  if (opts.claude) {
    try { parts = await claudeLyrics(g, { ...opts, outro }); by = "claude"; }
    catch (e) { console.warn(`lyrics: Claude couldn't write them (${e.message}); using local lyrics`); }
  }
  parts ??= localLyrics(g, { ...opts, outro });
  return { parts, text: textOf(parts), by };
}

// How fast the computer voice speaks a section (-10..10): ambient drawls, drum & bass races.
const rateOf = (pack) => (STYLE[pack] ?? STYLE.lofi).rate;

module.exports = { makeLyrics, singLine, rateOf, dropOf, dropRateOf, analyse, readMessages };
