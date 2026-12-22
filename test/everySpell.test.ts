// @vitest-environment jsdom
/**
 * Every spell of the library, cast from a sheet: its effect goes on the
 * right creatures in the turn order (or on the sheet), does there what its
 * entry says, takes its caster's concentration if it needs it, and is gone
 * without a trace when it ends. With every choice it gives, and with every
 * slot it can be cast with.
 */
import "fake-indexeddb/auto";
import type { Item } from "@owlbear-rodeo/sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@owlbear-rodeo/sdk", () => import("./fakeOwlbear"));

import { rawFixture } from "./helpers";
import { table } from "./fakeOwlbear";
import type { ApiCreatureResponse } from "../src/dicecloud/types";
import { localRoller } from "../src/engine/dice";
import { d20Mods, damageMods, situationKey } from "../src/engine/situation";
import { addTokens, beginCombat, endEffect, loadCombat, placeInOrder, stopConcentrating } from "../src/dm/fightStore";
import { conditionsByToken } from "../src/dm/conditions";
import { MONSTER_KEY } from "../src/dm/instances";
import type { Monster } from "../src/dm/monster";
import { dmSet } from "../src/dm/store";
import { onToken } from "../src/dm/combat";
import { BUBBLES_KEY, LINK_KEY, VITALS_KEY } from "../src/obr/ids";
import { readBubbleStats } from "../src/obr/bubbles";
import { makeRoll } from "../src/obr/makeRoll";
import { type EffectDef, SPELL_DEFS, againOf, concOf, condsOf, fxOf, heldBy, isInstant, mineOf, mostOf, paramsOf, parentOf, roundsOf, sameEffect, hitOf } from "../src/rules";
import { list } from "../src/rules/build";
import { CharacterStore } from "../src/sheet/store";
import { DEFAULT_SETTINGS } from "../src/storage";
import { endingsOf, followOf, putSelf } from "../src/ui/effects/after";
import { placeEffect } from "../src/ui/effects/place";

const ID = "TestCreature12345";
const LIST = "p0059xxxxxxxxxxx";
/** Everything that can be cast: not what only follows from another spell. */
const SPELLS = SPELL_DEFS.filter((d) => d.lv !== undefined && !parentOf(d) && !SPELL_DEFS.some((x) => x.after === d.name));

/** The test character, with every spell there is and a slot of each level. */
function wizard(): ApiCreatureResponse {
  const raw = rawFixture();
  const props = raw.creatureProperties as Record<string, unknown>[];
  const root = { id: ID, collection: "creatures" };
  SPELLS.forEach((d, i) =>
    props.push({
      _id: `spell${i}`,
      type: "spell",
      tags: [],
      root,
      parentId: LIST,
      left: 118 + (i + 1) / 10000,
      right: 118 + (i + 1.5) / 10000,
      name: d.name,
      level: d.lv,
      prepared: true,
      concentration: concOf(d, paramsOf(d, { pick: d.picks?.[0] })) || undefined,
      target: "singleTarget",
      actionType: "action",
    }),
  );
  for (let n = 1; n <= 9; n++) {
    const at = 35 + n / 10;
    props.push({ _id: `slot${n}`, type: "attribute", tags: [], root, left: at, right: at + 0.05, name: `Level ${n} Spell Slots`, variableName: `testSlots${n}`, attributeType: "spellSlot", spellSlotLevel: { calculation: `${n}`, value: n }, baseValue: { calculation: "4000" }, total: 4000, value: 4000, reset: "longRest" });
  }
  return raw;
}

const OGRE = { id: "custom:ogre", name: "Ogre", size: "Large", type: "giant", cr: 2, ac: 11, hp: 59, speed: { walk: 40 }, abilities: { str: 19, dex: 8, con: 16, int: 5, wis: 7, cha: 7 }, actions: [] } as unknown as Monster;
const image = (id: string, metadata: Record<string, unknown>) => ({ id, type: "IMAGE", name: id, visible: true, metadata, layer: "CHARACTER", position: { x: 0, y: 0 }, image: { url: `https://x/${id}.png`, width: 10, height: 10, mime: "image/png" } }) as unknown as Item;
const ogre = (id: string) => image(id, { [MONSTER_KEY]: { v: 2, u: `u-${id}`, t: id, m: "custom:ogre", mn: "Ogre", n: id, c: 0 }, [BUBBLES_KEY]: { health: 50, "max health": 59, "temporary health": 0, "armor class": 11, hide: true } });
const WIZARD = "wizard";
const wizardToken = () => image(WIZARD, { [LINK_KEY]: { characterId: ID, name: "Thorin", ownerId: "gm" }, [VITALS_KEY]: { hp: 34, maxHp: 44, tempHp: 5, ac: 18, updatedAt: 1 }, [BUBBLES_KEY]: { health: 34, "max health": 44, "temporary health": 5, "armor class": 18 } });

