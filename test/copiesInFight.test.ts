// @vitest-environment jsdom
/**
 * DiceCloud's copies of effects that are in the turn order: they end with
 * them, and when one is taken off in DiceCloud the GM's browser ends the
 * effect. The background page of the player's browser sees to it.
 */
import "fake-indexeddb/auto";
import type { Item } from "@owlbear-rodeo/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@owlbear-rodeo/sdk", () => import("./fakeOwlbear"));

import { table } from "./fakeOwlbear";
import { FakeDiceCloud, ID, action, buff, cast, closeSheets, concentration, spell } from "./fakeDiceCloud";
import { type CombatState, type Effect, addCombatants, emptyCombat, startCombat } from "../src/dm/combat";
import type { AskWhat } from "../src/obr/ask";
import { ASK_CHANNEL, FIGHT_KEY, LINK_KEY, pluginId } from "../src/obr/ids";
import { leaveNote } from "../src/obr/inbox";
import { followMyCharacters } from "../src/obr/myCharacters";
import { situationOf } from "../src/sheet/onCharacter";
import type { CharacterStore } from "../src/sheet/store";
import { deleteSnapshot, writeJSON } from "../src/storage";
import { endBuffs } from "../src/ui/effects/change";

const GM = { id: "gm", name: "Gina", color: "", role: "GM" as const, connectionId: "conn-gm", metadata: {} };
const token = (metadata: Record<string, unknown> = {}): Item => ({ id: "t1", type: "IMAGE", name: "Thorin", visible: true, layer: "CHARACTER", metadata: { [LINK_KEY]: { characterId: ID, name: "Thorin", ownerId: "p1" }, ...metadata } }) as unknown as Item;

/** The fight: another one in each test, since the scene store remembers the last that has ended. */
let f = "f0";
function fightWith(effects: Partial<Effect>[], id = f): CombatState {
  const s = emptyCombat(id, 0);
  addCombatants(s, [
    { id: "orc", kind: "monster", name: "Orc", tokenId: "o1", initiative: 20, initBonus: 0, order: 0, conditions: [] },
    { id: "tho", kind: "character", name: "Thorin", tokenId: "t1", characterId: ID, initiative: 10, initBonus: 0, order: 0, conditions: [] },
    { id: "ann", kind: "character", name: "Ann", tokenId: "t2", characterId: "ch-ann", initiative: 5, initBonus: 0, order: 0, conditions: [] },
    { id: "bo", kind: "character", name: "Bo", tokenId: "t3", characterId: "ch-bo", initiative: 4, initBonus: 0, order: 0, conditions: [] },
  ]);
  startCombat(s);
  s.effects = effects.map((e, i) => ({ id: `e${i}`, name: "?", source: "tho", targets: ["tho"], concentration: false, conditions: [], when: "start", round: 1, ...e }) as Effect);
  return s;
}

const SANCTUARY = "Channel Divinity: Twilight Sanctuary";
const on = (...targets: string[]): Partial<Effect> => ({ name: "Twilight Sanctuary", targets, turnsLeft: 10 });

