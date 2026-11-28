// Adds (or with --remove, removes) Vibeflo's http hooks in the user-level Claude Code settings. The app does the same
// from Settings → Claude Code; see hooks.js.
const hooks = require("../hooks.js");
const remove = process.argv.includes("--remove");
hooks.set(!remove);
console.log(`${remove ? "removed" : "installed"} Vibeflo hooks in ${hooks.file()} (backup: settings.json.vibeflo.bak)`);
