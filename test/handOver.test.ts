// @vitest-environment jsdom
/** Whose a character's tokens are: the DM's browser hands a link over to the player who has the character. */
import "fake-indexeddb/auto";
import type { Item } from "@owlbear-rodeo/sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@owlbear-rodeo/sdk", () => import("./fakeOwlbear"));

import { rawFixture } from "./helpers";
import { type FakePlayer, table } from "./fakeOwlbear";
import { loadCalls } from "../src/dm/callStore";
import { openCallOf } from "../src/dm/calls";
import { readFightLog } from "../src/dm/fightLog";
import { addTokens, loadCombat } from "../src/dm/fightStore";
import { choiceOf, handOver, loadSaid, sayNot, sayWhose, whoseIs } from "../src/dm/handOver";
import { dmSet } from "../src/dm/store";
import { BUBBLES_KEY, INBOX_KEY, LINK_KEY, PARTY_KEY, type TokenLink, VITALS_KEY, readLink, readVitals } from "../src/obr/ids";
import { readInbox } from "../src/obr/inbox";
import { needsTheDm } from "../src/obr/rollPrompt";
import { type PartyMember, fitParty, hasCharacter, readParty } from "../src/obr/party";
import { VitalsKeeper } from "../src/obr/vitals";
import { ownFrom } from "../src/sheet/ownEffects";
import { AT_ZERO, CharacterStore } from "../src/sheet/store";
import { DEFAULT_SETTINGS } from "../src/storage";

const ID = "TestCreature12345";
const has = (...ids: string[]) => ({ v: 1 as const, characters: ids.map((id) => ({ id, name: `The ${id}`, updatedAt: 1 })), updatedAt: 1 });
const member = (id: string, name: string, ids?: string[], role: "GM" | "PLAYER" = "PLAYER"): PartyMember => ({ id, name, color: "#fff", role, info: ids && has(...ids) });
const GINA = member("gm", "Gina", ["wiz"], "GM");
const by = (ownerId: string, ownerName?: string): TokenLink => ({ characterId: "wiz", name: "Wizard", ownerId, ownerName });

