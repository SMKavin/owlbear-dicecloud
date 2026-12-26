// @vitest-environment jsdom
/** What a target does to the attacks on it, and who somebody's attacks are aimed at. */
import type { Item } from "@owlbear-rodeo/sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@owlbear-rodeo/sdk", () => import("./fakeOwlbear"));

import { hintsFor, hintsOf, holdsFor } from "../src/engine/against";
import type { Creature } from "../src/ui/effects/creatures";
import { aimNow, aimedAt, aimerOf, setAim, targetHints } from "../src/ui/effects/aim";
import { MONSTER_KEY } from "../src/dm/instances";
import { BUBBLES_KEY, LINK_KEY } from "../src/obr/ids";
import { aimerFor } from "../src/obr/targetMenu";
import type { SceneSnapshot } from "../src/ui/sceneStore";

describe("what's on a target", () => {
  it("helps or hinders by the kind of attack", () => {
    const prone = hintsOf([{ name: "Prone" }]);
    expect(hintsFor(prone, ["melee", "weapon"], "Goblin")).toEqual({ counts: [{ adv: 1, title: "Goblin (Prone)" }], maybe: [] });
    // Whether the archer stands next to it, only the table knows; from farther away it's harder
    expect(hintsFor(prone, ["ranged", "weapon"]).counts).toEqual([{ adv: -1, title: "Prone" }]);
    expect(hintsFor(prone, ["ranged", "weapon"]).maybe).toEqual(["advantage from within 5 feet (Prone)"]);
    expect(hintsFor(hintsOf([{ name: "Faerie Fire" }, { name: "Dodge" }]), ["melee"]).counts.map((c) => c.adv).sort()).toEqual([-1, 1]);
    expect(hintsFor(hintsOf(["paralyzed"]), ["melee"]).counts).toEqual([{ adv: 1, title: "Paralyzed" }]);
    expect(hintsFor(undefined, undefined)).toEqual({ counts: [], maybe: [] });
  });

  it("counts what usually holds, and says what somebody has to decide", () => {
    expect([holdsFor(undefined, []), holdsFor("if the attacker can see it", ["melee"]), holdsFor("if the attacker can't see it", ["melee"]), holdsFor("by the rogue", ["melee"]), holdsFor("from opportunity attacks", ["melee"])]).toEqual([true, true, undefined, undefined, undefined]);
    expect([holdsFor("with spells", ["ranged", "spell"]), holdsFor("with spells", ["ranged", "weapon"]), holdsFor("with ranged weapons", ["ranged", "weapon"]), holdsFor("with ranged weapons", ["ranged", "spell"])]).toEqual([true, false, true, false]);
  });
});

describe("who attacks are aimed at", () => {
  beforeEach(() => localStorage.clear());
  const goblin = { id: "g", name: "Goblin", visible: true, layer: "CHARACTER", metadata: { [MONSTER_KEY]: { v: 2, u: "u", t: "g", m: "x", mn: "Goblin", n: "Goblin", c: 0, fx: [{ id: "e", name: "Restrained", at: 1 }] }, [BUBBLES_KEY]: { health: 7, "max health": 7 } } } as unknown as Item;
  const scene = (items: Item[]): SceneSnapshot => ({ ready: true, loaded: true, items, metadata: {} });
  const creature = (more: Partial<Creature> = {}): Creature => ({ key: "g", name: "Goblin", kind: "monster", token: "g", whose: { token: "g", name: "Goblin" }, fighting: true, mine: false, ...more });

  it("is kept for each attacker, until it's changed or that one is down", () => {
    const bob = creature({ key: "b", token: "bob", kind: "character", whose: { token: "bob", character: "ch-bob", name: "Bob" } });
    expect([aimerOf(bob), aimerOf(creature()), aimerOf(undefined)]).toEqual(["ch-bob", "g", undefined]);
    setAim("ch-bob", creature().whose);
    expect(aimNow("ch-bob")).toMatchObject({ token: "g", name: "Goblin" });
    expect([aimNow("ch-ann"), aimNow(undefined)]).toEqual([undefined, undefined]);
    expect(aimedAt(aimNow("ch-bob"), [bob, creature()])?.name).toBe("Goblin");
    expect(aimedAt(aimNow("ch-bob"), [bob, creature({ out: true })])).toBeUndefined();
    expect(aimedAt(aimNow("ch-bob"), [bob])).toBeUndefined();
    setAim("ch-bob", undefined);
    expect(aimNow("ch-bob")).toBeUndefined();
    // Yesterday's
    setAim("ch-bob", creature().whose);
    vi.setSystemTime(Date.now() + 7 * 3600_000);
    expect(aimNow("ch-bob")).toBeUndefined();
    vi.useRealTimers();
  });

  it("from the map's menu: a player's own character's, the GM's whoever's turn it is", () => {
    const linked = (id: string, owner: string) => ({ id, name: id, visible: true, layer: "CHARACTER", metadata: { [LINK_KEY]: { characterId: `ch-${id}`, name: id, ownerId: owner } } }) as unknown as Item;
    const items = [goblin, linked("bob", "p1"), linked("wolf", "p1"), linked("ann", "p2")];
    const c = (id: string) => ({ id: `c-${id}`, name: id, kind: "character", tokenId: id });
    const on = (turn?: string): SceneSnapshot => ({ ...scene(items), fight: turn ? ({ id: "f", started: true, round: 1, turn, combatants: ["g", "bob", "wolf", "ann"].map(c) } as unknown as SceneSnapshot["fight"]) : undefined });
    const [gm, riya] = [{ id: "gm", role: "GM" as const }, { id: "p1", role: "PLAYER" as const }];
    expect([aimerFor(gm, on("c-g"), [])?.key, aimerFor(gm, on("c-ann"), [])?.key, aimerFor(gm, on(), [])]).toEqual(["g", "ch-ann", undefined]);
    const mine = ["ch-bob", "ch-wolf"];
    expect([aimerFor(riya, on("c-wolf"), mine, "ch-bob")?.key, aimerFor(riya, on("c-ann"), mine, "ch-wolf")?.key, aimerFor(riya, on(), mine, undefined)?.key]).toEqual(["ch-wolf", "ch-wolf", "ch-bob"]);
    expect(aimerFor(riya, on("c-g"), ["ch-else"], undefined)).toBeUndefined();
  });

  it("knows what's on it from the map", () => {
    expect(targetHints({ token: "g" }, true, scene([goblin]))).toEqual([{ adv: 1, title: "Restrained", when: undefined }]);
    expect(targetHints({ token: "gone" }, true, scene([goblin]))).toEqual([]);
  });
});
