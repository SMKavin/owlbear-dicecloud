// @vitest-environment jsdom
/** Hit points on a character's sheet and on its tokens stay the same, whoever changes them and whenever it's seen. */
import "fake-indexeddb/auto";
import { AsyncLocalStorage } from "node:async_hooks";
import OBR, { type Item } from "@owlbear-rodeo/sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@owlbear-rodeo/sdk", () => import("./fakeOwlbear"));

import { rawFixture } from "./helpers";
import { table } from "./fakeOwlbear";
import { BUBBLES_KEY, LINK_KEY, type TokenVitals, VITALS_KEY } from "../src/obr/ids";
import { applyToTokens, linkTokens } from "../src/obr/tokens";
import { VitalsKeeper, editOf } from "../src/obr/vitals";
import { ownFrom } from "../src/sheet/ownEffects";
import { CharacterStore } from "../src/sheet/store";
import { DEFAULT_SETTINGS, saveSettings } from "../src/storage";

const ID = "TestCreature12345";
/** Hear of every change to the map, as an extension page does. */
const OBRitems = (fn: (items: Item[]) => void) => OBR.scene.items.onChange(fn);
const settings = (more: Partial<typeof DEFAULT_SETTINGS> = {}) => saveSettings({ ...DEFAULT_SETTINGS, ...more });

async function makeStore() {
  const store = new CharacterStore(ID, { settings: DEFAULT_SETTINGS, account: undefined });
  await store.load({ live: false });
  return store;
}
const hp = (s: CharacterStore) => [s.hitPoints()!.value, Number(s.sheet!.tempHp!.value)];
const bubble = (id = "t1") => {
  const b = table.item(id).metadata[BUBBLES_KEY] as Record<string, unknown> | undefined;
  return b && [b["health"], b["temporary health"]];
};
const note = (id = "t1") => table.item(id).metadata[VITALS_KEY] as TokenVitals;
const token = (id = "t1", metadata: Record<string, unknown> = {}) => ({ id, type: "IMAGE", name: "Thorin", visible: true, layer: "CHARACTER", metadata: { [LINK_KEY]: { characterId: ID, name: "Thorin", ownerId: "ann" }, ...metadata } }) as unknown as Item;
/** Somebody else changes what Stat Bubbles shows. */
const inBubbles = (change: { hp?: number; temp?: number }, id = "t1") =>
  table.edit(id, (i) => {
    const b = { ...(i.metadata[BUBBLES_KEY] as Record<string, unknown>) };
    if (change.hp !== undefined) b["health"] = change.hp;
    if (change.temp !== undefined) b["temporary health"] = change.temp;
    i.metadata[BUBBLES_KEY] = b;
  });

/** One at a time for each name, in the order they were asked for: what browsers have and jsdom hasn't. */
const queues = new Map<string, Promise<unknown>>();
vi.stubGlobal(
  "navigator",
  Object.assign(Object.create(navigator), {
    locks: {
      request: (name: string, fn: () => Promise<unknown>) => {
        const mine = (queues.get(name) ?? Promise.resolve()).then(fn);
        queues.set(name, mine.catch(() => undefined));
        return mine;
      },
    },
  }),
);

let store: CharacterStore;
let keeper: VitalsKeeper;
let told: { checks: number; ended: string[] }[];

beforeEach(async () => {
  table.reset();
  localStorage.clear();
  settings();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(rawFixture()), { status: 200, headers: { "Content-Type": "application/json" } })),
  );
  store = await makeStore();
  told = [];
  keeper = new VitalsKeeper({ me: () => ({ id: "ann" }), storeFor: async () => store, changed: (_s, what) => told.push(what) });
  table.setItems([token()]);
});