describe("whose a token is", () => {
  it("the DM linked it: the one player who has the character gets it", () => {
    expect(whoseIs(by("gm", "Gina"), [GINA, member("ana", "Ana", ["wiz"]), member("ben", "Ben", ["bob"])])).toEqual({ to: { id: "ana", name: "Ana" } });
    // Nobody has it, or nobody has said so yet
    expect(whoseIs(by("gm"), [GINA, member("ana", "Ana", ["bob"]), member("ben", "Ben")])).toBeUndefined();
  });

  it("a player who has it keeps it, whoever has a copy", () => {
    expect(whoseIs(by("ana"), [GINA, member("ana", "Ana", ["wiz"]), member("ben", "Ben", ["wiz"])])).toBeUndefined();
    // Their browser hasn't said yet what it has
    expect(whoseIs(by("ana"), [GINA, member("ana", "Ana"), member("ben", "Ben", ["wiz"])])).toBeUndefined();
  });

  it("a player who isn't here doesn't lose it to somebody with a copy: the DM is asked, once", () => {
    const here = [GINA, member("ben", "Ben", ["wiz"])];
    expect(whoseIs(by("ana", "Ana"), here)).toEqual({ ask: [{ id: "ben", name: "Ben" }] });
    expect(whoseIs(by("ana", "Ana"), here, { not: ["ana>ben"] })).toBeUndefined();
    // Somebody else who has it: that's another question
    expect(whoseIs(by("ana", "Ana"), [...here, member("cid", "Cid", ["wiz"])], { not: ["ana>ben"] })).toEqual({ ask: [{ id: "cid", name: "Cid" }] });
    expect(whoseIs(by("ana", "Ana"), here, { keeper: { id: "ben", name: "Ben" } })).toEqual({ to: { id: "ben", name: "Ben" } });
  });

  it("the same player with another login has it back by itself", () => {
    expect(whoseIs(by("ana", "Ana"), [GINA, member("ana-2", " ana ", ["wiz"]), member("ben", "Ben", ["wiz"])])).toEqual({ to: { id: "ana-2", name: " ana " } });
    // Two of that name: nobody can tell
    expect(whoseIs(by("ana", "Ana"), [GINA, member("ana-2", "Ana", ["wiz"]), member("ana-3", "Ana", ["wiz"])])).toEqual({ ask: [{ id: "ana-2", name: "Ana" }, { id: "ana-3", name: "Ana" }] });
    expect(whoseIs(by("ana"), [GINA, member("x", "", ["wiz"])])).toEqual({ ask: [{ id: "x", name: "" }] });
  });

  it("two have it: what the DM says counts, and nothing before", () => {
    const here = [GINA, member("ana", "Ana", ["wiz"]), member("ben", "Ben", ["wiz"])];
    expect(whoseIs(by("gm"), here)).toEqual({ ask: [{ id: "ana", name: "Ana" }, { id: "ben", name: "Ben" }] });
    const ben = { keeper: { id: "ben", name: "Ben" } };
    expect(whoseIs(by("gm"), here, ben)).toEqual({ to: { id: "ben", name: "Ben" } });
    expect(whoseIs(by("ana"), here, ben)).toEqual({ to: { id: "ben", name: "Ben" } });
    expect(whoseIs(by("ben"), here, ben)).toBeUndefined();
    // Their own: a character of the DM's that a player has looked at once
    expect(whoseIs(by("gm"), here, { keeper: { id: "gm", name: "Gina" } })).toBeUndefined();
    expect(whoseIs(by("gm"), [{ ...GINA, info: undefined }, ...here.slice(1)], { keeper: { id: "gm", name: "Gina" } })).toBeUndefined();
  });

  it("who the DM said isn't here, or hasn't got it any more", () => {
    const ben = { keeper: { id: "ben", name: "Ben" } };
    // Linked by the DM meanwhile: it waits for Ben
    expect(whoseIs(by("gm"), [GINA, member("ana", "Ana", ["wiz"])], ben)).toBeUndefined();
    // Ana linked it herself, and Ben isn't here to mind
    expect(whoseIs(by("ana"), [GINA, member("ana", "Ana", ["wiz"])], ben)).toBeUndefined();
    expect(whoseIs(by("ben", "Ben"), [GINA, member("ana", "Ana", ["wiz"])], ben)).toEqual({ ask: [{ id: "ana", name: "Ana" }] });
    // Ben took the character off his list
    expect(whoseIs(by("gm"), [GINA, member("ana", "Ana", ["wiz"]), member("ben", "Ben", [])], ben)).toEqual({ to: { id: "ana", name: "Ana" } });
    expect(whoseIs(by("ben", "Ben"), [GINA, member("ana", "Ana", ["wiz"]), member("ben", "Ben", [])])).toEqual({ ask: [{ id: "ana", name: "Ana" }] });
  });

  it("who the DM said is back with another login: it's theirs as before", () => {
    const ben = { keeper: { id: "ben", name: "Ben" } };
    const two = [GINA, member("ana", "Ana", ["wiz"]), member("ben-2", "Ben", ["wiz"])];
    expect(whoseIs(by("gm", "Gina"), two, ben)).toEqual({ to: { id: "ben-2", name: "Ben" } });
    expect(whoseIs(by("ana", "Ana"), two, ben)).toEqual({ to: { id: "ben-2", name: "Ben" } });
    // Two of that name
    expect(whoseIs(by("gm", "Gina"), [...two, member("ben-3", "Ben", ["wiz"])], ben)).toEqual({ ask: ["ana", "ben-2", "ben-3"].map((id) => ({ id, name: id === "ana" ? "Ana" : "Ben" })) });
  });

  it("two DMs who said different things: what was said last counts, and it isn't passed back and forth", () => {
    const here = [GINA, member("kim", "Kim", [], "GM"), member("ana", "Ana", ["wiz"]), member("ben", "Ben", ["wiz"])];
    const gina = { keeper: { id: "ana", name: "Ana" }, at: 10 };
    const kim = { keeper: { id: "ben", name: "Ben" }, at: 20 };
    expect(whoseIs({ ...by("ana"), said: 10 }, here, kim)).toEqual({ to: { id: "ben", name: "Ben" }, said: 20 });
    expect(whoseIs({ ...by("ben"), said: 20 }, here, gina)).toBeUndefined();
  });
});

