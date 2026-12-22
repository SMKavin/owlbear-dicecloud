import { describe, expect, it } from "vitest";
import { chatRoll, playerDiceCard, readableFormula } from "../src/ui/logRoll";
import { formulaCard, rollDice } from "../src/dm/rolls";
import { FixedDice } from "../src/engine/dice";

const player = { id: "p1", name: "Riya", color: "#66ff66", role: "PLAYER" as const, roomId: "r" };

describe("rolling from the log", () => {
  it("reads /r and /roll in the message box, like Roll20", () => {
    expect(chatRoll("/r 2d6+3")).toBe("2d6+3");
    expect(chatRoll("  /roll 1d20 + dexterity.modifier ")).toBe("1d20 + dexterity.modifier");
    expect(chatRoll("/R 1d8")).toBe("1d8");
    expect(chatRoll("/r")).toBeUndefined();
    expect(chatRoll("/rage")).toBeUndefined();
    expect(chatRoll("roll 1d20")).toBeUndefined();
    expect(chatRoll("I /r 1d20")).toBeUndefined();
  });

  it("knows a formula it can read from one it can't", () => {
    expect(readableFormula("1d20 + 5")).toBe(true);
    expect(readableFormula("2d6 + strength.modifier")).toBe(true);
    expect(readableFormula("4d6kh3")).toBe(true);
    expect(readableFormula("1d20 +")).toBe(false);
    expect(readableFormula("((2d6")).toBe(false);
    expect(readableFormula("  ")).toBe(false);
  });

  it("rolls plain dice under the player's name when no character is open, shared the way they chose", () => {
    const card = playerDiceCard(player, "2d6 + 3", "gm")!;
    expect(card.title).toBe("2d6 + 3");
    expect(card.character.name).toBe("Riya");
    expect(card.player).toEqual({ id: "p1", name: "Riya", color: "#66ff66" });
    expect(card.visibility).toBe("gm");
    expect(card.entries).toHaveLength(1);
    expect(card.entries[0].total).toBeGreaterThanOrEqual(5);
    expect(card.entries[0].total).toBeLessThanOrEqual(15);
    // Plain dice only: no character to take values from
    expect(playerDiceCard(player, "1d20 + dexterity.modifier", "public")).toBeUndefined();
    expect(playerDiceCard(player, "nonsense", "public")).toBeUndefined();
  });

  it("lets a typed roll come to less than 0 (damage still stops at 0)", () => {
    expect(rollDice("1d4 - 6", false, new FixedDice([2]), null)!.total).toBe(-4);
    expect(rollDice("1d4 - 6", false, new FixedDice([2]))!.total).toBe(0);
    for (let i = 0; i < 20; i++) expect(formulaCard({ inst: { id: "dm", name: "DM" }, player, visibility: "self" }, "1d4 - 10")!.entries[0].total).toBeLessThan(0);
  });
});
