// Usage: npm run release -- 0.3.0
// Sets the version, writes updates.json (read by Zotero's update check) and commits.
// Pushing to main makes GitHub Actions build the .xpi, tag v<version> and publish the release.
import { readFileSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { writeUpdates } from "./updates.mjs";

const version = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(version ?? "")) throw new Error("Give a version: npm run release -- 0.3.0");
const sh = (c) => execSync(c, { stdio: "inherit" });

const manifest = JSON.parse(readFileSync("addon/manifest.json", "utf8"));
manifest.version = version;
writeFileSync("addon/manifest.json", JSON.stringify(manifest, null, 2) + "\n");
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
pkg.version = version;
writeFileSync("package.json", JSON.stringify(pkg, null, 2) + "\n");
writeUpdates(manifest);

sh("npm test");
sh("npm run build");
sh(`git add -A && git commit -m "Release ${version}"`);
console.log(`\nNow: git push (GitHub Actions publishes the release)`);

