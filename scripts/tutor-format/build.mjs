import { mkdir, readdir, readFile, writeFile, copyFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
const output = path.resolve(here, "../../static/vendor/tutor-format");
const fonts = path.join(output, "fonts");
const dist = path.join(here, "node_modules/katex/dist");

await mkdir(fonts, { recursive: true });
await build({
  entryPoints: [path.join(here, "renderer.mjs")],
  outfile: path.join(output, "format.min.js"),
  bundle: true,
  minify: true,
  format: "iife",
  globalName: "StudyTutorFormat",
  legalComments: "inline",
});

const css = await readFile(path.join(dist, "katex.min.css"), "utf8");
const modernCss = css.replace(/,url\(["']?fonts\/[^'")]+\.(?:woff|ttf)["']?\)\s*format\(["'][^"']+["']\)/g, "");
await writeFile(path.join(output, "katex.min.css"), modernCss);
for (const font of await readdir(path.join(dist, "fonts"))) {
  if (font.endsWith(".woff2")) {
    await copyFile(path.join(dist, "fonts", font), path.join(fonts, font));
  }
}

const lock = JSON.parse(await readFile(path.join(here, "package-lock.json"), "utf8"));
const notices = [];
for (const [directory, pkg] of Object.entries(lock.packages)) {
  if (!directory || pkg.dev) continue;
  const location = path.join(here, directory);
  const license = (await readdir(location)).find(name => /^licen[cs]e(?:[.\-]|$)/i.test(name));
  const name = directory.split("node_modules/").at(-1);
  if (!license) throw new Error("Missing license file for " + name);
  notices.push(name + " " + pkg.version + "\n" + await readFile(path.join(location, license), "utf8"));
}
await writeFile(path.join(output, "LICENSES.txt"), notices.join("\n\n"));

