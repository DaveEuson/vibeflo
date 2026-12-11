// npm run release: builds the installer (npm run dist), then uploads it to a DRAFT GitHub release vX.Y.Z (made here, or the
// one the Mac build workflow already filled) with the files
// the in-app updater reads (latest.yml, the .blockmap), plus bundled-packs.tar.gz for the Mac build workflow. Nobody gets it until you publish the draft on GitHub.
// Bump "version" in package.json first, commit and push. Needs the GitHub CLI (gh), signed in. The release is tagged at the
// commit you are on (it must be pushed and the tree clean, so the installer was built from what the tag holds).
const path = require("path");
const fs = require("fs");
const { execFileSync } = require("child_process");
const { version, build } = require("../package.json");

const fail = (msg) => { console.error(msg); process.exit(1); };
const git = (...a) => execFileSync("git", a, { encoding: "utf8", cwd: path.join(__dirname, "..") }).trim();
if (git("status", "--porcelain", "--untracked-files=no")) fail("uncommitted changes: commit them, then run npm run release again (the installer must be built from the tagged commit)");
try { git("merge-base", "--is-ancestor", "HEAD", "origin/main"); } catch { fail("HEAD isn't on origin/main: git push first"); }
const sha = git("rev-parse", "HEAD");

const dist = path.join(__dirname, "..", "dist");
const exe = build.nsis.artifactName.replace("${version}", version).replace("${ext}", "exe");
// The bundled packs, for the Mac build workflow: packs/ is gitignored, so its fresh checkout has none.
const bundled = build.files.map((f) => /^packs\/([^/]+)\/\*\*\/\*$/.exec(f)?.[1]).filter(Boolean);
execFileSync("tar", ["-czf", "dist/bundled-packs.tar.gz", "-C", "packs", ...bundled], { cwd: path.join(__dirname, ".."), stdio: "inherit" });
const files = [exe, `${exe}.blockmap`, "latest.yml", "bundled-packs.tar.gz"].map((f) => path.join(dist, f));
const missing = files.filter((f) => !fs.existsSync(f));
if (missing.length) fail(`missing: ${missing.join(", ")} (run npm run dist)`);
const yml = fs.readFileSync(path.join(dist, "latest.yml"), "utf8");
if (/^version: (.+)$/m.exec(yml)?.[1].trim() !== version) fail(`dist/latest.yml isn't for ${version}: run npm run dist`);

// A draft for this version may exist already (the Mac build workflow can attach its .dmg files first): add the Windows
// files to it and move its tag to this commit. A published release is never touched.
const repo = `${build.publish.owner}/${build.publish.repo}`, tag = `v${version}`;
let existing = null;
try { existing = JSON.parse(execFileSync("gh", ["release", "view", tag, "--repo", repo, "--json", "isDraft,targetCommitish,assets"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })); }
catch (e) {   // only "not found" means there is no release yet; anything else (network, sign-in) must not make a second draft
  if (!/release not found/i.test(String(e.stderr ?? ""))) fail(`couldn't check for an existing ${tag} release: ${String(e.stderr || e.message).trim()}`);
}

if (!existing) {
  execFileSync("gh", ["release", "create", tag, "--repo", repo, "--draft", "--target", sha, "--title", `Vibeflo ${version}`, "--generate-notes", ...files], { stdio: "inherit" });
  console.log(`draft release ${tag} made: check it on GitHub, then publish it`);
} else {
  if (!existing.isDraft) fail(`${tag} is already published: bump "version" in package.json for a new release`);
  const others = existing.assets.map((a) => a.name).filter((n) => !files.some((f) => path.basename(f) === n));
  if (existing.targetCommitish !== sha && others.length) console.warn(`note: the draft points at ${existing.targetCommitish.slice(0, 7)}, not this commit; its other files (${others.join(", ")}) were built from there. Rebuild them if that commit is older.`);
  execFileSync("gh", ["release", "edit", tag, "--repo", repo, "--target", sha], { stdio: "inherit" });
  execFileSync("gh", ["release", "upload", tag, "--repo", repo, "--clobber", ...files], { stdio: "inherit" });
  console.log(`Windows files added to the draft release ${tag}: check it on GitHub, then publish it`);
}
