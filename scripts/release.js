// npm run release: builds the installer (npm run dist), then uploads it to a DRAFT GitHub release vX.Y.Z with the files
// the in-app updater reads (latest.yml, the .blockmap). Nobody gets it until you publish the draft on GitHub.
// Bump "version" in package.json first. Needs the GitHub CLI (gh), signed in.
const path = require("path");
const fs = require("fs");
const { execFileSync } = require("child_process");
const { version, build } = require("../package.json");

const dist = path.join(__dirname, "..", "dist");
const exe = build.nsis.artifactName.replace("${version}", version).replace("${ext}", "exe");
const files = [exe, `${exe}.blockmap`, "latest.yml"].map((f) => path.join(dist, f));
const missing = files.filter((f) => !fs.existsSync(f));
if (missing.length) { console.error(`missing: ${missing.join(", ")} (run npm run dist)`); process.exit(1); }
const yml = fs.readFileSync(path.join(dist, "latest.yml"), "utf8");
if (!yml.includes(`version: ${version}`)) { console.error(`dist/latest.yml isn't for ${version}: run npm run dist`); process.exit(1); }

execFileSync("gh", ["release", "create", `v${version}`, "--repo", `${build.publish.owner}/${build.publish.repo}`, "--draft",
  "--title", `Vibeflo ${version}`, "--generate-notes", ...files], { stdio: "inherit" });
console.log(`draft release v${version} made: check it on GitHub, then publish it`);
