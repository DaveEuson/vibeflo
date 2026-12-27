<p align="center">
  <img src="docs/images/hero-banner.png" alt="Vibeflo: hear what Claude Code is doing without watching the terminal. The widget plays lofi while Claude edits, dips for a permission prompt and plays a stinger on a commit" width="100%">
</p>

<h1 align="center">Vibeflo</h1>

<p align="center">
  <strong>Hear what <a href="https://claude.com/claude-code">Claude Code</a> is doing without watching the terminal.</strong><br>
  A tray app that turns your coding sessions into a live soundtrack: it dips when Claude needs you, darkens when things keep failing, and winds down when the work is done.
</p>

<p align="center">
  <a href="https://github.com/DaveEuson/vibeflo/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/DaveEuson/vibeflo?color=f5a623&label=release"></a>
  <img alt="Electron" src="https://img.shields.io/badge/Electron-2B2E3A?logo=electron&logoColor=9FEAF9">
  <img alt="Works with Claude Code, and early with Codex, Cursor and Antigravity" src="https://img.shields.io/badge/works%20with-Claude%20Code%20%7C%20Codex%2C%20Cursor%2C%20Antigravity%20(early)-d97757">
  <img alt="Local only" src="https://img.shields.io/badge/privacy-local%20only-95b46a">
  <img alt="Platform" src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20(early)-e37185">
  <a href="LICENSE"><img alt="MIT licence" src="https://img.shields.io/badge/licence-MIT-a8a39a"></a>
</p>

---

## What is Vibeflo?

**See it (sound on):** Claude Code fixes two failing tests and commits while Vibeflo plays. The music builds as it edits, and the passing tests and the commit each get a stinger.

https://github.com/user-attachments/assets/c4b8464c-ca09-4d7c-80e6-c5f7c00fc205

You hand Claude Code a task and go do something else, then keep glancing back at the terminal to see whether it's stuck, waiting on you, or done. Vibeflo lets you hear it instead. Claude Code's hooks tell it what's happening, and the music follows: reading and thinking stay soft, edits bring the beat in, a passing test or a commit gets a stinger, and the music dips the moment Claude stops to ask for permission.

Your typing plays along in the song's key. When a work block ends, Vibeflo turns it into a short song that tells the story of the session.

Free and open source ([MIT](LICENSE)). Vibeflo is an independent project: it is not made by or endorsed by Anthropic.

- 🔔 **Hear when Claude needs you.** The music dips for a permission prompt until you answer, and winds down when Claude finishes. Each project has its own three notes, the tray says who is waiting, and a reminder plays if you miss it
- 🎧 **Cues only.** Keep your own music on and hear just the alerts and the big moments
- 🎚️ **A mood-driven soundtrack.** 13 packs from extreme-focus drones to drum & bass, one level dial from softer to harder, and a DJ that mixes in new melodies and sections and drifts between neighboring genres
- 👥 **Several sessions at once.** The session you last prompted leads; the others join as quieter instruments
- 💿 **Session songs.** A 2–4 minute MP3 per work block, with a timeline of the moments (struggle, breakthrough, commit) and a card to share
- 🎛️ **FL Studio export** of a song: stems, MIDI, and a project if you give it a template
- 🔒 **Everything stays on your computer.** No account, no telemetry, and every extra has a switch

## The menu bar and the widget

Vibeflo lives in the menu bar (the system tray on Windows). Its menu has play/stop, shuffle, push it or bring it down, the genre (and more packs to download), volume, recording and your songs.

For something to look at, tick **Floating widget** in that menu: a small pill on top of your other windows with play/stop, the pack, what the music is doing right now, and Bop, the DJ, who dances to it. Drag it anywhere; hover it for Settings and a button to hide it.

<p align="center"><img src="docs/images/widget-states.png" alt="Four widget states: building while Claude edits, Bop holding out the headphones during a permission prompt, a celebration on a commit, and the Your set is ready chip at the end of a work block" width="100%"></p>

The pack name opens the genre menu. Packs are ordered on one dial from softer to harder, and the ▲ ▼ buttons move you along it.

<p align="center"><img src="docs/images/widget-genres.png" alt="The widget's genre menu open above the pill, listing the packs from drum &amp; bass (+3) down to ambient (-3), with lofi selected" width="380"></p>

## Check in, then forget about it

At the start of a work block Vibeflo asks three quick questions: how much energy you have, your mood, and whether the music should match you or lift you. Click once and it's gone. Typing stays in your editor, and **Skip** keeps the defaults.

<p align="center"><img src="docs/images/checkin.png" alt="The check-in card: Energy low, mid or high; Mood calm, flat or tense; Music match me or lift me" width="380"></p>

## Your session as a song

