/** Location keys written on the map: pasted ones leave the others and their places alone. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Item, Text } from "@owlbear-rodeo/sdk";
import { type Planned, merged, planImport, readKeys } from "../src/dm/keyImport";
import { MLK_KEY, locationKeys } from "../src/obr/locationKeys";
import { addKeys, buildKey, changeKeys, keyStyle, middleAt } from "../src/obr/placeItems";
import { table } from "./fakeOwlbear";

// The real builder, so an item is as Owlbear gets it
vi.mock("@owlbear-rodeo/sdk", async () => {
  const { TextBuilder } = await vi.importActual<typeof import("../node_modules/@owlbear-rodeo/sdk/lib/builders/TextBuilder")>("../node_modules/@owlbear-rodeo/sdk/lib/builders/TextBuilder");
  return { ...(await import("./fakeOwlbear")), buildText: () => new TextBuilder({ id: "gm" } as never) };
});

const content = (p: Planned) => ({ name: p.key.name, description: p.key.description, playerInfo: p.key.playerInfo, shared: p.key.shared === true });
const text = (n: string, title: string) => `- name: "${n}"\n  description: |\n    # ${title}\n    **Notes:** Written again.\n`;

function onMap(name: string, description: string, x: number, more: Partial<Item> = {}): Item {
  const item = buildKey({ name, description, playerInfo: `Seen in ${name}`, shared: name === "2" }, { x, y: 40 }, { hidden: true, id: `key-${name}` });
  return { ...item, ...more };
}

describe("keys on the map", () => {
  beforeEach(() => {
    table.reset();
    table.setItems([
      onMap("1", "# The Gate", 10),
      onMap("2", "# The Well", 20, { rotation: 30, visible: true }),
      onMap("7", "# The Tower", 70),
      { id: "bob", type: "IMAGE", name: "Bob", layer: "CHARACTER", visible: true, position: { x: 5, y: 5 }, metadata: {} } as unknown as Item,
    ]);
  });

  it("changes the texts of those that are there, and nothing else", async () => {
    const before = structuredClone(table.items);
    const { keys } = await readKeys(text("2", "The Dry Well") + text("9", "The Barn"));
    const plan = planImport(keys, locationKeys(table.items));
    expect(plan.map((p) => p.state)).toEqual(["changed", "new"]);
    await changeKeys(new Map(plan.filter((p) => p.on).map((p) => [p.on!.id, merged(p.key, p.on!)])));
    const after = table.items;
    expect(after.map((i) => i.id)).toEqual(before.map((i) => i.id));
    for (const old of before) {
      const now = table.item(old.id);
      if (old.id === "key-2") {
        expect(now.metadata[MLK_KEY]).toEqual({ locationKey: "# The Dry Well\n**Notes:** Written again.", playerInfo: "Seen in 2", isPlayerVisible: true });
        expect({ ...now, metadata: {} }).toEqual({ ...old, metadata: {} });
      } else expect(now).toEqual(old);
    }
  });

  it("puts those with a place on the map, ten at a time, looking like the ones that are there", async () => {
    table.edit("key-1", (i) => {
      (i as Text).text.style.fillColor = "gold";
      (i as Text).text.style.fontSize = 60;
    });
    const written = Array.from({ length: 23 }, (_, i) => `${text(String(i + 10), `Room ${i}`)}  position: { x: ${i * 100}, y: 7 }\n`).join("");
    const { keys } = await readKeys(written);
    const plan = planImport(keys, locationKeys(table.items));
    const writes = table.writes;
    await addKeys(plan.map((p) => ({ key: content(p), position: p.key.position!, hidden: true })));
    expect(table.writes - writes).toBe(3);
    const all = locationKeys(table.items);
    expect(all).toHaveLength(26);
    const last = table.items.find((i) => (i as Text).text?.richText?.[0] && JSON.stringify((i as Text).text.richText).includes('"32"')) as Text;
    expect(last.position).toEqual({ x: 2200, y: 7 });
    expect(last.visible).toBe(false);
    expect(last.text.style).toMatchObject({ fillColor: "gold", fontSize: 60, strokeColor: "white" });
    expect(last.metadata[MLK_KEY]).toEqual({ locationKey: "# Room 22\n**Notes:** Written again.", playerInfo: "", isPlayerVisible: false });
  });

  it("gives a number that stands beside its text another number, and leaves what it doesn't know in place", async () => {
    table.edit("key-7", (i) => {
      i.metadata[MLK_KEY] = { ...(i.metadata[MLK_KEY] as object), isPlayerEditable: true };
    });
    await changeKeys(new Map([["key-7", { name: "7b" }]]));
    const key = table.item("key-7") as Text;
    expect(key.text.richText).toEqual([{ type: "paragraph", children: [{ text: "7b" }] }]);
    expect(key.metadata[MLK_KEY]).toEqual({ locationKey: "# The Tower", playerInfo: "Seen in 7", isPlayerVisible: false, isPlayerEditable: true });
  });

  it("puts the middle of a number where the click was", () => {
    const style = keyStyle([]);
    expect(style).toMatchObject({ fillColor: "red", fontSize: 120 });
    const one = middleAt("7", { x: 1000, y: 1000 }, style);
    const two = middleAt("10", { x: 1000, y: 1000 }, style);
    expect(one.y).toBe(910);
    expect(1000 - two.x).toBeCloseTo(2 * (1000 - one.x));
  });
});
