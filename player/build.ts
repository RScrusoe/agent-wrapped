// Bundles the player (three.js included) into one self-contained HTML template.
// --check: bundle in memory only, to validate imports and syntax without writing files.
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

const root = import.meta.dir;
const check = process.argv.includes("--check");

const result = await Bun.build({
  entrypoints: [join(root, "src/main.js")],
  target: "browser",
  format: "esm",
  minify: !check,
});

if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}

const bundle = (await result.outputs[0].text()).replace(/<\/script/gi, "<\\/script");
if (check) {
  console.log(`build:check ok (${(bundle.length / 1024).toFixed(0)} KB)`);
  process.exit(0);
}

const template = await Bun.file(join(root, "index.html")).text();
if (!template.includes("/*__BUNDLE__*/")) throw new Error("index.html is missing the /*__BUNDLE__*/ placeholder");
const html = template.replace("/*__BUNDLE__*/", () => bundle);
await mkdir(join(root, "dist"), { recursive: true });
await Bun.write(join(root, "dist/wrapped.template.html"), html);
console.log(`wrote player/dist/wrapped.template.html (${(html.length / 1024).toFixed(0)} KB)`);
