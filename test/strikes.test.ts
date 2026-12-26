// @vitest-environment jsdom
/** What a roll does to others, read from its card, and who it's aimed at. */
import { beforeEach, describe, expect, it } from "vitest";
import type { RollEntry } from "../src/engine/rollCard";
import { askOf, perRay, readShots } from "../src/sheet/shots";
import type { Creature } from "../src/ui/effects/creatures";
import { type Strike, castOfStrike, isAimed, lastTargets, likely, rememberTargets, saveOfStrike, withMore } from "../src/ui/effects/strike";

const card = (...entries: Partial<RollEntry>[]) => ({ entries: entries as RollEntry[] });
const hit = (total: number, more = {}) => ({ kind: "attack" as const, label: "To Hit", total, ...more });
const damage = (total: number, damageType?: string, more = {}) => ({ kind: "damage" as const, total, damageType, ...more });

describe("what a card deals", () => {
  it("an attack with its damage, and each of several", () => {
    expect(readShots(card(hit(17), damage(9, "slashing"), damage(4, "fire")))).toEqual({ shots: [{ toHit: 17, crit: undefined, fumble: undefined, full: [{ amount: 9, type: "slashing" }, { amount: 4, type: "fire" }] }] });
    const two = readShots(card(hit(24, { crit: true }), damage(12), hit(3, { fumble: true }), damage(5)));
    expect(two.shots.map((s) => [s.toHit, s.crit, s.fumble, s.full[0].amount])).toEqual([[24, true, undefined, 12], [3, undefined, true, 5]]);
  });

  it("a blast with a save, however the card says what that spares", () => {
    const fire = readShots(card(damage(28, "fire", { dc: 15, stat: "Dexterity", saveNote: "half (14) on a successful save" })));
    expect(fire).toMatchObject({ dc: 15, save: "dexterity", half: true, shots: [{ full: [{ amount: 28, type: "fire" }] }] });
    expect(readShots(card({ kind: "dc", dc: 13, stat: "Wis" }, damage(7, "psychic", { saveNote: "no damage on a successful save" })))).toMatchObject({ dc: 13, save: "wisdom" });
    expect(readShots(card({ kind: "dc", dc: 13, stat: "Wis" }, damage(7, "psychic", { saveNote: "no damage on a successful save" }))).half).toBeUndefined();
    // Branches of DiceCloud's own
    const branches = readShots(card({ kind: "dc", dc: 14, stat: "Constitution" }, { kind: "branch", label: "On failed save" }, damage(20, "cold"), { kind: "branch", label: "On successful save" }, damage(10, "cold")));
    expect(branches.shots).toEqual([{ full: [{ amount: 20, type: "cold" }], spared: [{ amount: 10, type: "cold" }] }]);
    const graze = readShots(card(hit(9), { kind: "branch", label: "On hit" }, damage(8), { kind: "branch", label: "On miss" }, damage(3)));
    expect(graze.shots[0]).toMatchObject({ full: [{ amount: 8 }], spared: [{ amount: 3 }] });
  });

  it("healing, and nothing that's for whoever rolled it", () => {
    expect(readShots(card({ kind: "healing", total: 9 }))).toEqual({ shots: [{ full: [{ amount: 9, heal: true }] }], heals: true });
    expect(readShots(card({ kind: "healing", total: 9, appliedToSelf: true })).shots).toEqual([]);
    expect(readShots(card({ kind: "check", total: 9 }, { kind: "note", text: "x" })).shots).toEqual([]);
  });

  it("asks the DM for what the library doesn't know", () => {
    expect(askOf(readShots(card(hit(17), damage(9))), ["melee"], false)).toEqual({ attack: "weapon", save: undefined, half: undefined, plain: true });
    expect(askOf(readShots(card(hit(17), damage(9))), ["ranged"], true)).toMatchObject({ attack: "ranged", plain: undefined });
    expect(askOf(readShots(card(damage(9))), undefined, true)).toBeUndefined();
  });

  it("splits one number for all of Magic Missile's darts", () => {
    expect(perRay([{ full: [{ amount: 11, type: "force" }] }], 3).map((s) => s.full[0].amount)).toEqual([4, 4, 3]);
    expect(perRay([{ full: [{ amount: 2 }, { amount: 5 }, { amount: 4 }] }], 3).map((s) => s.full[0].amount)).toEqual([2, 5, 4]);
    expect(perRay([{ toHit: 12, full: [{ amount: 11 }] }], 3)).toHaveLength(1);
    expect(perRay([{ full: [{ amount: 28 }] }], 1)).toEqual([{ full: [{ amount: 28 }] }]);
  });
});

describe("who it's for", () => {
  beforeEach(() => localStorage.clear());
  const strike = (more: Partial<Strike> = {}): Strike => ({ card: "c", title: "Longsword", shots: [{ toHit: 15, full: [{ amount: 7 }] }], ask: { attack: "weapon", plain: true }, ...more });
  const creature = (key: string, more: Partial<Creature> = {}): Creature => ({ key, name: key, kind: "monster", token: key, whose: { token: key, name: key }, ...more }) as Creature;

  it("one after the other for attacks and rays, everybody at once for a blast", () => {
    expect([isAimed(strike()), isAimed(strike({ shots: [{ full: [] }, { full: [] }] })), isAimed(strike({ shots: [{ full: [{ amount: 28 }] }] }))]).toEqual([true, true, false]);
    expect([saveOfStrike(strike()), saveOfStrike(strike({ spell: "Fireball", ask: undefined })), saveOfStrike(strike({ ask: { save: "wisdom" } }))]).toEqual([undefined, "dexterity", "wisdom"]);
    expect(castOfStrike(strike({ spell: "Fire Bolt" }), { name: "Mira" }, [{ token: "g" }])).toMatchObject({ name: "Fire Bolt", strike: true, fresh: true, source: { name: "Mira" }, targets: [{ token: "g" }] });
  });

  it("adds what's rolled to it before it's aimed", () => {
    expect(withMore(strike(), { toHit: 18 }).shots[0]).toMatchObject({ toHit: 18, full: [{ amount: 7 }] });
    expect(withMore(strike(), { dealt: [{ amount: 11 }] }).shots[0].full).toEqual([{ amount: 7 }, { amount: 11 }]);
  });

  it("puts foes first for a blow, friends for a cure, and whoever was struck last before all", () => {
    const [bob, ann, g1, g2, g3] = [creature("bob", { kind: "character" }), creature("ann", { kind: "character" }), creature("g1", { fighting: true }), creature("g2", { fighting: true }), creature("g3", { fighting: true, out: true })];
    const all = [ann, bob, g1, g2, g3];
    const names = (s: Pick<Strike, "heals">, last: string[] = []) => likely(all, s, bob, last).map((c) => c.key);
    expect(names({})).toEqual(["g1", "g2", "ann", "g3"]);
    expect(names({ heals: true }).slice(0, 2)).toEqual(["ann", "bob"]);
    rememberTargets("bob", [{ token: "g1" }]);
    rememberTargets("bob", [{ token: "g2" }]);
    expect(lastTargets("bob")).toEqual(["g2", "g1"]);
    expect(names({}, lastTargets("bob"))[0]).toBe("g2");
    // Not once it's down
    expect(names({}, ["g3"])[0]).toBe("g1");
    expect(lastTargets(undefined)).toEqual([]);
  });
});