When a work block ends, Vibeflo renders it as a 2–4 minute song, in the pack and mood the session actually had, and the menu (and the widget, if it's on) tells you **Your set is ready**. The song gallery plays them back, filtered by project. Lyrics and a sung vocal are optional and off by default.

<p align="center"><img src="docs/images/songs.png" alt="The song gallery listing three session songs from the cart, checkout-api and docs-site projects" width="560"></p>

## Settings

Connecting Claude Code is one switch. Vibeflo adds its hooks to `~/.claude/settings.json`, keeps a backup, and leaves your own hooks alone. Below that: the pack, your own mix, the level dial, volume, the widget, and a switch for every extra (coach, lyrics, vocals, MIDI out, the DJ, updates).

<p align="center"><img src="docs/images/settings.png" alt="Vibeflo settings: Connect Claude Code switched on, Connect Codex off, and the Music section with the pack, your own mix, level and volume" width="560"></p>

## Getting started

### Windows 10/11 (x64)

1. Download `Vibeflo-Setup-<version>.exe` from [Releases](https://github.com/DaveEuson/vibeflo/releases/latest) and run it. It installs for your user only, no admin prompt.
2. Windows SmartScreen will warn that the app is from an unknown publisher: the installer isn't code-signed yet. Choose **More info → Run anyway**.
3. Settings opens on first run. Switch on **Connect Claude Code**, then start a Claude Code session.

Vibeflo lives in the system tray and updates itself: new versions download in the background and install when you quit (or use **Restart to update** in the tray).

The installer is about 270 MB because it carries the instrument recordings for three packs (lofi, ambient, drum & bass); ten more packs download from the **Genre** menu in the tray when you ask for them.

**Disk space:** installed, Vibeflo takes about 650 MB, and your own mix adds about 40 MB with ffmpeg or roughly 350 MB without it. Have at least 1 GB free before you install, plus room for the installer itself (you can delete it afterwards). With too little space the installer stops with "error writing to file".

**Optional:** install [ffmpeg](https://ffmpeg.org/) and put it on your PATH. Vibeflo re-renders every pack for your computer in the background ("your own mix"); with ffmpeg the loops are compact Ogg files, without it they are WAV and about ten times larger. Settings → Music → **Your own mix** turns it off.

### Codex (early)

Vibeflo can follow [OpenAI Codex](https://developers.openai.com/codex) too. Switch on **Connect Codex** in Settings, then run `/hooks` in Codex and trust Vibeflo's hooks. It's new and not yet tested on long real sessions; see the [manual](docs/MANUAL.md#codex-early).

### Cursor and Antigravity (early)

Switches for both are in Settings too. They were built from each tool's docs and haven't been tried in a real session yet. Neither can tell Vibeflo when it is waiting for your approval; the [manual](docs/MANUAL.md#cursor-and-antigravity-early) lists what each one reports.

### macOS (early, untested on real Macs)

Download `Vibeflo-<version>-arm64.dmg` (Apple Silicon) or `-x64.dmg` (Intel) from Releases and drag Vibeflo to Applications. The app isn't notarized, so macOS will refuse to open it at first: open **System Settings → Privacy & Security** and choose **Open Anyway** (or run `xattr -cr /Applications/Vibeflo.app` once). Grant **Accessibility** when asked so your typing can play along; decline and Vibeflo runs on Claude events only. Vibeflo lives in the menu bar.

There are no automatic updates on macOS yet, and there is no uninstaller: switch **Connect Claude Code** (and any other tool you connected) off in Settings before you delete the app, so its hooks come out of that tool's settings.

The full guide is in [docs/MANUAL.md](docs/MANUAL.md).

## Privacy

Everything stays on your computer. The hook server listens on `127.0.0.1` only. Prompt text is pattern-matched in memory for the frustration coach and then dropped: never logged, stored or sent. Keystrokes count only as a rate, never which key. The two things that reach the internet are the pack catalog and the update check, both plain requests to GitHub that carry nothing about you, and both switchable in Settings. Details are in the manual.

## Build from source

```
npm install
npm start                    # run it
npm run dist                 # build the Windows installer into dist/
npm run dist:mac             # macOS disk images (needs a Mac; the "Mac build" GitHub workflow does it for you)
```

`npm run demo` plays a fake session without Claude Code. `npm run release` builds the installer and uploads it to a *draft* GitHub release (needs the GitHub CLI).

## Licence and credits

Vibeflo's code is [MIT](LICENSE). The packs are rendered from recorded instruments that keep their own licences: most are public domain (CC0), and two sets need credit (jRhodes3d, CC BY 4.0, and the Salamander Grand Piano, CC BY 3.0). See [CREDITS.md](CREDITS.md); the same credits are in Settings → Credits.

---

<p align="center"><sub>Made for long sessions with headphones on.</sub></p>
