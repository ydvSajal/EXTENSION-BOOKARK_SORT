import { build } from "esbuild";
import { cpSync, rmSync } from "node:fs";

rmSync("dist", { recursive: true, force: true });

await build({
  entryPoints: ["src/background.ts", "src/popup.ts", "src/sidepanel.ts", "src/dashboard.ts"],
  bundle: true,
  format: "esm",
  outdir: "dist",
  target: "chrome120",
  minify: true,
});

cpSync("public", "dist", { recursive: true });
console.log("Built to dist/");
