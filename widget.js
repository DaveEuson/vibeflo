// Floating widget: shows what's playing, starts/stops the music, and Bop dances to it. All state lives in main.
const ICONS = {
  play: '<svg viewBox="0 0 14 14"><path d="M3 1.5v11l9.5-5.5z"/></svg>',
  stop: '<svg viewBox="0 0 14 14"><rect x="2.5" y="2.5" width="9" height="9" rx="1.5"/></svg>',
};
// speaker with 0, 1 or 2 waves (or a cross at zero)
const speaker = (v) => `<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round">
  <path d="M1.5 4.5h2l3-2.5v8l-3-2.5h-2z" fill="currentColor"/>${v === 0 ? '<path d="M8.5 4.5l2.5 3M11 4.5l-2.5 3"/>'
  : `<path d="M8.4 4.4a2.2 2.2 0 0 1 0 3.2"/>${v > 0.5 ? '<path d="M9.8 3a4.2 4.2 0 0 1 0 6"/>' : ""}`}</svg>`;
// line icons for the chip and the genre menu (constants only; the chip's icon comes from main as a character)
const I = (d) => `<svg class="i" viewBox="0 0 12 12">${d}</svg>`;
const CHIP_ICON = { "▲": I('<path d="M2.5 7.5L6 4l3.5 3.5"/>'), "▼": I('<path d="M2.5 4.5L6 8l3.5-3.5"/>'), "▶": I('<path class="f" d="M3.5 2v8L10 6z"/>'), "✓": I('<path d="M2.5 6.5l2.5 2.5 4.5-5"/>') };
const REFRESH_ICON = I('<path d="M9.5 6a3.5 3.5 0 1 1-1-2.5M9.5 2v2h-2"/>');
const DOWN_ICON = I('<path d="M6 2v6M3.5 5.5L6 8l2.5-2.5M2.5 10h7"/>');
const $ = (id) => document.getElementById(id);
let pose = "idle", partyUntil = 0, cycle, mascot = true;
const CYCLE_MS = 20000;
// The DJ: each pack's own (Settings → Extras → Avatar can pick one for every pack). Packs not listed get Bop.
const DJS = { bop: "Bop", volt: "Volt", fern: "Fern", nova: "Nova", scat: "Scat", rue: "Rue" };
const DJ_OF = { "extreme focus": "nova", neoclassical: "nova", ambient: "fern", botanica: "fern", jazz: "scat", house: "scat",
  lofi: "bop", dnb: "bop", "boom bap": "rue", liquid: "rue", synthwave: "volt", bass: "volt", techno: "volt" };   // Bop and the level meter take turns this often

function show(which) {
  $("slot").className = `show-${mascot ? which : "meter"}`;   // Bop switched off: the meter only
  clearInterval(cycle);   // a manual switch restarts the clock, so it doesn't flip straight back
  if (mascot) cycle = setInterval(() => show($("slot").className === "show-bop" ? "meter" : "bop"), CYCLE_MS);
}

function setPose() { $("bop").setAttribute("class", Date.now() < partyUntil ? "party" : pose); nap(); }

// Idle for a while: Bop falls asleep and holds still (a transparent window that animates repaints every frame).
const NAP_MS = 30000;
let napTimer = null;
function nap() {
  const idle = pose === "idle" && Date.now() >= partyUntil;
  if (!idle) { clearTimeout(napTimer); napTimer = null; document.body.classList.remove("asleep"); }
  else if (!napTimer && !document.body.classList.contains("asleep")) napTimer = setTimeout(() => { napTimer = null; document.body.classList.add("asleep"); }, NAP_MS);
}

