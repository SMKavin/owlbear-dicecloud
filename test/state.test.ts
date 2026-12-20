// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadFixture, propByName, rawFixture } from "./helpers";
import { computeAttributeDamage, distributeHealth, emptyState, makeView, reconcileState } from "../src/sheet/state";
import { CharacterStore } from "../src/sheet/store";
import { normalizeCharacter } from "../src/dicecloud/normalize";
import { DEFAULT_SETTINGS } from "../src/storage";

describe("attribute damage rules", () => {
  const char = loadFixture();
  const hp = propByName(char, "Hit Points");
  const temp = propByName(char, "Temporary Hit Points");

  it("clamps damage and healing like DiceCloud", () => {
    expect(computeAttributeDamage(hp, "increment", 50)).toEqual({ damage: 44, value: 0, applied: 34 });
    expect(computeAttributeDamage(hp, "increment", -50)).toEqual({ damage: 0, value: 44, applied: -10 });
    expect(computeAttributeDamage(hp, "set", 40)).toEqual({ damage: 4, value: 40, applied: -6 });
    // temp HP can go above its 0 total because it ignores the upper limit
    expect(computeAttributeDamage(temp, "set", 8)).toMatchObject({ damage: -8, value: 8 });
  });

  it("takes damage from temp HP first and never heals temp HP", () => {
    const view = makeView(emptyState());
    expect(distributeHealth(char, view, 8)).toEqual([
      { propId: temp._id, increment: 5, title: "Temporary Hit Points" },
      { propId: hp._id, increment: 3, title: "Hit Points" },
    ]);
    expect(distributeHealth(char, view, -4)).toEqual([{ propId: hp._id, increment: -4, title: "Hit Points" }]);
  });
});

describe("local overrides", () => {
  it("are dropped once DiceCloud catches up", () => {
    const raw = rawFixture();
    const char = normalizeCharacter(raw);
    const hp = propByName(char, "Hit Points");
    const state = emptyState();
    state.attrDamage[hp._id] = { value: 20, base: 10 };
    expect(reconcileState(state, char).attrDamage[hp._id]).toBeTruthy();
    // DiceCloud now says damage 20
    const rawHp = raw.creatureProperties.find((p: any) => p._id === hp._id);
    rawHp.damage = 20;
    rawHp.value = 24;
    expect(reconcileState(state, normalizeCharacter(raw)).attrDamage[hp._id]).toBeUndefined();
  });
});

