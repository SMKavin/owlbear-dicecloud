// @vitest-environment jsdom
/**
 * Rolls that outlive the page they were made on: what can be rolled as plain
 * data, the roll from the dice to the card, and the background page picking
 * up the rolls of pages that closed.
 */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ScriptedRoller, propByName, rawFixture } from "./helpers";
import type { RollCard } from "../src/engine/rollCard";
import { NothingToDo } from "../src/engine/executor";
import { initiativeTotal, makeRoll } from "../src/obr/makeRoll";
import { DiceEar, type OrphanedRoll, ResumedRoller, type RollTicket, makeRollKeeper } from "../src/obr/rollKeeper";
import { type RollJob, deathSaves, planRoll } from "../src/sheet/rollJobs";
import { CharacterStore } from "../src/sheet/store";
import { DEFAULT_SETTINGS } from "../src/storage";

const ID = "TestCreature12345";
const player = { id: "kavin", name: "Kavin", color: "#fff" };

async function makeStore(editable = true) {
  const store = new CharacterStore(ID, { editable, settings: DEFAULT_SETTINGS });
  await store.load({ live: false });
  return store;
}

const roll = (store: CharacterStore, job: RollJob, faces: Record<number, number[]>, more: Partial<Parameters<typeof makeRoll>[0]> = {}) =>
  makeRoll({ store, player, job, chosen: 0, visibility: "public", situation: [], roller: new ScriptedRoller(faces), choose: async (o) => [o[0].id], ...more });

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(rawFixture()), { status: 200, headers: { "Content-Type": "application/json" } })),
  );
});

describe("a roll from start to finish", () => {
  it("makes the card and changes the sheet in one go", async () => {
    const store = await makeStore();
    store.changeHealth(20);
    const before = store.vitals().hp!;
    const { card } = await roll(store, { kind: "action", propId: propByName(store.char!, "Second Wind", "action")._id }, { 10: [7] });
    expect(card).toMatchObject({ v: 1, title: "Second Wind", character: { id: ID, name: "Thorin Testbeard" }, player: { id: "kavin" }, visibility: "public", physical: true });
    expect(store.vitals().hp).toBe(Math.min(44, before + 12));
    expect(store.prop(propByName(store.char!, "Second Wind", "action")._id)!.usesLeft).toBe(0);
  });

  it("changes nothing on someone else's character", async () => {
    const store = await makeStore(false);
    const { card } = await roll(store, { kind: "action", propId: propByName(store.char!, "Second Wind", "action")._id }, { 10: [7] });
    expect(card.entries.some((e) => e.total === 12)).toBe(true);
    expect(store.vitals().hp).toBe(34);
  });

  it("counts what's on them in the fight, and the advantage they asked for", async () => {
    const store = await makeStore();
    const save: RollJob = { kind: "skill", propId: propByName(store.char!, "Wisdom Save")._id };
    const { card } = await roll(store, save, { 20: [9], 4: [4] }, { situation: ["Bless"] });
    expect(card.entries.find((e) => e.kind === "save")).toMatchObject({ total: 13, breakdown: "1d20 [9] + 0 + 1d4 [4]" });
    const adv = await roll(store, save, { 20: [3, 16] }, { chosen: 1 });
    expect(adv.card.entries.find((e) => e.kind === "save")).toMatchObject({ total: 16, advantage: 1 });
  });

  it("death saves count up, a 20 gets them up again", async () => {
    const store = await makeStore();
    store.setVitals({ hp: 0, tempHp: 0 });
    await roll(store, { kind: "deathSave" }, { 20: [12] });
    await roll(store, { kind: "deathSave" }, { 20: [1] });
    expect(deathSaves(store)).toMatchObject({ successes: 1, failures: 2 });
    await roll(store, { kind: "deathSave" }, { 20: [20] });
    expect(deathSaves(store)).toMatchObject({ successes: 0, failures: 0 });
    expect(store.vitals().hp).toBe(1);
  });

  it("the save for concentration keeps it or ends it", async () => {
    const store = await makeStore();
    store.apply([{ kind: "concentration", name: "Bless", propId: "bless" } as never]);
    store.changeHealth(9);
    expect(store.state.concentrationChecks?.length).toBe(1);
    const kept = await roll(store, { kind: "concentration", dc: 10, name: "Bless" }, { 20: [10] });
    expect(kept.card.entries.find((e) => e.kind === "save")).toMatchObject({ dc: 10, success: true, total: 15 });
    expect(store.state.concentration?.name).toBe("Bless");
    store.changeHealth(9);
    await roll(store, { kind: "concentration", dc: 10, name: "Bless" }, { 20: [2] });
    expect(store.state.concentration).toBeFalsy();
  });

  it("an action that would do nothing makes no card", async () => {
    const store = await makeStore();
    const id = propByName(store.char!, "Second Wind", "action")._id;
    await roll(store, { kind: "action", propId: id }, { 10: [1] });
    const again = roll(store, { kind: "action", propId: id }, { 10: [1] });
    // No uses left: said on a card or refused, but nothing is healed
    const hp = store.vitals().hp;
    await again.catch((err) => expect(err).toBeInstanceOf(NothingToDo));
    expect(store.vitals().hp).toBe(hp);
  });

  it("knows the initiative it came to, and what isn't on the character any more", async () => {
    const store = await makeStore();
    const { card } = await roll(store, { kind: "initiative" }, { 20: [13] });
    expect(initiativeTotal({ kind: "initiative" }, card)).toBe(15);
    expect(initiativeTotal({ kind: "deathSave" }, card)).toBeUndefined();
    expect(planRoll(store, { kind: "action", propId: "gone" })).toBeUndefined();
    await expect(roll(store, { kind: "action", propId: "gone" }, {})).rejects.toThrow(/any more/);
  });
});