// s: { pack, label, sounding, vibe, energy, duck, bpm }
vt.onState((s) => {
  $("play").innerHTML = s.sounding ? ICONS.stop : ICONS.play;
  $("play").setAttribute("aria-label", s.sounding ? "Stop music" : "Play music");
  $("packname").textContent = s.pack;
  setPacks(s.packs, s.pack, s.downloading);
  const dj = DJS[s.avatar] ? s.avatar : DJ_OF[s.pack] ?? "bop";
  if ($("bop").dataset.avatar !== dj) {
    $("bop").dataset.avatar = dj;
    $("bop").setAttribute("aria-label", `${DJS[dj]}, the DJ`);
    $("slot").setAttribute("aria-label", `Switch between ${DJS[dj]} and the level meter`); $("slot").title = `Click to switch between ${DJS[dj]} and the meter`;
  }
  if (s.mascot !== undefined && s.mascot !== mascot) { mascot = s.mascot; show(mascot ? "bop" : "meter"); }
  // level dial
  $("up").disabled = !s.canUp; $("down").disabled = !s.canDown;
  const pips = $("pips");
  pips.replaceChildren();
  if (s.level !== null && s.level !== undefined) for (let l = s.lo; l <= s.hi; l++) { const i = document.createElement("i"); if (l <= s.level) i.className = "on"; pips.append(i); }
  pips.title = s.level === null || s.level === undefined ? "" : `level ${s.level > 0 ? "+" : ""}${s.level}`;
  // chip: a coach suggestion ("Go harder? [▲] [×]") or a notice ("Your session song is ready [▶] [×]")
  const chip = $("chip"), g = s.chip;
  chip.classList.toggle("show", !!g);
  chip.classList.toggle("applied", !!g?.applied);
  if (g) {
    $("chipText").textContent = g.text;
    $("chipYes").innerHTML = CHIP_ICON[g.icon] ?? ""; if (!CHIP_ICON[g.icon]) $("chipYes").textContent = g.icon;
    $("chipYes").setAttribute("aria-label", g.kind === "warn" ? "Fix in Settings" : g.kind === "notice" ? "Play it" : g.icon === "▲" ? "Yes, push it" : "Yes, bring it down");
    $("chipNo").setAttribute("aria-label", g.kind === "warn" || g.kind === "wait" ? "Hide this" : "No thanks");
    $("chipYes").style.display = g.icon ? "" : "none";   // "cart needs you" has nothing to accept, only × to hide it
    chip.title = g.title ?? "";
  }
  $("rec").hidden = !s.recording;
  $("recbtn").setAttribute("aria-pressed", String(!!s.recording));
  $("recbtn").title = s.recording ? "Recording to MP3: click to stop and save" : "Record to MP3: click to start";
  $("lyr").setAttribute("aria-pressed", String(!!s.lyrics));
  $("lyr").title = `Lyrics in session songs: ${s.lyrics ? `on${s.vocals ? ", sung" : ""}` : "off"}`;
  $("vibe").textContent = s.label;
  if (typeof s.volume === "number" && !dragging) showVolume(s.volume);
  // Bop: tempo from the pack, how big the moves are from energy, which dance from the vibe.
  const slot = $("slot");
  slot.style.setProperty("--beat", `${60 / (s.bpm || 80)}s`);
  slot.style.setProperty("--amp", (0.35 + 0.65 * (s.energy ?? 0)).toFixed(2));
  document.querySelector(".meter").classList.toggle("on", s.sounding && !s.duck);
  pose = !s.sounding ? "idle" : s.duck ? "duck" : s.vibe;
  setPose();
});
// Tests passed / committed: one celebration, then back to whatever the music is doing.
vt.onCelebrate(() => {
  partyUntil = Date.now() + 1500;
  show("bop");   // celebrations always bring Bop out
  $("bop").setAttribute("class", "");   // restart the animations even if a party is already running
  void $("bop").getBoundingClientRect();
  setPose();
  setTimeout(setPose, 1550);
});
// Volume: the speaker opens the slider (it closes itself 3 s after you stop touching it); scrolling over the
// speaker or the slider nudges it 5%. Heard while you drag; saved when you let go.
let volume = 0.8, dragging = false, volTimer;
function showVolume(v) {
  volume = v;
  $("vol").innerHTML = speaker(v);
  $("volrange").value = Math.round(v * 100);
  $("volpct").textContent = `${Math.round(v * 100)}%`;
  $("vol").title = `Volume ${Math.round(v * 100)}% (scroll to change)`;
}
function openVolume(open) {
  $("volbar").classList.toggle("show", open);
  $("vol").setAttribute("aria-expanded", String(open));
  clearTimeout(volTimer);
  if (open) volTimer = setTimeout(() => { if (!dragging && !$("volbar").matches(":hover, :focus-within")) openVolume(false); else openVolume(true); }, 3000);
}
const setVol = (v, done) => { showVolume(Math.min(1, Math.max(0, v))); vt.setVolume(volume, done); };
$("vol").addEventListener("click", () => openVolume(!$("volbar").classList.contains("show")));
$("volrange").addEventListener("input", (e) => { dragging = true; setVol(e.target.value / 100, false); openVolume(true); });
$("volrange").addEventListener("change", (e) => { dragging = false; setVol(e.target.value / 100, true); openVolume(true); });
for (const ev of ["pointerup", "pointercancel"]) $("volrange").addEventListener(ev, () => { dragging = false; });   // no change event when it ends where it began
for (const el of [$("vol"), $("volbar")]) el.addEventListener("wheel", (e) => {
  e.preventDefault();
  setVol(Math.round((volume + (e.deltaY < 0 ? 0.05 : -0.05)) * 20) / 20, true);
  openVolume(true);
}, { passive: false });
// Genre menu: the pack name opens a list above the pill; main grows the window to fit (vt.packMenu). Packs you don't
// have yet (from the online catalog, when it's on) show a ⬇ with their size; pressing it downloads the pack. Downloaded
// packs with a newer version get one "Update packs" row at the top.
let packs = [], extras = [], current = "", dl = null, menuOpen = false, menuTimer, shown = "";
function setPacks(list, cur, downloading) {
  const was = dl; packs = list ?? []; current = cur; dl = downloading ?? null;
  if (was && !dl && menuOpen) vt.packCatalog().then((l) => { extras = l ?? []; renderMenu(); }, () => {});   // a download or update finished: what's left
  renderMenu();
}
const updates = () => extras.filter((e) => e.update);
const menuItems = () => [...(updates().length ? [{ update: true }] : []), ...[...packs.map((p) => ({ ...p, have: true })), ...extras.filter((e) => !e.update && !packs.some((p) => p.name === e.name)).map((e) => ({ ...e, have: false }))]
  .sort((a, b) => (b.level ?? -99) - (a.level ?? -99) || (b.bpm ?? 0) - (a.bpm ?? 0) || b.name.localeCompare(a.name))];   // hardest and fastest on top, nearest the ▲