describe("CharacterStore (local tracking)", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(rawFixture()), { status: 200, headers: { "Content-Type": "application/json" } })),
    );
  });

  async function makeStore() {
    const store = new CharacterStore("TestCreature12345", { settings: { ...DEFAULT_SETTINGS, writeBack: true }, account: undefined });
    await store.load({ live: false });
    return store;
  }

  it("loads the character over REST", async () => {
    const store = await makeStore();
    expect(store.sheet?.name).toBe("Thorin Testbeard");
    expect(store.canWrite).toBe(false);
    const call = (fetch as any).mock.calls[0][0] as string;
    expect(call).toBe("https://dicecloud.com/api/creature/TestCreature12345");
  });

  it("sends the login token as a query parameter so no CORS preflight is needed", async () => {
    const store = new CharacterStore("TestCreature12345", {
      settings: DEFAULT_SETTINGS,
      account: { userId: "u1", token: "tok en" },
    });
    await store.load({ live: false });
    expect((fetch as any).mock.calls[0][0]).toBe("https://dicecloud.com/api/creature/TestCreature12345?access_token=tok%20en");
    const init = (fetch as any).mock.calls[0][1];
    expect(init.headers).toBeUndefined();
  });

  it("tracks damage, healing, uses, items and rests", async () => {
    const store = await makeStore();
    store.changeHealth(8);
    expect(store.vitals()).toMatchObject({ hp: 31, tempHp: 0, maxHp: 44 });
    store.changeHealth(-100);
    expect(store.vitals().hp).toBe(44);

    const sw = propByName(store.char!, "Second Wind", "action");
    store.apply([{ kind: "uses", propId: sw._id, delta: 1 }]);
    expect(store.prop(sw._id)!.usesLeft).toBe(0);

    const arrows = propByName(store.char!, "Arrow", "item");
    store.apply([{ kind: "itemQuantity", propId: arrows._id, delta: -3 }]);
    expect(store.prop(arrows._id)!.quantity).toBe(17);

    const sup = propByName(store.char!, "Superiority Dice");
    store.apply([{ kind: "attribute", propId: sup._id, operation: "increment", value: 2 }]);
    expect(store.prop(sup._id)!.value).toBe(1);

    store.rest("shortRest");
    expect(store.prop(sw._id)!.usesLeft).toBe(1);
    expect(store.prop(sup._id)!.value).toBe(4);

    const slot1 = propByName(store.char!, "1st Level Spell Slots");
    const hd = propByName(store.char!, "Hit Dice");
    store.changeHealth(20);
    store.rest("longRest");
    expect(store.prop(slot1._id)!.value).toBe(3);
    expect(store.vitals().hp).toBe(44);
    // 5 hit dice total -> regain 2 (had 2 of 5)
    expect(store.prop(hd._id)!.value).toBe(4);
    // arrows don't come back
    expect(store.prop(arrows._id)!.quantity).toBe(17);
  });

  it("applies several changes to the same attribute in one batch", async () => {
    const store = await makeStore();
    const sup = propByName(store.char!, "Superiority Dice");
    store.apply([
      { kind: "attribute", propId: sup._id, operation: "increment", value: 1 },
      { kind: "attribute", propId: sup._id, operation: "increment", value: 1 },
    ]);
    expect(store.prop(sup._id)!.value).toBe(1);
  });

  it("keeps local changes after reloading", async () => {
    const store = await makeStore();
    store.changeHealth(10);
    store.dispose();
    const again = await makeStore();
    expect(again.vitals()).toMatchObject({ hp: 29, tempHp: 0 });
  });

  it("sets HP from a token edit", async () => {
    const store = await makeStore();
    store.setVitals({ hp: 12, tempHp: 0 });
    expect(store.vitals()).toMatchObject({ hp: 12, tempHp: 0 });
  });

  it("shows an error when the character is private", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "Permission denied", reason: "nope" }), { status: 403 })));
    const store = new CharacterStore("PrivateCreature00", { settings: DEFAULT_SETTINGS });
    await store.load({ live: false });
    expect(store.status.error).toContain("isn't public");
  });

  it("falls back to the cached copy when DiceCloud can't be reached", async () => {
    await makeStore(); // caches the character
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }));
    const store = new CharacterStore("TestCreature12345", { settings: DEFAULT_SETTINGS });
    await store.load({ live: false });
    expect(store.sheet?.name).toBe("Thorin Testbeard");
    expect(store.status.refreshError).toContain("Couldn't reach DiceCloud");
  });
});

