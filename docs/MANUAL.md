# Vibeflo manual

The full guide. For install and the short version, see the [README](../README.md).

A tray app that plays a live soundtrack to your Claude Code sessions and your typing. Electron + Tone.js. Version 1 is built and tested on Windows; the macOS code paths (Accessibility prompt, Secure Input, Cmd hotkeys, `say`) exist but haven't been tested.

## Run from source

```
npm install
npm start
```

The app connects Claude Code itself: Settings → **Coding tools** → **Connect Claude Code** adds its http hooks to `~/.claude/settings.json` (backup: `settings.json.vibeflo.bak`) and takes them out again, and Settings opens there on first run. `npm run install-hooks` (`-- --remove` to undo) does the same from a terminal. Uninstalling the app takes the hooks out too, but an update leaves them in, and adds any new ones it needs if you had the full set (a set you trimmed by hand is left alone). If Vibeflo isn't running, Claude Code just skips the hooks; nothing waits on it.

If Vibeflo can't hear Claude Code (hooks off, some missing, or `settings.json` unreadable), it says so: "Not connected" in the tray, a chip above the widget (when it's on), and a banner in Settings with a button that fixes it. It checks again every 30 seconds, so a hand edit to `settings.json` shows up on its own.

### Codex (early)

Vibeflo can also follow [OpenAI Codex](https://developers.openai.com/codex). Settings → **Coding tools** → **Connect Codex** adds command hooks to `~/.codex/hooks.json` (or `$CODEX_HOME/hooks.json`; backup: `hooks.json.vibeflo.bak`); your own hooks stay. Codex has no http hooks, so each hook runs `curl` to post the event to the app (`curl.exe` on Windows, built into Windows 10 and 11). The hooks are async: Codex never waits on them.

1. Switch **Connect Codex** on.
2. In Codex, run `/hooks` and trust Vibeflo's hooks. Codex doesn't run new hooks until you do, and it reminds you at start-up.
3. Start working. The music follows prompts, shell commands, file edits (`apply_patch`), permission requests (the music ducks) and the end of a turn or an interrupt.

What's different from Claude Code: Codex has no failure event, so a failing command is read from its result (an exit code or error flag). Token rate and model effort aren't read, and lyrics come from Claude Code transcripts only. Codex alone is enough to stop the "not connected" warning; a half-installed Codex warns.

Codex support is early: it was built from OpenAI's hook docs and hasn't been checked against a long real session yet. On Windows, Codex's hook support itself has been patchy in some versions. If the music doesn't react, check that `/hooks` lists Vibeflo's hooks as trusted, then look at `hooks.jsonl` in the app data folder: Codex events are logged there with `"src":"codex"`. With Vibeflo closed, Codex may show the Windows hook as failed; that's harmless. Uninstalling the app takes the Codex hooks out too.

### Cursor and Antigravity (early)

Two more switches under **Coding tools**. Both tools run `curl` to post their events to the app, your own hooks stay, and uninstalling takes Vibeflo's out.

| | Cursor | Antigravity |
|---|---|---|
| What it covers | the desktop app, which Cursor's own docs now call Grok Build | Google's app, CLI and IDE, the follow-up to Gemini CLI |
| Hooks go in | `~/.cursor/hooks.json` | `~/.gemini/config/hooks.json`, as an entry named `vibeflo` |
| The music follows | prompts, file edits, commands with their result, the end of a turn, a stop | the same, plus file reads and questions it asks you |
| It can't tell | when the tool is waiting for your approval | when the tool is waiting for your approval (a question it asks you does count) |

In Cursor a command is heard when it finishes, not while it runs. Cursor's "before a command" hooks can block the command or skip your approval, so Vibeflo stays out of them. Antigravity waits for each hook, which takes a moment and is capped at 2 seconds; with Vibeflo closed it carries on at once.

Both were built from the tools' hook docs in December 2026 and haven't been tried in a real session yet. If the music doesn't react, look at `hooks.jsonl` in the app data folder: their events are logged there with `"src":"cursor"` or `"src":"antigravity"`. Gemini CLI itself isn't supported.

Try it without Claude: `npm run demo` (one session) or `npm run demo -- --band` (three).

macOS: grant Accessibility when asked so typing can play along. Decline it and Vibeflo runs on Claude events only. Typing pauses on its own while a password field has Secure Input. Windows has no equivalent, so keystrokes still count there: only the rate is used, never which key.

## How it works

Inputs write one mood state (`energy`, `tension`, `vibe`, plus `duck`/`active`). The music engine only reads it, and every change ramps over seconds. One key and one tempo per pack.

| Input | Effect |
|---|---|
| Prompt | energy lift |
| Read / Grep / search | soft bell, settles energy |
| Edit / Write | chord hit, beat comes in (build) |
| Bash running > 1.5 s | knock, tension rises (quick commands stay silent) |
| Tool failure | dark turn |
| Tests pass / `git commit` | win stinger, tension clears |
| Permission prompt or question | music ducks as soon as Claude asks. If you answer within about 8 seconds, it comes back up. After that it stays down until Claude's next step |
| You press Esc in Claude Code | the music treats it as finished, without the "done" sound. Read from the session file, so it can take a second or two |
| A form or link from an MCP server | music ducks after about 6 seconds, until you respond |
| Claude finishes | lands over a minute or two, then fades out after ~90 s of quiet. Still typing or another session busy: keeps going. Sub-agents or a workflow still running: not finished yet, so no ending. A background command doesn't count, as it may be a dev server |
| Claude stops on an API error or usage limit | dark turn, then lands as above |
| Output tokens/min | energy |
| Model + effort (lead session) | Haiku on low effort plays calmer; Opus or Fable on max effort plays harder (resting energy and how hard activity pushes) |
| Typing | notes in key, density follows your rate |

**Momentum:** the music remembers how hard you've been going. Only AI activity raises it. After a burst or a long think, it keeps going:
- While you use the keyboard or mouse it barely eases.
- While Claude is still mid-task it eases slowly.
- Only once everything is quiet does it land, within a minute or two, instead of cutting straight to rest.

The beat stays in while momentum is high. For the mouse, only that it moved or clicked is used (at most once a second), never where.

**The DJ.** Vibeflo plays like a DJ reading the room. About every 5 minutes (and whenever the level changes) it mixes in the next "track":
- a new melody (two two-bar tunes that take turns) in whatever key is playing, loud while building, a hint while exploring, nearly gone when things are tense
- every second track or so, a neighboring genre (see below)
- a filter sweep that brings the bed up from muffled

**No early repeats:** a pack has 12 sections, 3 to 6 minutes of music. They all play, in a new order each time, before any comes back, and each pack remembers where it was. The mood can narrow the choice for a while: tense moments use the 8 minor sections, and the minute and a half after a win the 4 major ones.

**Changing genre** (Settings… → Music → **Let the DJ change genre**, or the tray's **Genre** menu; on): every one or two tracks the DJ moves to an installed genre within one level of the one you picked (two if there's nothing closer), choosing the one it has left alone longest, so it keeps coming back to yours. Your pick stays your pick: it's what Vibeflo starts with, what a project remembers and what session songs are made in. Switch it off to stay in one genre; if the DJ is elsewhere, it goes back to yours. It never leaves or enters extreme focus. More downloaded packs give it more places to go.

The melody is also on MIDI channel 7. Session songs get a new melody every two sections, and the FL export's MIDI has it as a **Melody** track. Bop DJs from behind a turntable that spins once a bar.

**Keys follow the mood.** Each pack has a home key (ambient E, lofi D, house G, bass F, dnb B) and two kinds of section:
- **Minor** (darker): plays while things are tense.
- **Major** (brighter): plays while resolving, and for 90 seconds after a passing test or a commit.
- Otherwise any section can play.

Hits and typing follow the key of whatever section is playing. Session songs do the same with the story: struggles in minor, and the drop, the wind-down and the outro in major.

The bed never goes past 80% so the stingers have room. Several sessions: the lead shapes the bed; up to 3 others each get a quieter instrument of their own. Choose who leads in Tray → **Settings…** → Sessions (Follow me, Busiest, or Pin).

At the start of a work block (first event after 30 min quiet), a 3-tap check-in sets where the music rests. Skip it and the last answers stand, or the time of day decides if you've never answered.

## When Claude needs you

- **The sound.** "Needs you" is the same clear bell in every pack, and it isn't turned down with the music.
- **Who it is.** Once a prompt has waited about 9 seconds, the tray menu, the tray tooltip and the widget name the project and how long it has waited, longest first. × on the widget hides that prompt only.
- **A sound per project** (on): three notes made from the folder's name play just before "needs you" and "done", so you learn who is calling.
- **Remind me** (on): the bell plays again after 30 seconds, then at 1½, 3½ and 7½ minutes, for as long as the music is still on.
- **Say the project's name** (off): your computer's voice says "cart needs you", once per prompt.

These don't go into session songs. The switches are in Settings → **When Claude needs you**.

**Cues only** (Settings → Music, or the tray; off) turns the music off and keeps the alerts and the big moments: needs you, done, failures, passing tests and commits. Use it over your own music.

## Level: harder or softer

| Level | Pack | Tempo |
|---|---|---|
| −4 | extreme focus (drone, brown noise, a faint 16 Hz flutter, the odd soft note; no drums) | 60 |
| −3 | neoclassical (solo grand piano arpeggios and a slow melody over strings; no drums) | 66 |
| −3 | ambient (strings and pads, wind, a soft Rhodes line) | 70 |
| −2 | jazz (swung trio: ride and brushes, walking upright bass, vibraphone comping) | 104 |
| −1 | lofi (Rhodes, a dusty kit, upright bass, vinyl) | 80 |
| −1 | boom bap (swung, a piano chop, hard kick and snare, upright bass, vinyl) | 88 |
| 0 | botanica (kalimba, vibraphone, rain, a shaker and a soft kick) | 92 |
| 0 | house (grand piano stabs, electric bass, four on the floor) | 122 |
| +1 | synthwave (echoing synth arpeggio, driving bass, gated snare) | 100 |
| +1 | bass (half-time, wobble, plain dark chords) | 140 |
| +2 | techno (a steady kick up front, bright offbeat hats, a dub chord stab) | 130 |
| +2 | liquid (dark liquid drum & bass: Rhodes chords, pads, rolling hats) | 174 |
| +3 | dnb (drum & bass: punchy two-step over a chopped break, rolling growl bass, dark minor chords; no melody unless you turn it on, typing on a closed hat, Claude's hits a soft tick) | 174 |

Packs that share a level are each a step: ▲▼, the hotkeys, the coach and auto-level move one pack at a time in the order above (within a level, the slower one first). Pick any pack directly from the tray's **Genre** menu (or the widget's, if it's on).

**More packs (downloads):** the app ships three packs (lofi, ambient, dnb); the others download on request. The tray's **Genre** menu lists them under **Download more** (it looks them up the first time you open it, so they show on the next open); on the widget, click the pack name: packs you don't have show ⬇ and their size. Press one and the pack downloads, is checked against the catalog's SHA-256, and appears in the list (and on the dial). Downloaded packs live in `%APPDATA%\vibeflo\packs-dl` (`%APPDATA%\vibetunes\packs-dl` on installs from before the rename, which keep their old data folder). Settings → Music → **More packs** turns the catalog off (then nothing is fetched). Packs come from the public [vibeflo-packs](https://github.com/DaveEuson/vibeflo-packs) repo's latest release. To publish new ones: `node scripts/publish-packs.js` writes one `.vtpack` per pack plus `packs.json` to `dist-packs/`; attach them all to a new release there (`gh release create packs-vN dist-packs/* --repo DaveEuson/vibeflo-packs`) and the app picks it up. (For testing: `VIBEFLO_PACKS` points the app at another shipped-packs folder, `VIBEFLO_CATALOG` at another catalog, a `file:` URL allowed.)

Every pack has 12 sections: 8 minor and 4 bright. Half are variants: one of the pack's progressions with two chords swapped for others that do the same job, played with another section's patterns, and in lofi, house and bass with the two-bar kick and stab patterns flipped.

**Your own mix** (Settings… → Music, on): about 15 seconds after the first launch, Vibeflo re-renders every pack's loops for this computer, in the background at low priority (about 10–12 minutes; the music plays on meanwhile). Each install gets its own seed, so the loops differ from everyone else's:
- each pack's key moves by up to 2 semitones
- each chord progression gets another section's drum and comp patterns, some start halfway through, and the variants swap different chords
- the small details are new: velocities, noise, voicing phases

When the new loops are ready they mix in at the next section. **Reroll** makes a fresh set. Off: the shipped loops everyone gets. When Vibeflo updates its sounds, your mix is rendered again from the same seed, so it stays yours. The loops live in the app data folder under `packs-own/` (about 65 MB). An FL Studio export uses the loops you have at the time, so after a Reroll an older song's export uses the new loops.

**Extreme focus** is the softest step on the dial (−4, below ambient): one Bring it down from ambient, or pick it from Level. Claude's hits play at half strength, the melody is barely there, typing is the low vibraphone, and live vocal chops stay silent. Level suggestions and auto-adjust can step into and out of it like any other pack. The flutter is brown noise swelling 16 times a second (an isochronic pulse; no headphones needed). Evidence that such pulses sharpen focus is mixed; the steady, unchanging sound is the dependable part.

**Sound options** (Tray → **Settings…** → Sound; **Shuffle now** is in the tray too). These shape what plays over the packs:
- **Melody:** on / low and quiet / off
- **Typing sound:** kalimba / low vibraphone / off
- **Mood:** brighter (more major sections) / balanced / darker (minor except right after a win)

Each pack has its own default style. The DJ melody plays on the pack's own keyboard: Rhodes in lofi, ambient, liquid and synthwave, the grand in house and neoclassical, the upright piano in bass music and drum & bass, vibraphone elsewhere (manifest `"style": { "lead": { "inst": "rhodes" } }`; `"inst"` is `synth`, `piano`, `rhodes` or `grand`). Your typing plays on kalimba, low vibraphone (`"typing": "low"`), the grand in neoclassical (`"typing": "grand"`) or a closed hat in drum & bass. Bass music plays Claude's edit, read and failure hits as short synth stabs and other sessions' band voices on synths above the bass (`"hits": "synth"`). Drum & bass plays Claude's hits as soft ticks and the band as recorded hats and shakers. **Pack default** keeps that style.

**Mixer** (Settings… → Mixer): seven sliders, 0–200%, for the live sound: the music loops, your typing, Claude's hits, the melody, other sessions' band voices, the live vocal chops and the bass. The bass slider works in drum & bass and bass music, where the bass is its own layer so you can turn it down without touching the drums. They start with typing at 70% and chops at 150% and are remembered; **Reset** returns to those. Session songs and FL exports keep their own balance. Claude's hits are already close to full level, so the slider mostly turns them down.

**Fills, breakdowns and variations** (on by default): most sections end in a one-bar drum fill (a snare roll, a tom run or a build, with a crash into the next part). Now and then while you are building, a section is a breakdown: the drums are filtered down to their thump, then open back up into a fill. Most sections also get one variation, so a loop doesn't play the same way twice running: the keys sit out the first half, the pads drop out in the middle, the drums come in after the first quarter, or everything but drums and bass drops out for the last quarter. Session songs get the fills and variations too (never on the drop). A pack lists its fills in `manifest.json` (`"fills": ["fill1.ogg", ...]`, one bar each, plus any tail); packs without them just play on.

**Pump and melody** (always on): in house, bass, liquid, dnb and a little in lofi, the pads dip on every kick and swell back between them, like a producer's sidechain. It goes as deep as the drums are loud, so it fades away when the beat is quiet. Packs say how deep with `"pump"` (0..1) and where the kicks are with each section's `"kicks"` (beats from its start). The DJ's melody plays in phrases of four (the motif, an answer that ends on the fifth, the motif, a lift), rests every eighth time round, and fits each section's chords: notes on the beat and long notes land on a chord tone, and no note rubs a half step against the chord.

**Shuffle every track** re-rolls melody, typing and mood each time the DJ mixes in a new track. **Shuffle now**, or the ⤨ button on the widget, does it right away and mixes in a new track from the next bar: a new part, a new melody, swept in on the filter. Shuffled picks last until the next shuffle or until you change an option. A melody or typing sound you set to **Off** stays off through shuffles. The options affect the live music only; session songs keep each pack's own style.

Change level with ▲ (Push it) / ▼ (Bring it down) on the widget, from the tray's **Push it** / **Bring it down**, or pick a pack from the tray's **Genre** menu. The new pack loads in the background and comes in at the next section boundary: the old section rings out while the new one fades in.

**Style per project** (Settings… → Music, on): each project keeps the pack you pick while it leads (the session you last prompted, by its folder). When it leads again, its pack mixes in at the next section. Projects you never picked a pack for keep whatever is playing. Auto-level moves aren't saved. **Forget** clears it. Saved in `settings.json` on this computer only.

**Hotkeys** (Settings… → Hotkeys, on), from any app: **Ctrl+Alt+↑ / ↓** level harder / softer, **Ctrl+Alt+S** shuffle now, **Ctrl+Alt+M** mute (**Ctrl+Alt+0** if another app has M), **Ctrl+Alt+→ / ←** volume up / down 10% (Cmd instead of Ctrl on a Mac). That section shows the keys in use; one with no free combination is marked taken.

**Genre menu on the widget:** click the pack name (dnb, lofi, …) for a list of every pack with its level; pick one to switch.

**Widget shortcuts:** hover the widget for two small buttons at its top right: ⚙ opens Settings…, × hides the widget (bring it back with the tray's **Floating widget**). The widget is off on a new install; tick **Floating widget** in the tray to show it.

**Volume:** the widget's speaker button opens a slider above it (it closes by itself a few seconds after you stop). Scroll over the speaker or the slider to nudge it 5% at a time. The tray's **Volume** menu has presets and shows the current level.

The coach suggests a step with a chip above the widget, or a line near the top of the tray menu when the widget is off (click it to take the step):
- **Working hard:** high energy for about 10 minutes suggests going harder.
- **Quiet:** a long quiet spell suggests easing off.
- **Frustrated:** tool failures, interrupting Claude, rapid short follow-ups, and prompt wording ("still broken", "why", shouting, "!!") add up to frustration. With your check-in set to **Lift me** it suggests easing off; with **Match me** it suggests pushing on.

Tap the arrow to accept or × to dismiss. After a suggestion it stays quiet for 30 minutes, or 10 minutes after a frustration one. Turn on **Settings… → Auto-adjust level** to let it change level by itself, or turn off **Level suggestions** to never see the chip.

## Songs: your session as music

**Song gallery** (tray → Songs → Song gallery…): your saved songs, newest first, filtered by project. Play one (the live music fades out while it plays, and comes back when you pause or close), drag the bar to seek, open its timeline and lyrics, make a card, show it in its folder, or delete it: after asking, its MP3, `.txt`, card and FL Studio folder go to the Recycle Bin.

**Session card** (Song gallery → **Card**): a picture of the work block to share: the project, how long it took, how hard it was going over time, struggles, breakthroughs and commits, and the counts. **Save picture** puts a PNG next to the song; **Copy** puts it on the clipboard. It never shows prompts, commands or file names, and you can leave the project's name off. It needs the block's log, and Vibeflo keeps the last 50.

Everything is saved in `Music/Vibeflo` (the first launch after the rename moves `Music/VibeTunes` there). When one is ready, the chip above the widget says so; tap ▶ to play it. With the widget off, the tray menu shows it as **▶ Your set is ready**: click to play.

- **Session song ("your set"):** when a work block ends (30 minutes without Claude), Vibeflo turns the whole block into a 2–4 minute track. The block needs at least 10 minutes of music.
  - It tells the block's story. The block is cut into stretches of about 5 active minutes, and each stretch becomes a section with a role:
    - **intro**
    - **exploring**
    - **building** (flow)
    - **struggling:** failures piling up. Darker, and the drums pull back.
    - **breakthrough:** the first test pass after 2+ failures. Half a bar of near-silence, then the drop at full energy with the win stinger.
    - **winding down**
    - **resolve**
  - A commit near the end lands right before the outro.
  - **Track notes:** a timeline of those moments ("1:36 Struggling: 4 failures · 2:00 Breakthrough: tests pass · 2:40 Committed") plus a one-line summary (minutes, passes, commits, keys).
    - They're written into the MP3: summary as the comment, timeline as the lyrics.
    - The same notes also go in a `.txt` next to the song.
  - Edits, reads and your typing come back in as the hits and notes you heard. Every passing test and commit gets its stinger.
  - The song starts with a quiet intro and ends with a resolve outro. It's rendered offline in about a minute while the live music keeps playing.
  - The title is the project you worked on most plus the date, e.g. *Vibeflo – api – 2026-11-22 14.05*. Tray → **Songs → Make a song from this session** makes one any time from the block so far.
  - **Lyrics** (off by default; Settings… → Songs and vocals → **Lyrics in session songs**): words from your prompts and Claude's replies in that block, fitted to the story.
    - Each section takes the words from its own stretch of the session. Your most repeated phrase becomes the chorus, and it comes back in every building section and in the drop.
    - Struggle lines repeat what you said while things failed. The breakthrough is a shout, and the outro winds down.
    - Each section is written in the style of the genre playing there:
      - ambient: two vague lines
      - lofi: plain, tells what happened
      - house: one line looped
      - bass: short shouts in capitals
      - dnb: chopped, MC-style repeats ("lead, lead, lead mode")
    - Code, tool output, file paths, links, numbers and anything that looks like a key are never used.
    - Made on this computer by default, from your own phrases (a simple chant). Turn on **Claude writes the lyrics** for a real song. What goes to the `claude` command (no tools, no hooks, no saved session): your short phrases, the key words, and what happened in each stretch (edits, failures, passing tests, commits).
      - Claude writes the chorus first, then rhyming verses that tell the story, with line lengths set by the genre's tempo.
      - The chorus comes back word for word in every other build, the last build and the drop.
      - It takes about half a minute. If it fails, you get the computer-made lyrics.
    - They go in the MP3's lyrics tag (the timeline then moves into the comment), in the `.txt` and, for FL exports, as MIDI lyric events plus the README.
    - **Sing the lyrics** (off; needs lyrics on): your computer's own voice (Windows speech or macOS `say`, on this computer only) speaks each line on its slot. A comb filter on the key's root tunes it, and each genre gets its own treatment:
      - ambient: slow, with a long echo
      - lofi: muffled
      - house: dotted-eighth echo
      - bass: stuttered and gritty
      - dnb: fast chops
    - The vocals are mixed into the song, and FL exports get them as a `vocals` stem.
    - The widget's mic button switches lyrics on and off. It's lit while they're on.
    - Lyrics carry your session's words: read them before you share a song.
    - Only blocks started after you update can have lyrics: Vibeflo notes which transcripts a block used from then on.
- **Export for FL Studio:** Tray → **Songs → Export "…" for FL Studio** re-renders your last song (same arrangement, same seed) into a folder:
  - **Stereo WAV stems:** one per layer (ambient, keys, beat, resolve) plus the hits. All start at 0:00 and add up to the song.
  - **A MIDI file:** tracks Claude, Typing, Band 1–4, Chords and Bass, with the story as markers.
  - **A README:** tempo, key, the story, tempo changes, and how to load it all in FL.
  - **An FL project (`.flp`)**, once you've set a template. FL's format is closed, so Vibeflo doesn't build one from scratch: it copies a project you saved in your own FL and changes only the tempo, the title, each stem clip's sample and its length.
    - Set it up once: drag a Vibeflo export's stems into FL's Playlist at bar 1 (add effects, mixer routing or synths if you like) and save. Then Tray → **Settings…** → Songs and vocals → **FL Studio template: Set…** and pick that project.
    - Clips are matched by stem name (`01 ambient.wav` → ambient). Everything else in the template is kept as it is.
    - If the template doesn't fit a song, the export says so in its log and gives stems + MIDI only.
  - Without a template: drag the stems into the Playlist, File → Import → MIDI file, and put your own synths on the channels. Either way the MIDI is a one-click import.
  - Chords and Bass come from packs that list a `chords` progression per section (the generated packs do).
- **Record (MP3):** tray checkbox, or the red-dot button on the widget. Records what you hear (independent of the volume setting) until you untick it. Muted and silent stretches are left out. Recording always starts off when Vibeflo launches.

Session logs live in the app data folder under `sessions/` (one file per work block, the last 50 kept). They hold music state and event timing only: energy, vibe, which sounds played, how many keys were pressed, and the paths of the transcripts the block used. Never prompts, code or tool input.

## Settings: extras, real synths and audio output

Tray → **Settings…** opens one window with every option, in sections: Claude Code, Music, Sound, Sessions, Songs and vocals, Extras, Hotkeys, Outputs, Updates, Credits. It follows changes made anywhere else (hotkeys, the widget, the tray) as they happen. The tray (the menu bar icon on a Mac) keeps the quick ones: Play/Stop, Shuffle now, Push it / Bring it down, Genre, Volume, Floating widget, Record, Songs, Check in.

**Connect Claude Code** (Settings → Claude Code) adds or removes Vibeflo's hooks in Claude Code's settings file. It never touches your own hooks and won't overwrite a settings file it can't parse. **Update Vibeflo** (Settings → Updates, on) is the installed app's own update: it checks GitHub Releases 10 seconds after launch and every 6 hours, downloads a newer version in the background (only the changed blocks when it can) and installs it when you quit. It never restarts by itself; the tray's **Restart to update** does it when you choose. Off: no checks.

The soundtrack is the core. Everything else is an extra you can switch off there. These are on unless noted:

- **Level suggestions:** the harder/softer chip, including frustration detection. Off: prompt text isn't even pattern-matched.
- **Auto-adjust level** (off): takes those suggestions by itself. Needs level suggestions on.
- **Make a song after each session:** off, songs are only made when you ask (Songs → Make a song from this session).
- **DJ in the widget:** off, the widget shows the level meter only.
- **Avatar:** who DJs in the widget. Each pack has its own: Bop (lofi, dnb), Volt the robot (synthwave, bass, techno), Fern the sprout (ambient, botanica), Nova in the star hat (extreme focus, neoclassical), Scat the cat (jazz, house), Rue the fox (boom bap, liquid). Pick one here to keep it for every pack. All of them dance the same moves.
- **Match the model and effort:** off, every model plays at the same intensity.
- **Lyrics in session songs** (off): see Songs above.
- **Claude writes the lyrics** (off): needs lyrics on. Sends the key words to Claude.
- **Sing the lyrics** (off): needs lyrics on. Your computer's voice, mixed into the song.
- **Voice:** which installed voice sings, does the chops and says a project's name (Windows: David or Zira; macOS: any `say` voice).
- **Live vocal chops** (off): while you work, your computer's voice speaks very faintly on the next bar, styled for the playing genre and in its key. What it says:
  - when you send a prompt: one or two words from it
  - a passing test: "tests pass!"
  - a commit: "shipped!"
  - a second failure: "one more time"

  At most one every 8 seconds, and never while muted, silent or ducked. The prompt is read in memory only and never stored. It is spoken aloud, though, so keep that in mind when sharing your screen.
- **Call and response** (off): needs live vocal chops. Instead of a word or two, your prompt is summed up in a short line (the call), and when Claude finishes, its reply is answered in another (the response), so the pair reads like a verse. With **Claude writes the lyrics** on, Claude (Haiku) writes both lines and the message text goes to Claude; off, each line is the message's first plain clause. Read in memory only, never stored.

The floating widget has its own switch (Settings… → Music). Record (MP3), FL Studio export and its `.flp` template, and MIDI output do nothing until you use them.

The **Outputs** section has:

- **MIDI output** (off by default) sends the live notes to your own synths. They're the same notes as the built-in sounds, on the beat and in the pack's key. Channel 1 = Claude events and stingers, 2 = your typing, 3–6 = band sessions. Notes stop when the music is muted or idle, and drop in velocity while a permission prompt is waiting.
  - Hardware: plug it in and it shows up in the list.
  - Plugins in FL Studio (or any DAW):
    - Windows: create a virtual port with [loopMIDI](https://www.tobias-erichsen.de/software/loopmidi.html), pick it here, and enable it as an input in FL's MIDI settings.
    - macOS: turn on the IAC Driver in Audio MIDI Setup instead.
  - **Play built-in sounds with MIDI** keeps the built-in hit sounds too. It's off so you don't hear every note twice.
  - A chosen port that's unplugged stays selected and reconnects by itself.
- **Audio output** picks the device the built-in sound plays through, such as an audio interface instead of the system default.

## Packs

`packs/<name>/manifest.json` plus WAVs. Pick one from the tray's Genre menu. Give a pack a `"level"` (a whole number; today −3…+3) to put it on the dial; packs without one can still be picked.

```json
{
  "name": "lofi", "level": -1, "bpm": 80, "key": "D", "scale": "minor-pentatonic", "bars": 8,
  "layers": {
    "ambient": { "mix": { "explore": [0.9, 0.7], "build": [0.6, 0.45], "resolve": [0.6, 0.6] } },
    "beat":    { "mix": { "explore": [0, 0.15], "build": [0.35, 1] } }
  },
  "sections": [
    { "name": "s1", "files": { "ambient": "s1-ambient.ogg", "beat": "s1-beat.ogg" } }
  ]
}
```

- `mix[vibe]` = layer level at energy 0 and at energy 1. Leave a vibe out and the layer is silent in it. Vibes: `explore`, `build`, `resolve`.
- Each section is one take of every layer, `bars` long at `bpm`, plus any release tail. The tail rings over the next section. Every loop, the engine picks a random section that isn't the one that just played.
- `key` / `scale` set the notes for hits and typing. Scales: `minor-pentatonic`, `major-pentatonic`, `minor`, `major`. A section can override either (`"key"`, `"scale"`).
- A section's `"mode"` (`"minor"` or `"major"`) lets the music pick it to suit the mood. Without modes, every section can play at any time.
- Optional: a section's `"chords"` (MIDI notes, bass first, spread evenly over the section) lets the melody fit the harmony and gives session-song MIDI a chord track; `"kicks"` and the pack's `"pump"` drive the pump; `"fills"` lists one-bar drum fills (see Fills, breakdowns and variations).
- From FL Studio: export each layer of each pattern as its own WAV, starting on the downbeat, with the tail left on.
- Mono or stereo. Mono packs get a stereo stage at playback: lows stay in the middle, highs spread, keys lean right and the resolve layer left. Stereo packs play as you mixed them.

**Master bus:** everything (packs, typing, melody, vocal chops) goes through a low cut, a gentle glue compressor and a limiter before the volume control. Session songs get the same chain, and recordings capture it. FL Studio stems stay raw for your own mix.

**Real instruments:**
- **In the packs:** each style has its own recorded kit and keys. Lofi: Rhodes, an acoustic kit on its "lofi" mic, upright bass. Jazz: brushes, ride, upright bass, vibraphone over a grand. House: grand piano stabs, electric bass. Liquid: Rhodes. Ambient and extreme focus: string sections. Neoclassical and boom bap: the grand. Drum & bass keeps its upright piano, hats and shakers.
- **Live:** the DJ melody plays on each pack's keyboard (Rhodes, grand, upright piano or vibraphone); your typing and the bells on kalimba unless the pack says otherwise; the chords on vibraphone.
- **Still synthesized:** the pads, most kicks and the electronic basses, as in most electronic tracks; synthwave and techno stay all-synth.
- **Sources and licences:** see [CREDITS.md](../CREDITS.md) and Settings → Credits. Everything is public domain (CC0) except jRhodes3d (CC BY 4.0) and the Salamander grand (CC BY 3.0), which must be credited. The files are in `samples/`, each set with its licence.

`npm run pack:placeholder` rebuilds all thirteen generated packs (it needs `samples/`). To rebuild only some, name them: `npm run pack:placeholder -- dnb bass`. Loops are written as Ogg Vorbis (about 65 MB for all eight packs instead of about 800 MB as WAV) when `ffmpeg` with libvorbis is on the PATH, and as WAV when it isn't. The app plays either, and a pack can use any format the browser decodes.

## Privacy

Everything stays on this machine. The hook server listens on 127.0.0.1 only and rejects other Host headers. `hooks.jsonl` in the app data folder records event shapes (event, tool name, ids, folder), never prompts, tool input or output, and is kept to about 10 MB (the older half moves to `hooks.old.jsonl`). For Codex events it also records the key names and value types of a tool's result, never the values, so the first real sessions show what Codex sends. Bash commands are pattern-matched for tests/commits and not stored. Prompt text is pattern-matched in memory for frustration and then dropped: never logged, stored or sent anywhere. Check-in answers go to `settings.json` and `checkins.jsonl` there.

Lyrics are the one exception, and only once you turn them on. When a song is made, Vibeflo reads that block's words from Claude Code's own transcripts, in memory. Nothing is logged. The finished lyrics are kept with the song (MP3 tag, `.txt`, and `settings.json` for the FL export). With **Claude writes the lyrics** on, the key words and short phrases go to Anthropic through your `claude` command, the same place your session went.
