// @vitest-environment jsdom
/** Who is surprised as a fight starts, and how long that lasts. */
import "fake-indexeddb/auto";
import type { Item } from "@owlbear-rodeo/sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@owlbear-rodeo/sdk", () => import("./fakeOwlbear"));

import { table } from "./fakeOwlbear";
import { stealthRolled } from "../src/dm/automation";
import { loadCalls } from "../src/dm/callStore";
import { addTokens, advanceTurn, beginCombat, loadCombat, placeInOrder, rollSaves } from "../src/dm/fightStore";
import { MONSTER_KEY } from "../src/dm/instances";
import type { Monster } from "../src/dm/monster";
import { dmSet } from "../src/dm/store";
import { type Fighter, fightersOf, setSurprised, surprisedIn, unaware } from "../src/dm/surprise";
import { BUBBLES_KEY, LINK_KEY, VITALS_KEY } from "../src/obr/ids";

const GOBLIN = { id: "custom:goblin", name: "Goblin", size: "Small", type: "humanoid", cr: 0.25, ac: 15, hp: 7, speed: { walk: 30 }, abilities: { str: 8, dex: 14, con: 10, int: 10, wis: 8, cha: 8 }, skills: { stealth: 6 }, senses: { passivePerception: 9 }, actions: [] } as unknown as Monster;
const image = (id: string, metadata: Record<string, unknown>) => ({ id, type: "IMAGE", name: id, visible: true, metadata, layer: "CHARACTER", position: { x: 0, y: 0 }, image: { url: `https://x/${id}.png`, width: 10, height: 10, mime: "image/png" } }) as unknown as Item;
const goblin = (id: string, hp = 7) => image(id, { [MONSTER_KEY]: { v: 2, u: `u-${id}`, t: id, m: "custom:goblin", mn: "Goblin", n: id, c: 0 }, [BUBBLES_KEY]: { health: hp, "max health": 7, "temporary health": 0, "armor class": 15 } });
const hero = (id: string, passive?: number) =>
  image(id, {
    [LINK_KEY]: { characterId: `ch-${id}`, name: id, ownerId: "p1" },
    [VITALS_KEY]: { hp: 20, maxHp: 24, tempHp: 0, ac: 15, ...(passive === undefined ? {} : { passive: [passive, 10, 10] }), updatedAt: 1 },
    [BUBBLES_KEY]: { health: 20, "max health": 24, "temporary health": 0, "armor class": 15 },
  });
const state = async () => (await loadCombat())!;
const idOf = async (token: string) => (await state()).combatants.find((c) => c.tokenId === token)!.id;
const now = async () => {
  const s = await state();
  return surprisedIn(s).map((id) => s.combatants.find((c) => c.id === id)!.tokenId);
};
async function lineUp(...items: Item[]) {
  table.setItems(items);
  await addTokens(items.map((i) => i.id));
  for (const [k, i] of items.entries()) await placeInOrder(await idOf(i.id), k);
}

beforeEach(async () => {
  table.reset();
  localStorage.clear();
  await dmSet("custom-monsters", [GOBLIN]);
  await dmSet("settings", { rollVisibility: "self" });
  await dmSet("calls", []);
});

describe("who notices nobody", () => {
  const who = (name: string, passive?: number): Fighter => ({ id: name, name, side: "party", passive });

  it("is surprised, if even the worst of those who hid is as good as their passive Perception", () => {
    const party = [who("ann", 9), who("ben", 12), who("cat", 15), who("dan")];
    expect(unaware([14, 12, 19], party)).toEqual(["ann", "ben"]);
    // One clumsy goblin gives them all away
    expect(unaware([14, 5, 19], party)).toEqual([]);
    expect(unaware([], party)).toEqual([]);
  });

  it("everyone in the turn order is listed with theirs, but not who's down", async () => {
    await lineUp(hero("ann", 13), goblin("g1"), goblin("g2", 0), hero("ben"));
    expect((await fightersOf(await state(), table.items)).map((f) => [f.name, f.side, f.passive])).toEqual([
      ["ann", "party", 13],
      ["g1", "monsters", 9],
      ["ben", "party", undefined],
    ]);
  });
});

describe("being surprised", () => {
  it("lasts until their own first turn is over, whenever that is", async () => {
    await lineUp(hero("ann"), goblin("g1"), hero("ben"));
    await setSurprised(await state(), [await idOf("ann"), await idOf("ben")]);
    await beginCombat();
    expect(await now()).toEqual(["ann", "ben"]);
    await advanceTurn();
    expect(await now()).toEqual(["ben"]);
    await advanceTurn();
    expect(await now()).toEqual(["ben"]);
    await advanceTurn();
    expect(await now()).toEqual([]);
  });

  it("can be changed: one more, one less, nobody", async () => {
    await lineUp(hero("ann"), goblin("g1"), hero("ben"));
    const [ann, ben, g1] = [await idOf("ann"), await idOf("ben"), await idOf("g1")];
    await setSurprised(await state(), [ann, ben]);
    await setSurprised(await state(), [ben, g1]);
    expect((await now()).sort()).toEqual(["ben", "g1"]);
    await setSurprised(await state(), []);
    expect(await now()).toEqual([]);
  });
});

describe("monsters' Stealth", () => {
  it("rolled against somebody isn't compared twice, and a single monster's is a monster's", async () => {
    await lineUp(hero("ann", 13), goblin("g1"));
    const out = await rollSaves([{ combatant: await idOf("g1") }], { kind: "check", ability: "dexterity", skill: "stealth" }, undefined, "the party's passive Perception", true);
    expect(out).toHaveLength(1);
    const card = (JSON.parse(localStorage.getItem("dcs.log.room-1") ?? localStorage.getItem(Object.keys(localStorage).find((k) => k.startsWith("dcs.log"))!) ?? "[]") as Parameters<typeof stealthRolled>[0][])[0];
    expect([card.title, card.subtitle, card.character.id]).toEqual(["Stealth check", "against the party's passive Perception", "monster:g1"]);
    await stealthRolled(card);
    expect(await loadCalls()).toEqual([]);
    await stealthRolled({ ...card, subtitle: undefined });
    expect((await loadCalls()).map((c) => c.done!.lines[0])).toEqual([expect.stringMatching(/^g1 hides with \d+\. (Notices: ann \(13\)|Nobody notices\. Passive Perception: ann \(13\))\.$/)]);
  });
});
