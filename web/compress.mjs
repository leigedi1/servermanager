// Run after Vite has resolved dynamic preload imports and asset URLs.
import { gzipSync } from "node:zlib";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
const dir = new URL("./dist/assets/", import.meta.url);
for (const name of readdirSync(dir)) {
  if (!/\.(js|css)$/.test(name)) continue;
  const file = new URL(name, dir);
  writeFileSync(
    new URL(name + ".gz", dir),
    gzipSync(readFileSync(file), { level: 9 }),
  );
}
