/** What a player's characters have to roll right now, and how it's asked. */
import type { Item } from "@owlbear-rodeo/sdk";
import { describe, expect, it } from "vitest";
import type { CombatState } from "../src/dm/combat";
import { LINK_KEY, VITALS_KEY } from "../src/obr/ids";
import { type MyCharacter, dueRolls, dueWords } from "../src/obr/myRolls";
import { CALLS_KEY, TABLE_KEY } from "../src/obr/openCalls";

const token = (id: string, owner: string, hp = 20) => ({ id, metadata: { [LINK_KEY]: { characterId: `ch-${id}`, name: id, ownerId: owner }, [VITALS_KEY]: { hp, maxHp: 24, updatedAt: 1 } } }) as unknown as Item;
const c = (id: string, more = {}) => ({ id: `c-${id}`, name: id, kind: "character", tokenId: id, characterId: `ch-${id}`, initiative: 10, initBonus: 0, conditions: [], ...more });
const fight = (more = {}): CombatState => ({ id: "f", round: 2, started: true, turn: "c-bob", combatants: [c("bob"), c("ann")], effects: [], todo: [], ...more }) as unknown as CombatState;
const mine: MyCharacter[] = [{ id: "ch-bob", name: "Bob" }];
const call = (more = {}) => ({ id: "x", at: 1, title: "Fireball", from: "Lich", asked: { kind: "save", ability: "dexterity" }, dc: 15, who: [{ p: "p1", c: "ch-bob", n: "Bob" }, { p: "p2", c: "ch-ann", n: "Ann" }], ...more });
const due = (scene: { items?: Item[]; metadata?: Record<string, unknown>; fight?: CombatState }, who = mine, me = "p1", anywhere = false) => dueRolls({ items: scene.items ?? [token("bob", "p1"), token("ann", "p2")], metadata: scene.metadata ?? {}, fight: scene.fight }, me, who, anywhere);

describe("what's due", () => {
  it("what the DM's browser asks for, and only of this player's own characters", () => {
    const metadata = { [CALLS_KEY]: [call()] };
    const [d] = due({ metadata });
    expect(d).toMatchObject({ key: "call:x:ch-bob", character: "ch-bob", what: { kind: "call" } });
    expect(dueWords(d)).toEqual({ roll: "Dexterity save", about: "against Fireball (Lich)", dc: 15, button: "Roll the save" });
    expect(due({ metadata }, mine, "p2")).toEqual([]);
    expect(due({ metadata }, [])).toEqual([]);
    const [check] = due({ metadata: { [CALLS_KEY]: [call({ plain: true, title: "Stealth check", from: undefined, dc: undefined, asked: { kind: "check", ability: "dexterity", skill: "sleight of hand" } })] } });
    expect(dueWords(check)).toEqual({ roll: "Sleight of hand check", about: "The GM asks for it", dc: undefined, button: "Roll Sleight of hand" });
    const [rest] = due({ metadata: { [CALLS_KEY]: [call({ asked: undefined, rest: "longRest", title: "Long rest" })] } });
    expect(dueWords(rest)).toMatchObject({ roll: "Long rest", button: "Take a long rest" });
    // Nonsense somebody else's extension left there
    expect(due({ metadata: { [CALLS_KEY]: [null, 3, { id: "y" }] } })).toEqual([]);
  });

  it("saves that end an effect, unless the DM rolls them", () => {
    const f = fight({ todo: [{ id: "t", who: "c-bob", effect: "e", kind: "again", what: { name: "Hold Person" }, when: "end", dc: 14 }, { id: "u", who: "c-ann", effect: "e", kind: "again", what: { name: "Hold Person" }, when: "end" }, { id: "s", who: "c-bob", effect: "e", kind: "again", what: { name: "Hold Person" }, when: "end", secret: true }] });
    const [d, ...more] = due({ fight: f });
    expect(more).toEqual([]);
    expect(d).toMatchObject({ key: "todo:t:2", combatant: "c-bob", what: { kind: "again", ability: "wisdom", check: false } });
    expect([dueWords(d), dueWords(d, false).dc]).toEqual([{ roll: "Wisdom save", about: "against Hold Person", dc: 14, button: "Roll the save" }, undefined]);
    for (const saves of ["dm", "auto"]) expect(due({ fight: f, metadata: { [TABLE_KEY]: { saves } } })).toEqual([]);
  });

  it("concentration, for a character who's here (or whose sheet is open)", () => {
    const hurt: MyCharacter[] = [{ id: "ch-bob", name: "Bob", state: { concentration: { name: "Bless", since: 1 }, concentrationChecks: [{ dc: 12, damage: 24, at: 5 }] as never } }];
    const [d] = due({}, hurt);
    expect(dueWords(d)).toEqual({ roll: "Constitution save", about: "to keep concentrating on Bless (took 24 damage)", dc: 12, button: "Roll the save" });
    expect(due({ items: [] }, hurt)).toEqual([]);
    expect(due({ items: [] }, hurt, "p1", true)).toHaveLength(1);
  });

  it("initiative, and a death save once on its turn at 0 hit points", () => {
    expect(due({ fight: fight({ combatants: [c("bob", { initiative: undefined }), c("ann")] }) }).map((d) => d.what.kind)).toEqual(["initiative"]);
    const down = [token("bob", "p1", 0), token("ann", "p2")];
    const [d] = due({ items: down, fight: fight() });
    expect([d.what, dueWords(d).roll]).toEqual([{ kind: "death", turn: "f:2:c-bob" }, "Death saving throw"]);
    expect(due({ items: down, fight: fight() }, [{ ...mine[0], deathAt: "f:2:c-bob" }])).toEqual([]);
    expect(due({ items: down, fight: fight({ turn: "c-ann" }) })).toEqual([]);
    expect(due({ items: down, fight: fight() }, [{ ...mine[0], state: { deathSaves: { successes: 3, failures: 1 } } as never }])).toEqual([]);
    expect(due({ fight: fight() })).toEqual([]);
  });
});
