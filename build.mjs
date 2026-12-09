import { build } from "esbuild";
import { execSync } from "node:child_process";
import { readFileSync, mkdirSync, rmSync } from "node:fs";

const manifest = JSON.parse(readFileSync("addon/manifest.json", "utf8"));
await build({
  entryPoints: ["src/index.ts"],
  bundle: true,
  format: "iife",
  globalName: "GreyLit",
  target: "firefox140",
  outfile: "addon/content/greylit.js",
  logLevel: "info",
});
mkdirSync("build", { recursive: true });
const xpi = `build/greylit-${manifest.version}.xpi`;
rmSync(xpi, { force: true });
execSync(`cd addon && zip -qr ../${xpi} . -x '.*'`);
console.log("built", xpi);