describe("a player's list in the room", () => {
  it("names the characters there's no room for by their ids", () => {
    const long = (id: string) => ({ id, name: `${id} ${"long name ".repeat(9)}`, summary: "s".repeat(120), picture: `https://x/${"p".repeat(300)}.png`, updatedAt: 1 });
    const ids = Array.from({ length: 8 }, (_, i) => `character-${i}`);
    const info = fitParty({ v: 1, characters: ids.map(long), more: ["another", "one more"], updatedAt: 1 });
    expect(info.characters.length).toBeLessThan(8);
    expect(JSON.stringify(info).length).toBeLessThanOrEqual(3000);
    const m = { info: readParty({ [PARTY_KEY]: info }) };
    for (const id of [...ids, "another", "one more"]) expect(hasCharacter(m, id), id).toBe(true);
    expect(hasCharacter(m, "somebody else's")).toBe(false);
    expect(hasCharacter({ info: undefined }, "another")).toBe(false);
  });
});

const ANA: FakePlayer = { id: "ana", name: "Ana", color: "#0f0", role: "PLAYER", connectionId: "c1", metadata: { [PARTY_KEY]: has(ID) } };
const BEN: FakePlayer = { ...ANA, id: "ben", name: "Ben", connectionId: "c2" };
const token = (id: string, owner: string, more: Record<string, unknown> = {}, ownerName = "Gina") =>
  ({ id, type: "IMAGE", name: id, visible: true, layer: "CHARACTER", metadata: { [LINK_KEY]: { characterId: ID, name: "Wizard", ownerId: owner, ownerName }, ...more } }) as unknown as Item;
const owner = (id: string) => readLink(table.item(id).metadata)?.ownerId;
const cards = async () => (await loadCalls()).filter((c) => c.whose);

describe("handing tokens over", () => {
  beforeEach(async () => {
    table.reset();
    localStorage.clear();
    await dmSet("settings", {});
    await dmSet("calls", []);
    await dmSet("keepers", {});
    table.others = [ANA];
  });

  it("happens by itself, once, and is said once", async () => {
    table.setItems([token("t1", "gm"), token("t2", "gm"), token("t3", "ana")]);
    await handOver(table.items);
    expect([owner("t1"), owner("t2"), readLink(table.item("t1").metadata)?.ownerName]).toEqual(["ana", "ana", "Ana"]);
    expect(table.notices).toEqual(["Wizard's token belongs to Ana now, and Ana's sheet keeps its hit points. You can change that on the Party page."]);
    const { writes } = table;
    await handOver(table.items);
    expect([table.writes, table.notices.length, (await cards()).length]).toEqual([writes, 1, 0]);
  });

  it("not if the DM doesn't want that", async () => {
    await dmSet("settings", { handOver: false });
    table.setItems([token("t1", "gm")]);
    await handOver(table.items);
    expect(owner("t1")).toBe("gm");
    // By hand it goes on
    await sayWhose(ID, ANA);
    expect(owner("t1")).toBe("ana");
  });

  it("two have the character: the DM says whose it is, on a card players hear nothing of", async () => {
    table.others = [ANA, BEN];
    table.setItems([token("t1", "gm")]);
    await handOver(table.items);
    await handOver(table.items);
    expect(owner("t1")).toBe("gm");
    const [card, ...more] = await cards();
    expect([card.whose?.to.map((x) => x.name), more.length, needsTheDm(card), openCallOf(card, true)]).toEqual([["Ana", "Ben"], 0, true, undefined]);
    await sayWhose(ID, BEN);
    expect([owner("t1"), (await cards()).length]).toEqual(["ben", 0]);
    // The next one the DM links goes the same way
    table.setItems([...table.items, token("t2", "gm")]);
    await handOver(table.items);
    expect(owner("t2")).toBe("ben");
    // ...and it can always be changed
    await sayWhose(ID, ANA);
    await handOver(table.items);
    expect([owner("t1"), owner("t2")]).toEqual(["ana", "ana"]);
    // Another DM's browser, where somebody else was said before
    const gina = await loadSaid();
    const kim = { [ID]: { keeper: { id: "ben", name: "Ben" }, at: Date.now() - 1000 } };
    await dmSet("keepers", kim);
    await handOver(table.items);
    expect([owner("t1"), owner("t2")]).toEqual(["ana", "ana"]);
    // Ana links a new one herself. That goes to whoever was said last, too
    table.setItems([token("t3", "cid", {}, "Cid")]);
    for (const said of [kim, gina, kim, gina]) {
      await dmSet("keepers", said);
      await handOver(table.items);
    }
    expect(owner("t3")).toBe("ana");
  });

  it("...or that it stays the DM's: then it does, whoever gets a copy of the character later", async () => {
    table.others = [ANA, BEN];
    table.setItems([token("t1", "gm")]);
    await handOver(table.items);
    await sayNot((await cards())[0].whose!);
    for (const others of [[ANA, BEN], [ANA], [{ ...ANA, id: "cid", name: "Cid", connectionId: "c3" }]]) {
      table.others = others;
      await handOver(table.items);
      expect([owner("t1"), (await cards()).length]).toEqual(["gm", 0]);
    }
  });

  it("somebody with a copy while its player isn't here: asked once, and forgotten when they're back", async () => {
    table.others = [BEN];
    table.setItems([token("t1", "ana", {}, "Ana")]);
    await handOver(table.items);
    expect([(await cards()).map((c) => c.whose?.from), owner("t1")]).toEqual([[{ id: "ana", name: "Ana", is: "away" }], "ana"]);
    table.others = [ANA, BEN];
    await handOver(table.items);
    expect(await cards()).toEqual([]);
    table.others = [BEN];
    await handOver(table.items);
    const [again] = await cards();
    await sayNot(again.whose!);
    expect(await cards()).toEqual([]);
    await handOver(table.items);
    expect([(await cards()).length, owner("t1")]).toEqual([0, "ana"]);
    expect((await loadSaid())[ID]).toEqual({ not: ["ana>ben"] });
  });

  it("what the Party page offers: nothing where there's nothing to choose", () => {
    const here = [GINA, member("ana", "Ana", ["wiz"])];
    expect(choiceOf("wiz", [], here)).toBeUndefined();
    expect(choiceOf("wiz", [by("ana")], [member("gm", "Gina", [], "GM"), member("ana", "Ana", ["wiz"])])).toBeUndefined();
    // The DM has a copy: it may be theirs
    expect(choiceOf("wiz", [by("ana", "Ana")], here)).toEqual({ now: { id: "ana", name: "Ana" }, could: [{ id: "ana", name: "Ana" }, { id: "gm", name: "Gina" }] });
    const two = [...here, member("ben", "Ben", ["wiz"])];
    expect(choiceOf("wiz", [], two)?.now).toBeUndefined();
    expect(choiceOf("wiz", [], two, { keeper: { id: "ben", name: "Ben" } })?.now).toEqual({ id: "ben", name: "Ben" });
    expect(choiceOf("wiz", [by("dan", "Dan")], here)).toEqual({ now: { id: "dan", name: "Dan" }, away: true, could: [{ id: "ana", name: "Ana" }, { id: "gm", name: "Gina" }] });
  });
});