describe("a copy of an effect in the turn order", () => {
  let dc: FakeDiceCloud;
  let sheet: CharacterStore;
  let stop: () => void;
  let rev = 0;
  /** What the GM's browser is asked for. */
  let asked: AskWhat[];

  const scene = (s: CombatState | undefined, items: Item[] = [token()]) => {
    if (s) s.rev = ++rev;
    table.setItems(items);
    void table.obr.scene.setMetadata({ [FIGHT_KEY]: s });
  };
  const wait = async () => {
    await table.settle(90);
    await dc.answers(sheet);
    await table.settle(90);
  };
  const fightEnds = () => {
    table.say(pluginId("fight"), { v: 2, fight: null, id: f, rev: ++rev, at: Date.now() }, GM);
    void table.obr.scene.setMetadata({ [FIGHT_KEY]: undefined });
  };
  /** The background page of the player's browser. */
  const follow = () => followMyCharacters({ me: () => ({ id: "p1", name: "P", color: "", role: "PLAYER", roomId: "room" }), storeFor: async () => sheet, publish: async () => undefined });
  const names = () => sheet.effects.map((e) => e.name);
  const shown = () => situationOf(sheet, { items: table.items, fight: table.metadata[FIGHT_KEY] as CombatState | undefined }, "PLAYER", true);

  beforeEach(async () => {
    table.reset();
    localStorage.clear();
    await deleteSnapshot(ID);
    table.me = { ...table.me, id: "p1", role: "PLAYER" };
    table.others = [GM];
    writeJSON("characters", [{ id: ID, name: "Thorin", addedAt: 1 }]);
    dc = new FakeDiceCloud(
      action(SANCTUARY, buff("Twilight Sanctuary", { adds: { armor: 1 } })),
      spell("Shield of Faith", 1, buff("Shield of Faith", { adds: { armor: 2 } }), concentration),
      spell("Mage Armor", 1, buff("Mage Armor", { adds: { armor: 3 } })),
      spell("Shield", 1, buff("Shield", { adds: { armor: 5 } })),
      spell("Bless", 1, buff("Bless", { adds: { strengthSave: 1 } }), concentration),
    );
    sheet = await dc.sheet();
    asked = [];
    f = `f${++rev}`;
    const deaf = table.obr.broadcast.onMessage(ASK_CHANNEL, ({ data }) => {
      const m = data as { type: string; id: string; from: string; what: AskWhat };
      if (m.type !== "ask") return;
      asked.push(m.what);
      table.say(ASK_CHANNEL, { type: "answer", id: m.id, to: m.from, from: GM.id, answer: { ok: true } }, GM);
    });
    stop = follow();
    // The scene store is one for the whole file: a scene opens again for each test
    table.openScene(false);
    await table.settle();
    table.openScene(true);
    await table.settle();
    return () => {
      stop();
      deaf();
    };
  });
  afterEach(() => {
    closeSheets();
    vi.restoreAllMocks();
  });

  /** Twilight Sanctuary, on Thorin and two friends. */
  const sanctuary = async () => {
    scene(fightWith([]));
    await cast(sheet, SANCTUARY, "us");
    scene(fightWith([on("tho", "ann", "bo")]));
    await wait();
    expect([dc.on(), sheet.sheet!.ac, names()]).toEqual([["Twilight Sanctuary"], 19, []]);
  };

  it("stays while its effect is on the character, and goes and comes back with it", async () => {
    await sanctuary();
    scene(fightWith([on("tho", "bo")]));
    await wait();
    expect(dc.on()).toEqual(["Twilight Sanctuary"]);
    // Its time is up, or the GM ends it
    scene(fightWith([]));
    await wait();
    expect([dc.on(), sheet.sheet!.ac]).toEqual([[], 18]);
    // ...and takes that back
    scene(fightWith([on("tho", "bo")]));
    await wait();
    expect([dc.on(), sheet.sheet!.ac]).toEqual([["Twilight Sanctuary"], 19]);
    // It's only on the others now
    scene(fightWith([on("ann", "bo")]));
    await wait();
    expect(dc.on()).toEqual([]);
    expect(dc.asked).toEqual(["on Twilight Sanctuary", "off Twilight Sanctuary", "back Twilight Sanctuary", "off Twilight Sanctuary"]);
  });

  it("doesn't stay on the caster of a spell the GM has put on somebody else", async () => {
    scene(fightWith([]));
    await cast(sheet, "Shield of Faith");
    await wait();
    expect(dc.on()).toEqual(["Shield of Faith"]);
    scene(fightWith([{ name: "Shield of Faith", targets: ["ann"], concentration: true, turnsLeft: 100 }]));
    await wait();
    expect([dc.on(), sheet.state.concentration?.name]).toEqual([[], "Shield of Faith"]);
  });

  it("stays when the sheet takes the effect over from a fight that ends", async () => {
    await sanctuary();
    const t = token();
    leaveNote(t.metadata, { id: "n1", t: 1, add: [{ id: "e0", name: "Twilight Sanctuary", at: Date.now(), left: 40 }] });
    scene(fightWith([on("tho", "ann", "bo")]), [t]);
    await table.settle(90);
    fightEnds();
    await wait();
    expect([dc.on(), names()]).toEqual([["Twilight Sanctuary"], ["Twilight Sanctuary"]]);
    sheet.passTime(40);
    await wait();
    expect([dc.on(), names()]).toEqual([[], []]);
  });

  it("goes with a fight that's over, and stays while the character is only on another scene", async () => {
    await sanctuary();
    // Another fight there says nothing about this one, nor does no fight at all
    scene(fightWith([], "another"), []);
    await wait();
    scene(undefined, []);
    await wait();
    expect(dc.on()).toEqual(["Twilight Sanctuary"]);
    // Back again, and it's over
    scene(fightWith([on("tho")]));
    await wait();
    fightEnds();
    await wait();
    expect(dc.on()).toEqual([]);
  });

  describe("when the fight is over", () => {
    /** In a fight: Shield and Mage Armor, which the sheet keeps itself. */
    const armored = async () => {
      scene(fightWith([]));
      await wait();
      await cast(sheet, "Shield", "me");
      await cast(sheet, "Mage Armor", "me");
      await wait();
      expect([dc.on().sort(), names(), sheet.sheet!.ac]).toEqual([["Mage Armor", "Shield"], ["Shield", "Mage Armor"], 26]);
    };

    it("a minute is over too: what the sheet keeps goes if it doesn't last longer, and is back if the fight goes on after all", async () => {
      await armored();
      fightEnds();
      await wait();
      expect([dc.on(), names(), sheet.sheet!.ac]).toEqual([["Mage Armor"], ["Mage Armor"], 21]);
      expect(table.notices).toEqual(["Thorin Testbeard: Shield ended with the fight."]);
      // The GM takes the end back
      scene(fightWith([]));
      await wait();
      expect([dc.on().sort(), names().sort(), sheet.sheet!.ac]).toEqual([["Mage Armor", "Shield"], ["Mage Armor", "Shield"], 26]);
      fightEnds();
      await wait();
      expect([dc.on(), names()]).toEqual([["Mage Armor"], ["Mage Armor"]]);
    });

    it("...also when it only is for this character, who leaves the turn order", async () => {
      await armored();
      const left = fightWith([]);
      left.combatants = left.combatants.filter((c) => c.id !== "tho");
      scene(left);
      await wait();
      expect([dc.on(), names(), table.notices]).toEqual([["Mage Armor"], ["Mage Armor"], ["Thorin Testbeard left the turn order: Shield ended."]]);
    });

    it("...also for a player who only comes back later", async () => {
      await armored();
      stop();
      table.openScene(false);
      await table.settle();
      scene(undefined);
      table.openScene(true);
      stop = follow();
      await wait();
      expect([dc.on(), names()]).toEqual([["Mage Armor"], ["Mage Armor"]]);
    });

    it("...but not because another scene is open, or a fight that hasn't begun is called off", async () => {
      await armored();
      scene(undefined, []);
      await wait();
      scene(fightWith([]));
      await wait();
      expect(names()).toEqual(["Shield", "Mage Armor"]);
      fightEnds();
      await wait();
      await cast(sheet, "Shield", "me");
      f = `f${++rev}`;
      scene({ ...fightWith([]), started: false });
      await wait();
      fightEnds();
      await wait();
      expect(names()).toEqual(["Mage Armor", "Shield"]);
    });

    it("a spell of a minute isn't concentrated on any more, one of an hour is", async () => {
      for (const [name, turnsLeft, on] of [["Bless", 9, []], ["Shield of Faith", 90, ["Shield of Faith"]]] as const) {
        scene(fightWith([]));
        await cast(sheet, name, "us");
        scene(fightWith([{ name, targets: ["tho", "ann"], concentration: true, turnsLeft }]));
        await wait();
        expect([dc.on(), sheet.state.concentration?.name]).toEqual([[name], name]);
        fightEnds();
        await wait();
        expect([dc.on(), sheet.state.concentration?.name]).toEqual([on, on[0]]);
        f = `f${++rev}`;
      }
    });
  });

  it("taken off in DiceCloud, it has the GM's browser end the effect, for everybody it's on", async () => {
    await sanctuary();
    dc.takeOff("Twilight Sanctuary");
    await wait();
    expect(asked).toEqual([{ op: "end", effect: "e0", who: expect.objectContaining({ character: ID }), all: true }]);
    expect(sheet.sheet!.ac).toBe(18);
    // (Once: the GM's browser may take a while)
    await wait();
    expect(asked).toHaveLength(1);
    scene(fightWith([]));
    await wait();
    expect([dc.on(), sheet.copies.filter((c) => !c.off)]).toEqual([[], []]);
    expect(dc.asked).toEqual(["on Twilight Sanctuary"]);
  });

  it("removed from the Effects box, it's the turn order's effect that ends", async () => {
    await sanctuary();
    dc.add("Mage Armor");
    await wait();
    const undo = await endBuffs(sheet.sheet!.buffs, shown(), sheet, "PLAYER");
    await wait();
    expect(asked).toMatchObject([{ op: "end", effect: "e0", all: true }]);
    // What the fight has nothing of goes at once; the other waits for the GM's browser
    expect(dc.on()).toEqual(["Twilight Sanctuary"]);
    scene(fightWith([]));
    await wait();
    expect(dc.on()).toEqual([]);
    const back = undo!();
    scene(fightWith([on("tho")]));
    await wait();
    await back;
    expect(dc.on().sort()).toEqual(["Mage Armor", "Twilight Sanctuary"]);
    expect(asked[1]).toEqual({ op: "back", effect: "e0" });
  });
});