let store: CharacterStore;
const combatants = new Map<string, string>();
const whose = (token: string) => ({ combatant: combatants.get(token), token, character: token === WIZARD ? ID : undefined, name: token });
const conditions = (token: string) => conditionsByToken(table.items).get(token) ?? [];
const hp = (token: string) => {
  const b = readBubbleStats(table.item(token).metadata);
  return [b.hp, b.maxHp, b.tempHp];
};

beforeEach(async () => {
  table.reset();
  localStorage.clear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(wizard()), { status: 200, headers: { "Content-Type": "application/json" } })),
  );
  await dmSet("custom-monsters", [OGRE]);
  await dmSet("settings", { rollVisibility: "self" });
  store = new CharacterStore(ID, { settings: DEFAULT_SETTINGS, account: undefined });
  await store.load({ live: false });
  table.setItems([wizardToken(), ogre("o1"), ogre("o2")]);
  await addTokens([WIZARD, "o1", "o2"]);
  for (const [k, t] of [WIZARD, "o1", "o2"].entries()) await placeInOrder((await loadCombat())!.combatants.find((c) => c.tokenId === t)!.id, k);
  await beginCombat();
  await table.settle();
  for (const c of (await loadCombat())!.combatants) combatants.set(c.tokenId!, c.id);
});

async function cast(def: EffectDef, slot: number | undefined) {
  const prop = store.char!.props.find((p) => p.type === "spell" && p.name === def.name && p._id.startsWith("spell"))!;
  return makeRoll({
    store,
    player: { id: "gm", name: "Gina", color: "#f00" },
    job: { kind: "cast", propId: prop._id, options: slot && def.lv ? { slotId: `slot${slot}` } : { withoutSlot: true } },
    chosen: 0,
    visibility: "public",
    situation: [],
    roller: localRoller,
    choose: async (options) => [options[0].id],
  });
}

/** Whether what an entry changes is really there for whoever has it. */
function works(def: EffectDef, pick: string | undefined, level: number, num: number | undefined, on: ReturnType<typeof onToken>) {
  const fx = fxOf(def, paramsOf(def, { pick, level, num }));
  for (const kind of ["attack", "check", "save"] as const) {
    for (const m of list(fx[kind])) {
      if (m.offer || m.say) continue;
      const of = m.of?.[0];
      const mods = d20Mods(on, { kind, ability: of, skill: of, attack: m.by });
      if (m.adv === 1) expect(mods.gives.length, `${def.name}: advantage`).toBeGreaterThan(0);
      if (m.adv === -1) expect(mods.takes.length, `${def.name}: disadvantage`).toBeGreaterThan(0);
      if (m.die) expect(mods.dice.some((d) => d.size === Math.abs(m.die!)), `${def.name}: a die`).toBe(true);
      if (m.fail) expect(mods.fails.length, `${def.name}: fails`).toBeGreaterThan(0);
    }
  }
  for (const d of list(fx.damage)) if (!d.offer && !d.half) expect(damageMods(on, d.by ?? ["weapon"]).extra.length, `${def.name}: damage`).toBeGreaterThan(0);
}

/** One way to cast it: with which choice, and which slot (none: at its own level). */
interface Way {
  def: EffectDef;
  pick?: string;
  slot?: number;
}

