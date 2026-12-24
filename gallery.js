// Song gallery: lists the songs main sends (newest first), plays one at a time, and asks main to show or delete one by
// its id. The live music fades out while a song plays here (vt.galleryPlaying).
const $ = (id) => document.getElementById(id);
const player = $("player");
let songs = [], playing = null;   // playing: the url of the song in the player (ids renumber after a delete)
const lengths = {};                 // by file URL: read once

const time = (s) => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}` : "");
const when = (ms) => new Date(ms).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
// line icons (constants only): play, pause
const ICON = {
  play: '<svg class="i" viewBox="0 0 14 14"><path class="f" d="M3.5 2v10L12 7z"/></svg>',
  pause: '<svg class="i" viewBox="0 0 14 14"><path class="f" d="M3 2h3v10H3zM8 2h3v10H8z"/></svg>',
};
const lenText = (t) => (t ? ` · ${t}` : "");   // no dangling separator until the length is known
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };

function render() {
  const pick = $("project").value, shown = songs.filter((s) => !pick || s.project === pick);
  $("count").textContent = `${shown.length} of ${songs.length}`;
  $("list").replaceChildren(...(shown.length ? shown.map(row) : [el("p", { className: "empty", textContent: songs.length ? "No songs from this project." : "No songs yet. Make your set from the tray: Songs → Make your set from this session." })]));
}

function row(s) {
  const going = s.url === playing && !player.paused;
  const card = el("article", { className: `song${s.url === playing ? " on" : ""}${going ? " playing" : ""}` });
  const play = el("button", { className: "play", ariaLabel: `Play ${s.title}` });
  play.innerHTML = going ? ICON.pause : ICON.play;
  const length = el("span", { textContent: lenText(lengths[s.url]) });
  const meta = el("div", { className: "meta" },
    el("div", { className: "title", title: s.title }, el("span", { textContent: s.project || s.title }), el("span", { className: "bars" }, el("i"), el("i"), el("i"), el("i"))),
    el("div", { className: "sub" }, when(s.date), length, ...(s.hasFL ? [el("span", { className: "badge", textContent: "FL Studio" })] : [])));
  const words = el("button", { textContent: "Lyrics", ariaExpanded: "false", disabled: !s.text });
  const pic = el("button", { textContent: "Card", disabled: !s.hasCard, title: s.hasCard ? "A picture of this session to share" : "This session's log is gone (Vibeflo keeps the last 50)" });
  const show = el("button", { textContent: "Show", title: "Show in folder" });
  const del = el("button", { className: "del", textContent: "Delete", title: "Move to the Recycle Bin" });
  const seek = el("input", { className: "seek", type: "range", min: 0, max: 1000, value: 0, ariaLabel: "Position" });
  card.append(el("div", { className: "top" }, play, meta, el("div", { className: "acts" }, words, pic, show, del)), seek, el("pre", { textContent: s.text }));

  // its length, read from the file's header only
  if (!(s.url in lengths)) {
    const probe = new Audio(); probe.preload = "metadata"; probe.src = s.url;
    probe.onloadedmetadata = () => { lengths[s.url] = time(probe.duration); length.textContent = lenText(lengths[s.url]); probe.removeAttribute("src"); };
  }

  play.onclick = () => {
    if (playing === s.url) { player.paused ? player.play() : player.pause(); return; }
    playing = s.url; player.src = s.url; player.play(); render();
  };
  seek.oninput = () => { if (playing === s.url && player.duration) player.currentTime = (seek.value / 1000) * player.duration; };
  words.onclick = () => { const open = card.classList.toggle("open"); words.ariaExpanded = String(open); };
  pic.onclick = () => openCard(s);
  show.onclick = () => vt.galleryReveal(s.id);
  del.onclick = async () => {
    // let go of the file first (Windows won't move an open file), and pick up where it was if you keep it
    const was = playing === s.url ? { t: player.currentTime, on: !player.paused } : null;
    if (was) { player.pause(); player.removeAttribute("src"); player.load(); }
    const list = await vt.galleryDelete(s.id);   // main asks first; null = kept
    if (!list) { if (was) { player.src = s.url; player.currentTime = was.t; if (was.on) player.play(); } render(); return; }
    if (was) playing = null;
    songs = list; fillProjects(); render();
  };
  card.dataset.url = s.url;
  return card;
}

function fillProjects() {
  const keep = $("project").value, names = [...new Set(songs.map((s) => s.project).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  $("project").replaceChildren(el("option", { value: "", textContent: "All projects" }), ...names.map((n) => el("option", { value: n, textContent: n })));
  $("project").value = names.includes(keep) ? keep : "";
}

const card = () => [...document.querySelectorAll(".song")].find((c) => c.dataset.url === playing);   // by file: ids renumber after a delete
const playButton = () => card()?.querySelector(".play");
player.onplay = () => { vt.galleryPlaying(true); const b = playButton(); if (b) b.innerHTML = ICON.pause; card()?.classList.add("playing"); };
player.onpause = () => { vt.galleryPlaying(false); const b = playButton(); if (b) b.innerHTML = ICON.play; card()?.classList.remove("playing"); };
player.onended = () => player.onpause();
player.ontimeupdate = () => { const r = card()?.querySelector(".seek"); if (r && player.duration) r.value = Math.round((player.currentTime / player.duration) * 1000); };
$("project").onchange = render;

// ---- The session card: drawn here from the block's numbers (card.js), then saved next to the song or copied. ----
const W = 1200, H = 675, M = 64;   // the shape most sites show whole
const token = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const span = (s) => { const h = Math.floor(s / 3600), m = Math.max(1, Math.round((s % 3600) / 60)); return h ? `${h} h ${m} min` : `${m} min`; };
function drawCard(c, named) {
  const cv = $("card"), g = cv.getContext("2d"), C = Object.fromEntries(["bg", "chip-top", "fg", "dim", "accent", "danger"].map((n) => [n, token(`--${n}`)]));
  const font = (px, w = 400) => { g.font = `${w} ${px}px system-ui, -apple-system, "Segoe UI", sans-serif`; };
  const text = (t, x, y, col, px, w, align = "left") => { font(px, w); g.fillStyle = col; g.textAlign = align; g.fillText(t, x, y); return g.measureText(t).width; };
  cv.width = W; cv.height = H;
  g.fillStyle = C.bg; g.fillRect(0, 0, W, H);
  const day = new Date(c.start).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
  let name = named ? c.project : "A coding session";
  for (font(56, 600); g.measureText(name).width > W - 2 * M && name.length > 2;) name = name.slice(0, -2) + "\u2026";
  text(name, M, 112, C.fg, 56, 600);
  text(`${span(c.seconds)} \u00b7 ${day} \u00b7 ${c.packs.slice(0, 3).join(", ")}`, M, 156, C.dim, 24);
  // the session as bars: how hard it was going; red where it was a struggle; commits as dots under them
  const base = 420, tall = 190, step = (W - 2 * M) / c.bars.length, top = Math.max(0.3, ...c.bars.map((b) => b.e));
  c.bars.forEach((b, i) => {
    const x = M + i * step, h = Math.max(6, tall * b.e / top);
    g.fillStyle = b.hard ? C.danger : C.accent;
    g.beginPath(); g.roundRect(x, base - h, step - 4, h, 3); g.fill();
    if (b.breakthrough) { g.fillStyle = C.fg; g.beginPath(); g.moveTo(x + step / 2 - 2, base - h - 22); g.lineTo(x + step / 2 + 6, base - h - 10); g.lineTo(x + step / 2 - 10, base - h - 10); g.fill(); }
    if (b.commit) { g.fillStyle = C.fg; g.beginPath(); g.arc(x + step / 2 - 2, base + 18, 5, 0, 7); g.fill(); }
  });
  // what the marks mean, only those on this card
  let x = M;
  const key = (draw, label) => { draw(x + 6, 472); x += 22 + text(label, x + 20, 478, C.dim, 18) + 26; };
  const dot = (col) => (a, b) => { g.fillStyle = col; g.beginPath(); g.arc(a, b, 5, 0, 7); g.fill(); };
  const box = (col) => (a, b) => { g.fillStyle = col; g.beginPath(); g.roundRect(a - 5, b - 8, 10, 16, 2); g.fill(); };
  key(box(C.accent), "how hard it was going");
  if (c.bars.some((b) => b.hard)) key(box(C.danger), "a struggle");
  if (c.breakthroughs) key((a, b) => { g.fillStyle = C.fg; g.beginPath(); g.moveTo(a, b - 6); g.lineTo(a + 8, b + 6); g.lineTo(a - 8, b + 6); g.fill(); }, "breakthrough");
  if (c.commits) key(dot(C.fg), "commit");
  const one = (n, a, b) => [n.toLocaleString(), n === 1 ? a : b];
  [one(c.edits, "edit", "edits"), one(c.fails, "failure", "failures"), one(c.breakthroughs, "breakthrough", "breakthroughs"), one(c.wins, "test pass", "test passes"), one(c.commits, "commit", "commits")]
    .forEach(([n, label], i) => { const at = M + i * (W - 2 * M) / 5; text(n, at, 566, C.fg, 44, 600); text(label, at, 596, C.dim, 20); });
  text("Vibeflo turned this session into music", W - M, H - 26, C.dim, 18, 400, "right");
}
async function openCard(s) {
  const c = await vt.galleryCard(s.id), box = $("cardbox");
  if (!c) return;
  const draw = () => drawCard(c, $("named").checked);
  $("named").onchange = draw; $("cardmsg").textContent = "";
  const out = (how, done) => async () => {
    const png = await new Promise((r) => $("card").toBlob(r, "image/png"));
    $("cardmsg").textContent = (await vt.galleryCardOut(s.id, how, new Uint8Array(await png.arrayBuffer()))) ? done : "That didn't work. Try again.";
  };
  $("cardsave").onclick = out("save", "Saved next to the song."); $("cardcopy").onclick = out("copy", "Copied. Paste it anywhere.");
  $("cardclose").onclick = () => box.close();
  draw(); box.showModal();
}

vt.galleryList().then((list) => { songs = list; fillProjects(); render(); });