describe("what was on the token goes along", () => {
  let ana: CharacterStore;
  let keeper: VitalsKeeper;
  const bubble = () => (table.item("t1").metadata[BUBBLES_KEY] as Record<string, unknown>)["health"];
  const takes = () => {
    const said = ana.takeNotes(readInbox(table.item("t1").metadata));
    table.edit("t1", (i) => void delete i.metadata[INBOX_KEY]);
    return said;
  };
  /** As the DM's copy of the sheet left it. */
  const kept = (more: Record<string, unknown> = {}) => ({
    [VITALS_KEY]: { hp: 11, maxHp: 44, tempHp: 0, updatedAt: Date.now() - 1000, ...more },
    [BUBBLES_KEY]: { health: 11, "max health": 44, "temporary health": 0 },
  });

  beforeEach(async () => {
    table.reset();
    localStorage.clear();
    await dmSet("settings", {});
    await dmSet("keepers", {});
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(rawFixture()), { status: 200, headers: { "Content-Type": "application/json" } })));
    ana = new CharacterStore(ID, { settings: DEFAULT_SETTINGS, account: undefined });
    await ana.load({ live: false });
    table.others = [ANA];
    keeper = new VitalsKeeper({ me: () => ({ id: "ana" }), storeFor: async () => ana });
  });

  it("the sheet's numbers count from then on, and the DM's copy of it writes nothing more", async () => {
    table.setItems([token("t1", "gm", kept())]);
    const dms = new VitalsKeeper({ me: () => ({ id: "gm" }), storeFor: async () => ana });
    await handOver(table.items);
    await keeper.itemsChanged(table.items);
    // (What was on the token is looked at first)
    expect(bubble()).toBe(11);
    takes();
    await keeper.publish(ID, ana);
    expect([bubble(), readVitals(table.item("t1").metadata)?.hp]).toEqual([34, 34]);
    ana.setVitals({ hp: 20 });
    await dms.publish(ID, ana);
    expect(bubble()).toBe(34);
    await keeper.publish(ID, ana);
    expect(bubble()).toBe(20);
  });

  it("effects the sheet doesn't have yet go on it, and a spell it holds goes on", async () => {
    const fx = [
      { ...ownFrom({ name: "Blinded" }), id: "o1", at: 3 },
      { ...ownFrom({ name: "Haste" }), id: "o2", at: 3 },
      { ...ownFrom({ name: "Poisoned" }), id: "o3", at: 3 },
    ];
    ana.addEffects([ownFrom({ name: "Poisoned", note: "her own" })]);
    table.setItems([token("t1", "gm", kept({ fx, conc: "Haste", concAt: 77 }))]);
    await handOver(table.items);
    const said = takes();
    expect(ana.effects.map((e) => [e.name, e.id === "o3"])).toEqual([["Poisoned", false], ["Blinded", false], ["Haste", false]]);
    expect(said).toHaveLength(2);
    expect([ana.state.concentration?.name, ana.vitals().conc, ana.vitals().concAt]).toEqual(["Haste", "Haste", 77]);
  });

  it("the DM hears what changes with it, and it's in the fight's log", async () => {
    table.others = [{ ...ANA, metadata: { [PARTY_KEY]: { v: 1, characters: [{ id: ID, name: "Wizard", hp: 34, maxHp: 44, updatedAt: 1 }], updatedAt: 1 } } }];
    table.setItems([token("t1", "gm", kept())]);
    await addTokens(["t1"]);
    await handOver(table.items);
    expect(table.notices).toEqual(["Wizard's token belongs to Ana now, and Ana's sheet keeps its hit points: 34 instead of 11. You can change that on the Party page."]);
    const log = await readFightLog((await loadCombat())!.id);
    expect(log[log.length - 1].text).toBe("Wizard's token belongs to Ana now, and Ana's sheet keeps its hit points: 34 instead of 11.");
  });

  it("what's on it from another day stays behind, and the DM hears what that was", async () => {
    const at = Date.now() - 60 * 24 * 3600_000;
    const fx = [
      { ...ownFrom({ name: "Unconscious", rounds: null }), id: AT_ZERO, at },
      { ...ownFrom({ name: "Prone" }), id: "p", at },
      { ...ownFrom({ name: "Exhaustion", pick: "2" }), id: "e", at },
      { ...ownFrom({ name: "Bless" }, { id: "somebody", name: "Mira" }), id: "b", at },
    ];
    table.setItems([token("t1", "gm", kept({ fx, conc: "Haste", concAt: at, updatedAt: at }))]);
    await handOver(table.items);
    // Her sheet has a look all the same, and puts its own numbers there
    expect(readInbox(table.item("t1").metadata).map((n) => n.had)).toEqual([{}]);
    expect(takes()).toEqual([]);
    expect([ana.effects, ana.state.concentration]).toEqual([[], undefined]);
    expect(table.notices).toEqual(["Wizard's token belongs to Ana now, and Ana's sheet keeps its hit points. Not on it any more, from another day: Prone and Exhaustion 2. You can change that on the Party page."]);
    await keeper.publish(ID, ana);
    expect([bubble(), readVitals(table.item("t1").metadata)?.fx]).toEqual([34, undefined]);
  });

  it("nobody with hit points is unconscious because the other sheet had none", async () => {
    const fx = [{ ...ownFrom({ name: "Unconscious", rounds: null }), id: AT_ZERO, at: 3 }, { ...ownFrom({ name: "Prone" }), id: "p", at: 3 }];
    table.setItems([token("t1", "gm", kept({ hp: 0, fx }))]);
    await handOver(table.items);
    takes();
    expect([ana.effects.map((e) => e.name), ana.hitPoints()?.value]).toEqual([["Prone"], 34]);
  });

  it("a sheet that concentrates on something itself goes on with that", async () => {
    ana.addEffects([ownFrom({ name: "Bless" })]);
    const fx = [{ ...ownFrom({ name: "Haste" }), id: "o2", at: 3 }];
    table.setItems([token("t1", "gm", kept({ fx, conc: "Haste", concAt: 77 }))]);
    await handOver(table.items);
    takes();
    expect([ana.state.concentration?.name, ana.effects.map((e) => e.name)]).toEqual(["Bless", ["Bless"]]);
  });
});