/** Cast it, put its effect where it goes, look at everything it does, and end it. Returns where it went. */
async function through({ def, pick, slot }: Way): Promise<"self" | "place" | "ask" | "instant"> {
  const name = [def.name, pick && `(${pick})`, slot && `with a level ${slot} slot`].filter(Boolean).join(" ");
  const { after, card } = await cast(def, slot);
  expect(card.entries.filter((e) => e.kind === "error"), name).toEqual([]);
  expect(after.did, name).toMatchObject({ kind: "spell", name: def.name });
  const level = slot && def.lv ? slot : (def.lv ?? 0);
  expect(after.did!.level, name).toBe(level);
  const p = paramsOf(def, { pick, level });
  const first = paramsOf(def, { pick: def.picks?.[0], level });
  const needsConc = concOf(def, p);
  const ends = endingsOf(after, card);
  expect(ends).toContain("cast");
  const its = hitOf(def, paramsOf(def));
  expect(ends.includes("harm"), name).toBe(def.on === "foe" || (!!its && !its.heal));
  const follow = followOf(after, card, store);
  if (isInstant(def)) {
    expect(follow, name).toBeUndefined();
    store.endConcentration();
    return "instant";
  }
  expect(follow, name).toBeDefined();
  expect(follow!.how, name).toBe(def.picks ? "ask" : def.on === "none" ? "place" : def.on === "self" ? "self" : "ask");
  // (Red is only damage, and Symbol's death)
  if (isInstant(def, p)) {
    store.endConcentration();
    return "instant";
  }
  const told = { name: def.name, pick, level: def.scales ? level : undefined, source: whose(WIZARD) };

  if (def.on === "self" || def.on === "none") {
    // On the caster: the sheet keeps it
    const put = follow!.how === "ask" ? await placeEffect({ ...told, place: def.on === "none" || undefined, targets: [whose(WIZARD)] }, { role: "GM", store }) : await putSelf(follow!, whose(WIZARD), { role: "GM", store });
    expect(put.failed, `${name}: ${put.text}`).toBeFalsy();
    const mine = store.effects.filter((e) => e.name === def.name);
    expect(mine.length, name).toBe(1);
    expect([mine[0].pick, !!mine[0].conc, !!mine[0].place, mine[0].left], name).toEqual([pick, needsConc, def.on === "none", roundsOf(def, p) || undefined]);
    if (needsConc) expect(sameEffect(store.state.concentration!.name, heldBy(def.name)), name).toBe(true);
    if (!mine[0].place) works(def, pick, level, mine[0].num, store.counted());
    await put.undo!();
    expect(store.effects, name).toEqual([]);
    if (concOf(def, first)) store.endConcentration();
    expect(store.state.concentration, name).toBeUndefined();
    return def.on === "none" ? "place" : "self";
  }

  // On others: the turn order has it
  const most = mostOf(def, level) ?? 2;
  const targets = ["o1", "o2"].slice(0, Math.min(2, most));
  const put = await placeEffect({ ...told, dc: 15, targets: targets.map(whose) }, { role: "GM", store });
  await table.settle();
  expect(put.failed, `${name}: ${put.text}`).toBeFalsy();
  const state = (await loadCombat())!;
  const there = state.effects.filter((e) => e.name === def.name);
  expect([...new Set(there.flatMap((e) => e.targets))].sort(), name).toEqual(targets.map((t) => combatants.get(t)).sort());
  for (const e of there) {
    expect([e.source, e.pick, e.concentration, e.turnsLeft], name).toEqual([combatants.get(WIZARD), pick, needsConc, roundsOf(def, p) || undefined]);
    if (def.scales && level !== def.lv) expect(e.level, name).toBe(level);
  }
  for (const t of targets) {
    expect(conditions(t), `${name} on ${t}`).toEqual(expect.arrayContaining([...condsOf(def, p)]));
    works(def, pick, level, undefined, onToken(state, table.item(t), conditions(t), true));
  }
  // What the caster has from it (Hex's damage)
  const mine = mineOf(def, p);
  if (mine?.damage) expect(onToken(state, table.item(WIZARD), [], true).map(situationKey), name).toContain(situationKey({ name: def.name, pick }));
  // It's over: by itself, or with the concentration
  if (needsConc) await stopConcentrating({ combatant: combatants.get(WIZARD)! });
  else for (const e of there) await endEffect(e.id);
  await table.settle();
  const left = (await loadCombat())!;
  expect(left.effects.filter((e) => e.name === def.name), name).toEqual([]);
  // Haste's lethargy and the like stay for a while: that's right, and not what's tested here
  for (const e of left.effects) await endEffect(e.id, true);
  await table.settle();
  expect((await loadCombat())!.todo ?? [], name).toEqual([]);
  for (const t of ["o1", "o2"]) expect(conditions(t), `${name}: gone from ${t}`).toEqual([]);
  // (Hit points it gave go too; those it took aren't given back)
  expect([hp("o1")[1], hp("o2")[1]], name).toEqual([59, 59]);
  store.endConcentration();
  expect(againOf(def, p)?.times ?? 1).toBeGreaterThan(0);
  return "ask";
}

describe("every spell, cast from the sheet", () => {
  const choices: Way[] = SPELLS.flatMap((def) => (def.picks ?? [undefined]).map((pick) => ({ def, pick })));
  const slots: Way[] = SPELLS.flatMap((def) => (def.lv ? Array.from({ length: 9 - def.lv }, (_, i) => ({ def, pick: def.picks?.[0], slot: def.lv! + 1 + i })) : [])).filter((w) => w.def.scales || w.slot === 9);

  it(
    `with every choice it gives (${SPELLS.length} spells, ${choices.length} ways)`,
    async () => {
      const seen = { self: 0, place: 0, ask: 0, instant: 0 };
      for (const way of choices) seen[await through(way)]++;
      expect(seen.self + seen.place + seen.ask + seen.instant).toBe(choices.length);
      expect(Math.min(seen.self, seen.place, seen.ask, seen.instant)).toBeGreaterThan(50);
    },
    240_000,
  );

  it(
    `with every slot that makes a difference (${slots.length} ways)`,
    async () => {
      for (const way of slots) await through(way);
    },
    240_000,
  );
});
