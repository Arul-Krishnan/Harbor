const fs = require("fs");
const s = fs.readFileSync("apps/desktop/out/main/index.js", "utf8");
const matches = [...s.matchAll(/require\(["']([^"'.][^"']*)["']\)/g)].map(x => x[1]);
const unique = [...new Set(matches)].sort();
console.log("External requires in main bundle:");
unique.forEach(r => console.log(" ", r));
if (unique.includes("chokidar")) process.exit(1);
console.log("\nOK: chokidar is bundled (not external)");