function renderMenu() {
  const key = JSON.stringify([packs, extras, current, dl]);
  if (key === shown) return;
  shown = key;
  $("packmenu").replaceChildren(...menuItems().map((p) => {
    const b = document.createElement("button"), tag = document.createElement("small"), mb = `${Math.max(1, Math.round((p.size ?? 0) / 1e6))} MB`;
    b.className = p.have ? "pm" : "pm get";
    if (p.update) {
      const ups = updates(), n = ups.length, size = `${Math.max(1, Math.round(ups.reduce((t, u) => t + u.size, 0) / 1e6))} MB`, busy = dl && ups.some((u) => u.name === dl.name);
      b.append("Update packs");
      b.setAttribute("role", "menuitem");
      if (busy) tag.textContent = `${dl.name} ${dl.pct}%`; else { tag.innerHTML = REFRESH_ICON; tag.append(` ${n} · ${size}`); }
      b.setAttribute("aria-label", busy ? `Updating ${dl.name}, ${dl.pct}%` : `Update ${n} downloaded pack${n > 1 ? "s" : ""}, ${size}`);
      b.title = `Newer versions: ${ups.map((u) => u.name).join(", ")}`;
      b.addEventListener("click", () => { if (!dl) vt.updatePacks(); });
      b.append(tag);
      return b;
    }
    b.append(p.name);
    if (p.have) {
      b.setAttribute("role", "menuitemradio"); b.setAttribute("aria-checked", String(p.name === current));
      tag.textContent = p.level === null ? "" : p.level > 0 ? `+${p.level}` : String(p.level);
      b.addEventListener("click", () => { if (p.name !== current) vt.pickPack(p.name); openMenu(false); });
    } else {
      b.setAttribute("role", "menuitem");
      if (dl?.name === p.name) tag.textContent = `${dl.pct}%`; else { tag.innerHTML = DOWN_ICON; tag.append(` ${mb}`); }
      b.setAttribute("aria-label", dl?.name === p.name ? `Downloading ${p.name}, ${dl.pct}%` : `Download ${p.name}, ${mb}`);
      b.title = "Download this pack";
      b.addEventListener("click", () => { if (!dl) vt.downloadPack(p.name); });
    }
    b.append(tag);
    return b;
  }));
}
async function openMenu(open) {
  if (open === menuOpen) return;
  menuOpen = open; clearTimeout(menuTimer);
  $("packname").setAttribute("aria-expanded", String(open));
  const m = $("packmenu");
  if (!open) { m.classList.remove("show"); vt.packMenu(0); return; }
  renderMenu();
  vt.packCatalog().then((list) => { extras = list ?? []; renderMenu(); if (menuOpen) vt.packMenu(Math.min(menuItems().length * 27 + 16, 300)).then((r) => { if (menuOpen && r >= 60) m.style.maxHeight = `${r}px`; }); }, () => {});   // [] when it's off, offline or not hosted
  const room = await vt.packMenu(Math.min(menuItems().length * 27 + 16, 300));
  if (!menuOpen) return;
  if (room < 60) { menuOpen = false; $("packname").setAttribute("aria-expanded", "false"); vt.packMenu(0); return; }   // no room above the pill
  m.style.maxHeight = `${room}px`; m.classList.add("show");
  m.querySelector("[aria-checked=true]")?.scrollIntoView({ block: "nearest" });
}
const menuIdle = () => { clearTimeout(menuTimer); menuTimer = setTimeout(() => openMenu(false), 1500); };   // the mouse left: close
$("packname").addEventListener("click", () => openMenu(!menuOpen));
$("packmenu").addEventListener("pointerenter", () => clearTimeout(menuTimer));
$("packmenu").addEventListener("pointerleave", menuIdle);
$("packname").addEventListener("pointerleave", () => { if (menuOpen) menuIdle(); });
$("packname").addEventListener("pointerenter", () => clearTimeout(menuTimer));
addEventListener("keydown", (e) => { if (e.key === "Escape" && menuOpen) { openMenu(false); $("packname").focus(); } });
addEventListener("blur", () => openMenu(false));
$("play").addEventListener("click", () => vt.togglePlay());
$("lyr").addEventListener("click", () => vt.toggleLyrics());
$("shuf").addEventListener("click", () => vt.shuffleNow());
$("recbtn").addEventListener("click", () => vt.toggleRecord());
$("up").addEventListener("click", () => vt.levelStep(1));
$("down").addEventListener("click", () => vt.levelStep(-1));
$("chipYes").addEventListener("click", () => vt.chip("yes"));
$("chipNo").addEventListener("click", () => vt.chip("no"));
$("slot").addEventListener("click", () => show($("slot").className === "show-bop" ? "meter" : "bop"));
show("bop");
$("hide").addEventListener("click", () => vt.hideWidget());
$("gear").addEventListener("click", () => vt.openSettings());
vt.widgetReady();
