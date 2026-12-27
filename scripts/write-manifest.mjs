// Writes dist/manifest.json after the Vite build.
// Owlbear Rodeo resolves manifest paths from the root of the site that hosts
// the extension, so every path is prefixed with BASE_PATH (default "/").
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));

let base = process.env.BASE_PATH || "/";
if (!base.startsWith("/")) base = "/" + base;
if (!base.endsWith("/")) base = base + "/";

const manifest = {
  name: "DiceCloud Sheets",
  version: pkg.version,
  manifest_version: 1,
  author: "DiceCloud Sheets for Owlbear",
  description:
    "Use your DiceCloud character sheet in Owlbear Rodeo: roll checks, attacks and spells, track HP, slots and resources.",
  icon: `${base}icon.svg`,
  background_url: `${base}background.html`,
  action: {
    title: "DiceCloud Sheet",
    icon: `${base}icon.svg`,
    popover: `${base}index.html`,
    width: 440,
    height: 780,
  },
  // Without it the DM has to press play a second time, inside the video
  permissions: [{ name: "autoplay", reason: "Play a place's music when the DM presses its button" }],
};

if (manifest.description.length > 128) {
  throw new Error(`Manifest description is ${manifest.description.length} characters, max is 128`);
}
if (manifest.name.length > 45) {
  throw new Error("Manifest name is too long");
}

const out = resolve(root, "dist", "manifest.json");
if (!existsSync(resolve(root, "dist"))) {
  throw new Error("dist/ does not exist, run vite build first");
}
writeFileSync(out, JSON.stringify(manifest, null, 2) + "\n");
console.log(`Wrote ${out} (base ${base})`);