describe("dice asked for by a page that closed", () => {
  const faces = (o: Record<number, number[]>) => new Map(Object.entries(o).map(([k, v]) => [Number(k), v]));

  it("are heard whether they stop before or after someone asks", async () => {
    const ear = new DiceEar();
    ear.tell("r1", { faces: faces({ 20: [17] }) });
    expect((await ear.hear("r1", 10)).get(20)).toEqual([17]);
    const later = ear.hear("r2", 1000);
    ear.tell("r2", { faces: faces({ 6: [4] }) });
    expect((await later).get(6)).toEqual([4]);
    await expect(ear.hear("r3", 5)).rejects.toThrow(/in time/);
    ear.tell("r4", { error: "The dice fell off the table" });
    await expect(ear.hear("r4", 5)).rejects.toThrow(/fell off/);
  });

  it("come first, in the order they were asked for; then new ones", async () => {
    const ear = new DiceEar();
    ear.tell("attack", { faces: faces({ 20: [17, 3], 4: [2] }) });
    const next = new ScriptedRoller({ 8: [5] });
    const roller = new ResumedRoller(["attack"], ear, next);
    expect(roller.isLocal).toBe(false);
    const first = await roller.rollBatch(
      [
        { number: 2, diceSize: 20 },
        { number: 1, diceSize: 4 },
      ] as never,
      { label: "Attack" } as never,
    );
    expect(first.map((g) => g.values)).toEqual([[17, 3], [2]]);
    expect((await roller.rollBatch([{ number: 1, diceSize: 8 }] as never, {} as never))[0].values).toEqual([5]);
    expect(next.calls).toHaveLength(1);
  });
});

describe("the background page's keeper", () => {
  const ticket = (id: string): RollTicket => ({ id, characterId: ID, job: { kind: "initiative" }, chosen: 0, visibility: "public", situation: [], editable: true });

  function keeper() {
    vi.useFakeTimers();
    const marks = new Map<object, string | undefined>();
    const finished: OrphanedRoll[] = [];
    const published: RollCard[] = [];
    const abandoned: string[] = [];
    const k = makeRollKeeper(
      {
        finish: async (o) => void finished.push(o),
        publish: async (c) => void published.push(c),
        abandon: (t) => void abandoned.push(t.id),
      },
      100,
      (w) => marks.get(w),
    );
    const page = (mark: string | undefined = "a") => {
      const w = {} as Window;
      marks.set(w, mark);
      return w;
    };
    return { k, marks, page, finished, published, abandoned };
  }

  it("leaves a roll alone while its page is there, and once it's finished", () => {
    const t = keeper();
    const w = t.page();
    t.k.open(JSON.stringify(ticket("r1")), w);
    vi.advanceTimersByTime(5000);
    expect(t.finished).toHaveLength(0);
    t.k.close("r1");
    t.marks.set(w, undefined);
    vi.advanceTimersByTime(5000);
    expect(t.finished).toHaveLength(0);
    vi.useRealTimers();
  });

  it("finishes it, once, when the page goes: with the dice asked for and the choices made", async () => {
    const t = keeper();
    const w = t.page();
    t.k.open(JSON.stringify(ticket("r1")), w);
    t.k.asked("r1", "dice-1");
    t.k.choosing("r1");
    t.k.chose("r1", JSON.stringify(["hit"]));
    t.k.asked("r1", "dice-2");
    t.marks.set(w, undefined);
    vi.advanceTimersByTime(5000);
    expect(t.finished).toHaveLength(1);
    expect(t.finished[0]).toMatchObject({ rollIds: ["dice-1", "dice-2"], ticket: { id: "r1" } });
    expect(await t.finished[0].choose()).toEqual(["hit"]);
    expect(await t.finished[0].choose()).toEqual([]);
    vi.useRealTimers();
  });

  it("notices another page in the same frame", () => {
    const t = keeper();
    const w = t.page("first");
    t.k.open(JSON.stringify(ticket("r1")), w);
    t.marks.set(w, "second");
    vi.advanceTimersByTime(300);
    expect(t.finished).toHaveLength(1);
    vi.useRealTimers();
  });

  it("only posts the card when the sheet had changed already", () => {
    const t = keeper();
    const w = t.page();
    t.k.open(JSON.stringify(ticket("r1")), w);
    t.k.settled("r1", JSON.stringify({ v: 1, id: "card" }));
    t.marks.set(w, undefined);
    vi.advanceTimersByTime(300);
    expect(t.finished).toHaveLength(0);
    expect(t.published.map((c) => c.id)).toEqual(["card"]);
    vi.useRealTimers();
  });

  it("drops a roll whose choice was never made", () => {
    const t = keeper();
    const w = t.page();
    t.k.open(JSON.stringify(ticket("r1")), w);
    t.k.choosing("r1");
    t.marks.set(w, undefined);
    vi.advanceTimersByTime(300);
    expect([t.finished.length, t.published.length, t.abandoned]).toEqual([0, 0, ["r1"]]);
    vi.useRealTimers();
  });

  it("doesn't keep rolls of a page it can't watch (or they could be made twice)", () => {
    const t = keeper();
    t.k.open(JSON.stringify(ticket("r1")), {} as Window);
    vi.advanceTimersByTime(300);
    expect(t.finished).toHaveLength(0);
    vi.useRealTimers();
  });
});
