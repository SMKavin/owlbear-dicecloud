/**
 * The extension's two pictures: a small white one in the room's toolbar, and a
 * large one in colour in the list of extensions.
 */
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const at = (path: string) => new URL(`../${path}`, import.meta.url);

describe("the extension's icons", () => {
  it("the toolbar's is white and nothing else: Owlbear seems to go by its shape, so what's painted on top in another colour is lost", () => {
    const svg = readFileSync(at("public/icon.svg"), "utf8");
    const colours = [...svg.matchAll(/\b(?:fill|stroke)="([^"]+)"/g)].map((m) => m[1]).filter((c) => c !== "none");
    expect(new Set(colours)).toEqual(new Set(["#fff"]));
  });

  it("the manifest has one for the list and another for the toolbar, and both are there", () => {
    const named = [...readFileSync(at("scripts/write-manifest.mjs"), "utf8").matchAll(/icon: `\$\{base\}([^`]+)`/g)].map((m) => m[1]);
    expect(named).toEqual(["icon-large.svg", "icon.svg"]);
    expect(named.filter((file) => !existsSync(at(`public/${file}`)))).toEqual([]);
  });
});