describe("a character's hit points on its token", () => {
  it("are written with the first look, in the sheet's note and for Stat Bubbles", async () => {
    await keeper.itemsChanged(table.items);
    expect(bubble()).toEqual([34, 5]);
    expect(note()).toMatchObject({ hp: 34, tempHp: 5, maxHp: 44 });
    expect(editOf(table.item("t1"))).toBeUndefined();
    // Nothing new: nothing is written
    const { writes } = table;
    await keeper.publish(ID, store);
    await keeper.itemsChanged(table.items);
    expect(table.writes).toBe(writes);
  });

  it("changed there, go on the sheet once: by how much counts", async () => {
    await keeper.publish(ID, store);
    inBubbles({ hp: 31, temp: 0 });
    // The sheet lost 4 meanwhile, and doesn't know of the other hit yet
    store.setVitals({ hp: 30 });
    const seen = structuredClone(table.items) as Item[];
    await keeper.itemsChanged(seen);
    expect(hp(store)).toEqual([27, 0]);
    // The same look again, another tab with the same character, and a token moved meanwhile
    await keeper.itemsChanged(seen);
    const other = new VitalsKeeper({ me: () => ({ id: "ann" }), storeFor: async () => store });
    await other.itemsChanged(seen);
    expect(hp(store)).toEqual([27, 0]);
    expect(bubble()).toEqual([27, 0]);
  });

  it("seen late, a token as it was isn't somebody's change", async () => {
    await keeper.publish(ID, store);
    const before = structuredClone(table.items) as Item[];
    store.setTempHitPoints(12);
    await keeper.publish(ID, store);
    const between = structuredClone(table.items) as Item[];
    store.setTempHitPoints(3);
    await keeper.publish(ID, store);
    // Now those two arrive, in this order and the other
    for (const late of [before, between, before]) await keeper.itemsChanged(late);
    expect(hp(store)).toEqual([34, 3]);
    expect(bubble()).toEqual([34, 3]);
  });

  it("two hits in a row on the same token count both", async () => {
    await keeper.publish(ID, store);
    inBubbles({ hp: 30 });
    const first = structuredClone(table.items) as Item[];
    inBubbles({ hp: 21 });
    const second = structuredClone(table.items) as Item[];
    await Promise.all([keeper.itemsChanged(first), keeper.itemsChanged(second)]);
    expect(hp(store)[0]).toBe(21);
    expect(bubble()![0]).toBe(21);
  });

  it("a hit that lands while the sheet writes isn't lost", async () => {
    await keeper.publish(ID, store);
    store.setTempHitPoints(9);
    // Between the sheet's look at the token and its write
    const read = OBR.scene.items;
    const real = read.getItems.bind(read);
    let once = true;
    const spy = vi.spyOn(read, "getItems").mockImplementation((async (...args: Parameters<typeof real>) => {
      const got = await real(...args);
      if (once) {
        once = false;
        inBubbles({ hp: 20 });
      }
      return got;
    }) as typeof read.getItems);
    await keeper.publish(ID, store);
    spy.mockRestore();
    await keeper.itemsChanged(table.items);
    expect(hp(store)).toEqual([20, 9]);
    expect(bubble()).toEqual([20, 9]);
  });

  it("what the GM did while the player was away counts when they're back", async () => {
    await keeper.publish(ID, store);
    await applyToTokens(["t1"], 11, "damage");
    expect(bubble()).toEqual([28, 0]);
    // Another day: a new page, the same sheet
    const again = new VitalsKeeper({ me: () => ({ id: "ann" }), storeFor: async () => store, changed: (_s, w) => told.push(w) });
    await again.itemsChanged(table.items);
    expect(hp(store)).toEqual([28, 0]);
  });

  it("a hit while concentrating asks for the save, and going down with a lower maximum isn't a hit", async () => {
    store.addEffects([ownFrom({ name: "Bless" })]);
    expect(store.state.concentration?.name).toBe("Bless");
    await keeper.publish(ID, store);
    inBubbles({ hp: 10 });
    await keeper.itemsChanged(table.items);
    expect(told).toEqual([{ checks: 1, ended: [] }]);
    expect(store.state.concentrationChecks).toHaveLength(1);
    // Its maximum went down with an effect that ended, while its player was away
    table.edit("t1", (i) => {
      i.metadata[BUBBLES_KEY] = { ...(i.metadata[BUBBLES_KEY] as object), health: 8, "max health": 8 };
    });
    await keeper.itemsChanged(table.items);
    expect(hp(store)[0]).toBe(8);
    expect(store.state.concentrationChecks).toHaveLength(1);
  });

  it("what ended with a hit is named, and healing isn't one", async () => {
    store.addEffects([ownFrom({ name: "Rage" })]);
    for (const h of [0, 12]) {
      await keeper.publish(ID, store);
      inBubbles({ hp: h });
      await keeper.itemsChanged(table.items);
    }
    expect([told, store.effects.map((e) => e.name)]).toEqual([
      [
        { checks: 0, ended: ["Rage"] },
        { checks: 0, ended: [] },
      ],
      ["Prone"],
    ]);
  });

  it("there and back again counts as nothing, also when another tab sees it later", async () => {
    await keeper.publish(ID, store);
    const other = new VitalsKeeper({ me: () => ({ id: "ann" }), storeFor: async () => store });
    // (Nothing the sheet writes gets through)
    const read = OBR.scene.items;
    const spy = vi.spyOn(read, "updateItems").mockImplementation(async () => undefined);
    try {
      const looks: Item[][] = [];
      for (const h of [30, 34, 30]) {
        inBubbles({ hp: h });
        looks.push(structuredClone(table.items) as Item[]);
        await keeper.itemsChanged(table.items);
        expect(hp(store)[0]).toBe(h);
      }
      for (const l of looks) await other.itemsChanged(l);
      expect(hp(store)[0]).toBe(30);
      inBubbles({ hp: 34 });
      for (const k of [other, keeper]) await k.itemsChanged(table.items);
      expect(hp(store)[0]).toBe(34);
    } finally {
      spy.mockRestore();
    }
  });

  it("changes are taken over in the order they were seen, whoever gets to it first", async () => {
    await keeper.publish(ID, store);
    inBubbles({ hp: 30 });
    const first = structuredClone(table.items) as Item[];
    inBubbles({ hp: 33 });
    // Seen, but the sheet's own numbers go first and find the later one on the token
    store.setTempHitPoints(8);
    await Promise.all([keeper.publish(ID, store), keeper.itemsChanged(first)]);
    await keeper.itemsChanged(table.items);
    expect(hp(store)).toEqual([33, 8]);
    expect(bubble()).toEqual([33, 8]);
  });

  it("with Stat Bubbles left alone in the settings, only the note is written, and nothing is taken from there", async () => {
    settings({ syncBubbles: false });
    await keeper.publish(ID, store);
    expect(bubble()).toBeUndefined();
    expect(note()).toMatchObject({ hp: 34, synced: false });
    table.edit("t1", (i) => {
      i.metadata[BUBBLES_KEY] = { health: 3, "max health": 9 };
    });
    await keeper.itemsChanged(table.items);
    expect(hp(store)[0]).toBe(34);
    // Switched on: what somebody typed there before is no hit either
    settings({ syncBubbles: true });
    await keeper.itemsChanged(table.items);
    await keeper.publish(ID, store);
    expect(hp(store)[0]).toBe(34);
    expect(bubble()![0]).toBe(34);
    expect(note().synced).toBeUndefined();
    inBubbles({ hp: 31 });
    await keeper.itemsChanged(table.items);
    expect(hp(store)[0]).toBe(31);
  });

  it("another character's numbers don't stay on a token that's linked anew", async () => {
    await keeper.publish(ID, store);
    await linkTokens(["t1"], { characterId: "OtherCharacter1", name: "Ann", ownerId: "ben" });
    expect(note()).toBeUndefined();
    await linkTokens(["t1"], { characterId: ID, name: "Thorin", ownerId: "ann" });
    await keeper.itemsChanged(table.items);
    expect(note()).toMatchObject({ hp: 34 });
  });

  it("somebody else's tokens are left alone", async () => {
    table.setItems([token("t1", { [LINK_KEY]: { characterId: ID, name: "Thorin", ownerId: "ben" } })]);
    await keeper.itemsChanged(table.items);
    await keeper.publish(ID, store);
    expect(note()).toBeUndefined();
  });

  it("whenever things happen and however late each tab sees them, every hit counts once", async () => {
    let seed = 1;
    const rnd = (n: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    interface Tab {
      keeper: VitalsKeeper;
      /** How the map was, not told to this tab yet: it hears of it in this order. */
      late: Item[][];
    }
    // Whatever a tab asks for, it has heard of all that happened before the answer
    const here = new AsyncLocalStorage<Tab>();
    const items = OBR.scene.items;
    const real = items.getItems.bind(items);
    const spy = vi.spyOn(items, "getItems").mockImplementation((async (...args: Parameters<typeof real>) => {
      const tab = here.getStore();
      const got = await real(...args);
      for (const l of tab?.late.splice(0) ?? []) running.push(tab!.keeper.itemsChanged(l));
      return got;
    }) as typeof items.getItems);
    let running: Promise<unknown>[] = [];
    try {
      for (let round = 0; round < 150; round++) {
        localStorage.clear();
        settings();
        store = await makeStore();
        store.setVitals({ hp: 22, tempHp: 20 });
        // Two tabs with the same character, which has two tokens
        const tabs = [0, 1].map((): Tab => ({ keeper: new VitalsKeeper({ me: () => ({ id: "ann" }), storeFor: async () => store }), late: [] }));
        table.setItems([token("t1"), token("t2")]);
        const told = OBRitems((now) => tabs.forEach((t) => t.late.push(now)));
        await here.run(tabs[0], () => tabs[0].keeper.itemsChanged(table.items));
        const want = [22, 20];
        running = [];
        for (let step = 0; step < 18; step++) {
          const by = rnd(3) - 1;
          const tab = tabs[rnd(2)];
          switch (rnd(6)) {
            case 0:
              // On the sheet
              store.setVitals({ hp: hp(store)[0] + by });
              want[0] += by;
              running.push(here.run(tab, () => tab.keeper.publish(ID, store)));
              break;
            case 1: {
              // The GM, on one of the tokens
              const id = rnd(2) ? "t1" : "t2";
              const [h, t] = bubble(id) as number[];
              inBubbles({ hp: h + by, temp: t - by }, id);
              want[0] += by;
              want[1] -= by;
              break;
            }
            default:
              if (tab.late.length) {
                const l = tab.late.shift()!;
                running.push(here.run(tab, () => tab.keeper.itemsChanged(l)));
              }
          }
          if (rnd(2) === 0) await new Promise((r) => setTimeout(r, rnd(3)));
        }
        for (let i = 0; i < 30; i++) {
          await Promise.all(running.splice(0));
          await table.settle();
          for (const t of tabs) for (const l of t.late.splice(0)) running.push(here.run(t, () => t.keeper.itemsChanged(l)));
          if (!running.length) break;
        }
        told();
        expect([round, hp(store)]).toEqual([round, want]);
        expect([round, bubble("t1"), bubble("t2")]).toEqual([round, want, want]);
      }
    } finally {
      spy.mockRestore();
    }
  }, 30_000);
});
