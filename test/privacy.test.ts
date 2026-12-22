// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { ByteDice } from "../src/engine/dice";
import { rollBlind, type BlindRequest } from "../src/obr/rollLog";
import { generateKeyPair, isEnvelope, open, openBytes, ownBytes, seal, sealBytes } from "../src/obr/sealed";
import { gunzip, gzip } from "../src/obr/sheetShare";
import { diceOnly, redactCard, type RollCard } from "../src/engine/rollCard";

describe("sealed messages", () => {
  it("only the GM's key opens them", async () => {
    const gm = await generateKeyPair();
    const other = await generateKeyPair();
    const card = { title: "Stealth check", total: 17 };
    const env = await seal(gm.pub, card);
    expect(isEnvelope(env)).toBe(true);
    // Not "17": the ciphertext is base64, which has "17" in it now and then
    expect(JSON.stringify(env)).not.toMatch(/Stealth|total/);
    expect(await open(gm, env)).toEqual(card);
    expect(await open(other, env)).toBeUndefined();
    // Pretending to be for the other key doesn't help
    expect(await open(other, { ...env, kid: other.pub.kid })).toBeUndefined();
  });

  it("refuses an envelope that was changed", async () => {
    const gm = await generateKeyPair();
    const env = await seal(gm.pub, { a: 1 });
    const bytes = atob(env.ct).split("");
    bytes[0] = String.fromCharCode(bytes[0].charCodeAt(0) ^ 1);
    expect(await open(gm, { ...env, ct: btoa(bytes.join("")) })).toBeUndefined();
  });

  it("a sheet's copy for the GM: packed, sealed, and opened only by the GM's key", async () => {
    const gm = await generateKeyPair();
    const player = await generateKeyPair();
    const text = JSON.stringify({ creatures: [{ name: "Bob", secret: "is a doppelgänger" }], pad: "x".repeat(50_000) });
    const { ct, ...env } = await sealBytes(gm.pub, await gzip(text));
    expect(ct.length).toBeLessThan(2000);
    // It goes in pieces, which make up the text again
    const parts = ct.match(/.{1,100}/g)!;
    const packed = await openBytes(gm, { ...env, ct: parts.join("") });
    expect(await gunzip(packed!)).toBe(text);
    expect(await openBytes(player, { ...env, ct })).toBeUndefined();
    expect(await openBytes(gm, { ...env, ct: parts.slice(1).join("") })).toBeUndefined();
  });

  it("the private key can't be read out", async () => {
    const gm = await generateKeyPair();
    expect(gm.privateKey.extractable).toBe(false);
    await expect(crypto.subtle.exportKey("jwk", gm.privateKey)).rejects.toThrow();
  });

  it("each message uses a fresh key, so the same card looks different every time", async () => {
    const gm = await generateKeyPair();
    const a = await seal(gm.pub, { x: 1 });
    const b = await seal(gm.pub, { x: 1 });
    expect(a.ct).not.toBe(b.ct);
    expect(a.epk.x).not.toBe(b.epk.x);
  });
});

describe("secret checks", () => {
  const ask = (stubId: string, advantage: -1 | 0 | 1 = 0): BlindRequest => ({
    type: "blind",
    stubId,
    title: "Stealth check",
    kind: "check",
    bonus: 3,
    advantage,
    dice: [{ size: 4, sign: 1 }],
    character: { name: "Bob" },
    player: { id: "p1", name: "Riya" },
  });
  const total = (c: RollCard) => c.entries[0].total;

  it("every tab of the GM's browser rolls the same, and nobody else can work it out", async () => {
    const gm = await generateKeyPair();
    const other = await generateKeyPair();
    const roll = async (keys: typeof gm, id: string) => rollBlind(ask(id, 1), new ByteDice(await ownBytes(id, keys)));
    const ids = Array.from({ length: 30 }, (_, i) => `roll-${i}`);
    const first = await Promise.all(ids.map((id) => roll(gm, id)));
    const second = await Promise.all(ids.map((id) => roll(gm, id)));
    const theirs = await Promise.all(ids.map((id) => roll(other, id)));
    expect(second.map((c) => c.entries)).toEqual(first.map((c) => c.entries));
    expect(theirs.map(total)).not.toEqual(first.map(total));
    // Different checks, different dice
    expect(new Set(first.map((c) => c.entries[0].breakdown)).size).toBeGreaterThan(20);
    expect(first[0]).toMatchObject({ id: "roll-0", visibility: "gm", player: { id: "p1" } });
  });

  it("their dice are fair", async () => {
    const gm = await generateKeyPair();
    const counts = new Array(21).fill(0);
    for (let i = 0; i < 500; i++) for (const v of new ByteDice(await ownBytes(`x${i}`, gm)).roll(16, 20)) counts[v]++;
    expect(counts[0]).toBe(0);
    // 8000 dice: 400 of each number, give or take
    for (let v = 1; v <= 20; v++) expect(Math.abs(counts[v] - 400)).toBeLessThan(110);
  });

  it("with the bytes used up, the dice go on at random", () => {
    const dice = new ByteDice(new Uint8Array([255, 255, 255, 255, 0, 0, 0, 0]));
    const [a, b, ...rest] = dice.roll(40, 6);
    expect([a, b]).toEqual([6, 1]);
    expect(rest.every((v) => v >= 1 && v <= 6)).toBe(true);
    expect(new Set(rest).size).toBeGreaterThan(1);
  });
});

describe("what players get of the GM's rolls", () => {
  const card: RollCard = {
    v: 1,
    id: "c1",
    time: 1,
    title: "Scimitar",
    character: { id: "monster:i1", name: "Goblin 1" },
    player: { id: "gm", name: "DM" },
    visibility: "public",
    reveal: "total",
    entries: [
      { kind: "attack", label: "To hit", breakdown: "1d20 [14] + 4", total: 18, natural: 14, advantage: 0 },
      { kind: "damage", breakdown: "1d6 [5] + 2", total: 7, damageType: "slashing", was: 6, edited: true },
    ],
  };

  it("finds the dice in a breakdown", () => {
    expect(diceOnly("1d20 [14] + 4")).toBe("1d20 [14]");
    expect(diceOnly("2d20 [~~3~~, 15] + 5 + 1d4 [2]")).toBe("2d20 [~~3~~, 15] + 1d4 [2]");
    expect(diceOnly("5")).toBeUndefined();
  });

  it("totals only: no dice, no modifiers", () => {
    const r = redactCard(card);
    expect(r.redacted).toBe("total");
    expect(r.reveal).toBeUndefined();
    expect(r.entries.map((e) => e.total)).toEqual([18, 7]);
    expect(JSON.stringify(r)).not.toMatch(/breakdown|"natural"|"was"|\[14\]/);
  });

  it("dice only: no modifiers, no totals", () => {
    const r = redactCard(card, "dice");
    expect(r.entries.map((e) => e.breakdown)).toEqual(["1d20 [14]", "1d6 [5]"]);
    expect(r.entries.every((e) => e.total === undefined)).toBe(true);
    expect(JSON.stringify(r)).not.toMatch(/\+ 4|\+ 2|18|"was"/);
  });

  it("hidden: only that the GM rolled", () => {
    const r = redactCard(card, "hidden");
    expect(r.stub).toBe(true);
    expect(JSON.stringify(r)).not.toMatch(/Scimitar|Goblin|18|14|monster/);
  });

  it("everything: the card as it is, without the GM's notes", () => {
    const r = redactCard({ ...card, reveal: undefined });
    expect(r.entries).toEqual(card.entries);
  });
});
