import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import * as nodeModule from "node:module";
/** Plain JavaScript for browsers, made with Node only: types removed, ".ts" imports renamed. */
const { stripTypeScriptTypes } = nodeModule as unknown as { stripTypeScriptTypes(code: string): string };
const src = new URL("../src/", import.meta.url), dist = new URL("../dist/", import.meta.url);
mkdirSync(dist, { recursive: true });
for (const f of readdirSync(src)) {
  const js = stripTypeScriptTypes(readFileSync(new URL(f, src), "utf8")).replace(/(from ")(\.\/[a-z]+)\.ts"/g, '$1$2.js"').replace(/[ \t]+$/gm, "");
  writeFileSync(new URL(f.replace(/\.ts$/, ".js"), dist), js);
}
