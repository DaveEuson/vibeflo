// npm run release: builds the installer (npm run dist), then uploads it to a DRAFT GitHub release vX.Y.Z with the files
// the in-app updater reads (latest.yml, the .blockmap). Nobody gets it until you publish the draft on GitHub.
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
const files = [exe, `${exe}.blockmap`, "latest.yml"].map((f) => path.join(dist, f));
const missing = files.filter((f) => !fs.existsSync(f));
if (missing.length) fail(`missing: ${missing.join(", ")} (run npm run dist)`);
const yml = fs.readFileSync(path.join(dist, "latest.yml"), "utf8");
if (/^version: (.+)$/m.exec(yml)?.[1].trim() !== version) fail(`dist/latest.yml isn't for ${version}: run npm run dist`);

execFileSync("gh", ["release", "create", `v${version}`, "--repo", `${build.publish.owner}/${build.publish.repo}`, "--draft", "--target", sha,
  "--title", `Vibeflo ${version}`, "--generate-notes", ...files], { stdio: "inherit" });
console.log(`draft release v${version} made: check it on GitHub, then publish it`);
