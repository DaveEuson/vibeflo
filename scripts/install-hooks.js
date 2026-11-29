// Adds (or with --remove, removes) Vibeflo's http hooks in the user-level Claude Code settings. The app does the same
// from Settings → Claude Code; see hooks.js.
const hooks = require("../hooks.js");
const remove = process.argv.includes("--remove");
const had = require("fs").existsSync(hooks.file());
if (remove && !had) { console.log(`no ${hooks.file()}: nothing to remove`); process.exit(0); }
hooks.set(!remove);
console.log(`${remove ? "removed" : "installed"} Vibeflo hooks in ${hooks.file()}${had ? " (backup: settings.json.vibeflo.bak)" : ""}`);
