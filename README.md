# Vibeflo

Hear what [Claude Code](https://claude.com/claude-code) is doing without watching the terminal. Vibeflo is a tray app that turns your sessions into a live soundtrack: the music dips when Claude is waiting for your permission, turns dark when commands keep failing, and winds down when the work is finished.

In between it follows the work: reading and thinking stay soft, edits bring the beat in, a passing test or a commit gets a stinger. Your typing plays along in the song's key. When a work block ends, Vibeflo turns it into a short song that tells the story of the session.

Windows 10/11 (x64); macOS (Apple Silicon and Intel) is early and still untested on real Macs. Free and open source (MIT). Vibeflo is an independent project: it is not made by or endorsed by Anthropic.

## Install

1. Download `Vibeflo-Setup-<version>.exe` from [Releases](https://github.com/DaveEuson/vibeflo/releases) and run it. It installs for your user only, no admin prompt.
2. Windows SmartScreen will warn that the app is from an unknown publisher: the installer isn't code-signed yet. Choose **More info → Run anyway**.
3. Settings opens on first run. Switch on **Connect Claude Code**: Vibeflo adds its hooks to `~/.claude/settings.json` (a backup is kept, your own hooks stay). Then start a Claude Code session.

**Codex (early):** Vibeflo can follow [OpenAI Codex](https://developers.openai.com/codex) too. Switch on **Connect Codex** in Settings, then run `/hooks` in Codex and trust Vibeflo's hooks. It's new and not yet tested on long real sessions; see the [manual](docs/MANUAL.md#codex-early).

**macOS (early):** download `Vibeflo-<version>-arm64.dmg` (Apple Silicon) or `-x64.dmg` (Intel) from Releases and drag Vibeflo to Applications. The app isn't notarized, so macOS will refuse to open it at first: open **System Settings → Privacy & Security** and choose **Open Anyway** (or run `xattr -cr /Applications/Vibeflo.app` once). Grant **Accessibility** when asked so your typing can play along; decline and Vibeflo runs on Claude events only. Vibeflo lives in the menu bar. There are no automatic updates on macOS yet, and there is no uninstaller: switch **Connect Claude Code** (and **Connect Codex**) off in Settings before you delete the app, so its hooks come out of `~/.claude/settings.json` (and `~/.codex/hooks.json`).

Vibeflo lives in the system tray. The installer is about 270 MB because it carries the instrument recordings for three packs (lofi, ambient, drum & bass); ten more packs download from the widget's genre menu when you ask for them.

**Disk space:** installed, Vibeflo takes about 650 MB, and your own mix adds about 40 MB with ffmpeg or roughly 350 MB without it. Have at least 1 GB free before you install, plus room for the installer itself (you can delete it afterwards). With too little space the installer stops with "error writing to file".

**Optional:** install [ffmpeg](https://ffmpeg.org/) and put it on your PATH. Vibeflo re-renders every pack for your computer in the background ("your own mix"); with ffmpeg the loops are compact Ogg files, without it they are WAV and about ten times larger. Settings → Music → **Your own mix** turns it off.

## What you get

- **Hear when Claude needs you:** the music dips for a permission prompt until you answer, and winds down when Claude finishes.
- **A mood-driven soundtrack:** 13 packs from extreme-focus drones to drum & bass, one level dial from softer to harder, a DJ that mixes in new melodies and sections.
- **Several sessions:** the session you last prompted leads, the others join as quieter instruments.
- **Session songs:** a 2–4 minute MP3 per work block, with a timeline of the moments (struggle, breakthrough, commit). Optional lyrics and a sung vocal, both off by default.
- **FL Studio export** of a song: stems, MIDI, and a project if you give it a template.
- **Every extra has a switch** in Settings: coach, lyrics, vocals, MIDI out, the widget's DJ, updates.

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
