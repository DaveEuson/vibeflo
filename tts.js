// Vocals: each lyric line spoken by the computer's own voice (Windows speech or macOS `say`), one WAV per line.
// Local only: nothing is sent anywhere. The engine pitches, chops and effects them to fit the song.
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");

const run = (cmd, args) => new Promise((resolve, reject) =>
  execFile(cmd, args, { timeout: 120000, windowsHide: true }, (err, out) => (err ? reject(new Error(err.killed ? "timed out" : err.message.split("\n")[0])) : resolve(out))));
const ps = (args) => run("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(__dirname.replace(/app\.asar$/, "app.asar.unpacked"), "tts.ps1"), ...args]);

// The installed voices' names, for the voice picker.
async function voices() {
  if (process.platform === "win32") return (await ps(["-List"])).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  if (process.platform === "darwin") return (await run("say", ["-v", "?"])).split("\n").map((l) => l.split(/\s{2,}/)[0].trim()).filter(Boolean);
  return [];
}

// lines: [{ text, rate }] (rate -10..10, 0 = normal). dir: a scratch folder of ours. voice: a name from voices(), or "".
// -> [Buffer | null] in the same order.
async function speak(lines, dir, voice = "") {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const jobs = lines.map((l, i) => ({ text: String(l.text).replace(/[\r\n]+/g, " ").slice(0, 200), rate: Math.max(-10, Math.min(10, l.rate | 0)), out: path.join(dir, `${i}.wav`) }));
  try {
    if (process.platform === "win32") {
      const job = path.join(dir, "job.json");
      fs.writeFileSync(job, JSON.stringify(jobs));
      await ps(["-Job", job, ...(voice ? ["-Voice", voice] : [])]);
    } else if (process.platform === "darwin") {
      for (const [i, j] of jobs.entries()) {   // text from a file, so a line starting with "-" isn't read as an option
        const txt = path.join(dir, `${i}.txt`);
        fs.writeFileSync(txt, j.text);
        await run("say", [...(voice ? ["-v", voice] : []), "-r", String(Math.round(175 * 1.07 ** j.rate)), "-f", txt, "-o", j.out, "--file-format=WAVE", "--data-format=LEI16@22050"]);
      }
    } else throw new Error("no system voice on this platform");
    return jobs.map((j) => { try { return fs.readFileSync(j.out); } catch { return null; } });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

module.exports = { speak, voices };
