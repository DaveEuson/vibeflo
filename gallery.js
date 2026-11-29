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
  const show = el("button", { textContent: "Show", title: "Show in folder" });
  const del = el("button", { className: "del", textContent: "Delete", title: "Move to the Recycle Bin" });
  const seek = el("input", { className: "seek", type: "range", min: 0, max: 1000, value: 0, ariaLabel: "Position" });
  card.append(el("div", { className: "top" }, play, meta, el("div", { className: "acts" }, words, show, del)), seek, el("pre", { textContent: s.text }));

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

vt.galleryList().then((list) => { songs = list; fillProjects(); render(); });
