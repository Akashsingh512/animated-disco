// Lists licences of all production dependencies and flags ones that need attention
// for commercial use. Run: npm run licenses
import { execFileSync } from "node:child_process";
const out = execFileSync(process.execPath, ["node_modules/license-checker-rseidelsohn/lib/cli.js", "--production", "--json", "--excludePrivatePackages"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const data = JSON.parse(out);
const byLicense = {};
for (const [pkg, info] of Object.entries(data)) {
  const lic = Array.isArray(info.licenses) ? info.licenses.join(" OR ") : String(info.licenses);
  (byLicense[lic] ??= []).push(pkg);
}
const permissive = /^(MIT|ISC|Apache-2\.0|BSD-2-Clause|BSD-3-Clause|0BSD|BlueOak-1\.0\.0|CC0-1\.0|Unlicense|Python-2\.0|CC-BY-4\.0|\(MIT OR CC0-1\.0\)|MIT\*?|\(BSD-3-Clause OR GPL-2\.0\)|Apache-2\.0 OR MIT|MIT OR Apache-2\.0)$/;
console.log(`${Object.keys(data).length} production packages\n`);
for (const [lic, pkgs] of Object.entries(byLicense).sort((a, b) => b[1].length - a[1].length)) {
  const flag = permissive.test(lic) ? "  " : "!!";
  console.log(`${flag} ${lic} (${pkgs.length})${flag === "!!" ? ": " + pkgs.join(", ") : ""}`);
}
