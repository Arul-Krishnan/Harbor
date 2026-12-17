import { createPackage, listPackage } from "@electron/asar";
import { copyFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const src = "apps/desktop/release/win-unpacked/resources/app.asar.unpacked";
const out = "apps/desktop/release/win-unpacked/resources/app.asar";

// Ensure package.json is in the unpacked dir
const pkgSrc = "apps/desktop/package.json";
const pkgDst = join(src, "package.json");
if (existsSync(pkgSrc)) {
  copyFileSync(pkgSrc, pkgDst);
  console.log("Copied package.json to unpacked dir");
}

await createPackage(src, out);
const files = listPackage(out);
const hasPkg = files.includes("\\package.json");
console.log("Repacked. Files:", files.length, "| has package.json:", hasPkg);
