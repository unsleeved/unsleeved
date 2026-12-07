import { build } from "esbuild";
import { copyFileSync, mkdirSync } from "node:fs";

mkdirSync("public", { recursive: true });
await build({
  entryPoints: ["page/main.ts"],
  bundle: true,
  format: "iife",
  target: "es2022",
  outfile: "public/app.js",
});
for (const f of ["index.html", "style.css"]) copyFileSync(`page/${f}`, `public/${f}`);