describe("temporary hit points on sheets with no room for them", () => {
  // Like Tameran's Library: temp HP is an attribute with no base value (total 0)
  // that DiceCloud won't raise with a plain "set"
  function tlpeFixture() {
    const raw = rawFixture();
    const temp = raw.creatureProperties.find((p: any) => p.variableName === "tempHP");
    Object.assign(temp, { total: 0, value: 0, damage: 0, ignoreUpperLimit: undefined, baseValue: undefined });
    return raw;
  }
  let serverData: any;

  beforeEach(() => {
    localStorage.clear();
    serverData = tlpeFixture();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(serverData), { status: 200, headers: { "Content-Type": "application/json" } })),
    );
  });

  async function makeStore(account?: { userId: string; token: string }) {
    const store = new CharacterStore("TestCreature12345", { settings: { ...DEFAULT_SETTINGS, writeBack: true }, account });
    await store.load({ live: false });
    return store;
  }

  it("shows the new temp HP and takes damage from it first", async () => {
    const store = await makeStore();
    store.setTempHitPoints(7);
    expect(store.vitals()).toMatchObject({ hp: 34, tempHp: 7 });
    expect(store.unsavedChanges).toBe(1);
    store.changeHealth(3);
    expect(store.vitals()).toMatchObject({ hp: 34, tempHp: 4 });
    store.changeHealth(6);
    expect(store.vitals()).toMatchObject({ hp: 32, tempHp: 0 });
  });

  it("a lower amount fits in the existing total", async () => {
    const store = await makeStore();
    store.setTempHitPoints(7);
    store.setTempHitPoints(2);
    expect(store.vitals().tempHp).toBe(2);
  });

  it("saves it the way DiceCloud's form does: base value, then the damage", async () => {
    const { DiceCloudLive } = await import("../src/dicecloud/live");
    const calls: string[] = [];
    const base = vi.spyOn(DiceCloudLive.prototype, "setBaseValue").mockImplementation(async (id, value) => {
      calls.push(`base ${id} ${value}`);
    });
    const dmg = vi.spyOn(DiceCloudLive.prototype, "damageAttribute").mockImplementation(async (id, op, value) => {
      calls.push(`damage ${id} ${op} ${value}`);
    });
    try {
      serverData.creatures[0].owner = "u1";
      const store = await makeStore({ userId: "u1", token: "t" });
      expect(store.canWrite).toBe(true);
      store.setTempHitPoints(7);
      await vi.waitFor(() => expect(calls).toHaveLength(2));
      expect(calls).toEqual(["base p0008xxxxxxxxxxx 7", "damage p0008xxxxxxxxxxx set 7"]);
    } finally {
      base.mockRestore();
      dmg.mockRestore();
    }
  });

  it("clears the change when DiceCloud's new values arrive while it's still saving", async () => {
    const { DiceCloudLive } = await import("../src/dicecloud/live");
    serverData.creatures[0].owner = "u1";
    const store = await makeStore({ userId: "u1", token: "t" });
    const temp = serverData.creatureProperties.find((p: any) => p.variableName === "tempHP");
    const base = vi.spyOn(DiceCloudLive.prototype, "setBaseValue").mockImplementation(async () => {
      // A live update lands before the write's reply
      Object.assign(temp, { total: 7, value: 7, damage: 0, baseValue: { calculation: "7", value: 7 } });
      await store.refresh();
    });
    const dmg = vi.spyOn(DiceCloudLive.prototype, "damageAttribute").mockResolvedValue(undefined as any);
    try {
      store.setTempHitPoints(7);
      expect(store.unsavedChanges).toBe(0); // in flight, not "unsaved"
      await vi.waitFor(() => expect(store.status.pendingWrites).toBe(0));
      expect(store.state.attrTotal ?? {}).toEqual({});
      expect(store.state.attrDamage).toEqual({});
      expect(store.unsavedChanges).toBe(0);
      expect(store.vitals().tempHp).toBe(7);
    } finally {
      base.mockRestore();
      dmg.mockRestore();
    }
  });

  it("drops the local value once DiceCloud has it", async () => {
    const store = await makeStore();
    store.setTempHitPoints(7);
    const temp = serverData.creatureProperties.find((p: any) => p.variableName === "tempHP");
    Object.assign(temp, { total: 7, value: 7, damage: 0, baseValue: { calculation: "7", value: 7 } });
    await store.refresh();
    expect(store.state.attrTotal ?? {}).toEqual({});
    expect(store.vitals().tempHp).toBe(7);
    expect(store.unsavedChanges).toBe(0);
  });
});

describe("concentration", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(rawFixture()), { status: 200, headers: { "Content-Type": "application/json" } })),
    );
  });

  async function concentrating() {
    const store = new CharacterStore("TestCreature12345", { settings: DEFAULT_SETTINGS });
    await store.load({ live: false });
    store.apply([{ kind: "concentration", name: "Bless", propId: "blessSpell000001" }]);
    return store;
  }

  it("starts when a concentration spell is cast", async () => {
    const store = await concentrating();
    expect(store.state.concentration).toMatchObject({ name: "Bless", propId: "blessSpell000001" });
  });

  it("asks for a save each time damage is taken: DC 10 or half the damage", async () => {
    const store = await concentrating();
    store.changeHealth(4); // temp HP takes some of it; it still counts
    store.changeHealth(24);
    expect(store.state.concentrationChecks?.map((c) => [c.dc, c.damage])).toEqual([
      [10, 4],
      [12, 24],
    ]);
    store.resolveConcentrationCheck(true);
    expect(store.state.concentrationChecks).toHaveLength(1);
    expect(store.state.concentration).toBeDefined();
    store.resolveConcentrationCheck(false);
    expect(store.state.concentration).toBeUndefined();
    expect(store.state.concentrationChecks).toEqual([]);
  });

  it("ends when the character drops to 0 HP", async () => {
    const store = await concentrating();
    store.changeHealth(500);
    expect(store.state.concentration).toBeUndefined();
  });

  it("healing doesn't call for a save", async () => {
    const store = await concentrating();
    store.changeHealth(-5);
    expect(store.state.concentrationChecks ?? []).toEqual([]);
  });

  it("casting another concentration spell replaces the first", async () => {
    const store = await concentrating();
    store.changeHealth(3);
    store.apply([{ kind: "concentration", name: "Hold Person", propId: "holdPerson000001" }]);
    expect(store.state.concentration?.name).toBe("Hold Person");
    expect(store.state.concentrationChecks).toEqual([]);
  });
});
