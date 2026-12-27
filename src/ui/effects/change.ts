/**
 * Changing an effect that's on somebody, from whatever page shows it: it may
 * be the fight's (the GM's browser changes that), or the creature's own (on
 * its player's sheet, or on the monster).
 */
import OBR from "@owlbear-rodeo/sdk";
import type { DCProp } from "../../dicecloud/types";
import type { FightEffectChip } from "../../dm/combat";
import { changeEffect, endEffect, endMonsterEffects, freeFrom, giveMonster, putBack, setMonsterEffect, tellSheet, tryToEnd } from "../../dm/fightStore";
import { readInstance } from "../../dm/instances";
import { NoAnswer, THE_GM, type Whose, ask } from "../../obr/ask";
import { inOwlbear } from "../../obr/env";
import { readVitals } from "../../obr/ids";
import type { SheetNote } from "../../obr/inbox";
import { titleOf } from "../../rules";
import { isFor } from "../../sheet/copies";
import type { OnCharacter } from "../../sheet/onCharacter";
import type { CharacterStore } from "../../sheet/store";
import type { From } from "./place";

export interface Holder extends Whose {
  /** It's a monster, which keeps its own effects on its token. */
  monster?: boolean;
  /** The player whose character it is (Owlbear id). */
  owner?: string;
}

/** The open sheet keeps this effect itself. */
const ownSheet = (chip: FightEffectChip, from: From): CharacterStore | undefined => (chip.sheet && from.store?.editable && from.store.effects.some((e) => e.id === chip.id) ? from.store : undefined);

async function askGm(what: Parameters<typeof ask>[1]): Promise<string | undefined> {
  try {
    const a = await ask(THE_GM, what);
    if (!a.ok) throw new Error(a.text ?? "That didn't work.");
    return a.text;
  } catch (err) {
    if (err instanceof NoAnswer) throw new Error("The GM isn't here to change the turn order.");
    throw err;
  }
}

/** Something for a character's sheet that isn't open here: by way of its token, or of its player's browser. */
async function toSheet(holder: Holder, from: From, note: Omit<SheetNote, "id" | "t">): Promise<void> {
  if (holder.token && from.role === "GM") return tellSheet(holder.token, note);
  if (!holder.character || !holder.owner) throw new Error("Its player's sheet keeps this one.");
  try {
    const a = await ask(holder.owner, { op: "sheet", character: holder.character, note });
    if (!a.ok) throw new Error(a.text ?? "That didn't work.");
  } catch (err) {
    if (err instanceof NoAnswer) throw new Error("Its player isn't here to change their sheet.");
    throw err;
  }
}

/** Puts it back as it was. */
export type Undo = () => Promise<unknown>;

/** An effect a creature keeps itself, as its token has it. */
const keptOn = async (holder: Holder, id: string) => {
  if (!holder.token || !inOwlbear) return undefined;
  const [item] = await OBR.scene.items.getItems([holder.token]);
  return item && (readInstance(item)?.fx ?? readVitals(item.metadata)?.fx)?.find((e) => e.id === id);
};

/** End it: for the one it's shown on, or for everyone it's on. Returns how to undo that, where it can be. */
export async function endShown(chip: FightEffectChip, holder: Holder, from: From, all = true): Promise<Undo | undefined> {
  const store = ownSheet(chip, from);
  if (store) {
    const undo = store.removeEffects([chip.id]);
    return undo && (async () => undo());
  }
  if (chip.sheet) {
    const was = await keptOn(holder, chip.id);
    if (holder.monster && holder.token) {
      await endMonsterEffects(holder.token, [chip.id]);
      return was && (() => giveMonster(holder.token!, [was]));
    }
    await toSheet(holder, from, { end: [chip.id] });
    return was && (() => toSheet(holder, from, { add: [was] }));
  }
  if (from.role !== "GM") {
    await askGm({ op: "end", effect: chip.id, who: holder, all });
    return () => askGm({ op: "back", effect: chip.id });
  }
  if (all || !holder.combatant) await endEffect(chip.id);
  else await freeFrom(chip.id, holder.combatant, "removed");
  return () => putBack(chip.id);
}

/**
 * End buffs that DiceCloud has on the character, with what they belong to
 * here. If that's in the turn order, it's ended there, and DiceCloud's copy
 * goes with it. Returns how to bring everything back.
 */
export async function endBuffs(buffs: readonly DCProp[], on: Pick<OnCharacter, "effects" | "combatant" | "tokens">, store: CharacterStore, role: From["role"]): Promise<Undo | undefined> {
  const holder = { combatant: on.combatant, token: on.tokens[0], character: store.id, name: store.sheet?.name };
  // (Somebody else's Bless isn't what DiceCloud's own is from)
  const chips = on.effects.filter((e) => !e.sheet && (e.mine || e.source || !e.from));
  const inFight = new Map<FightEffectChip, DCProp>();
  for (const c of store.copies) {
    const buff = !c.off && c.id ? buffs.find((b) => b._id === c.id) : undefined;
    const chip = buff && chips.find((e) => isFor(c, e.on));
    if (chip) inFight.set(chip, buff);
  }
  const undo: Undo[] = [];
  for (const chip of inFight.keys()) {
    const back = await endShown(chip, holder, { role, store }, !!chip.mine || !!chip.source);
    if (back) undo.push(back);
  }
  const rest = buffs.filter((b) => ![...inFight.values()].includes(b));
  const back = store.endEffect(rest);
  if (back) undo.push(async () => back());
  return undo.length ? () => Promise.all(undo.map((u) => u())) : undefined;
}

/** Change how long it lasts (null: until it's removed), or its choice. */
export async function changeShown(chip: FightEffectChip, holder: Holder, from: From, change: { left?: number | null; pick?: string; dc?: number | null }): Promise<void> {
  const own = { ...(change.left !== undefined ? { left: change.left === null ? undefined : Math.max(1, change.left) } : {}), ...(change.pick !== undefined ? { pick: change.pick } : {}), ...(change.dc !== undefined ? { dc: change.dc ?? undefined } : {}) };
  const store = ownSheet(chip, from);
  if (store) return store.changeEffect(chip.id, own);
  if (chip.sheet) {
    if (holder.monster && holder.token) return setMonsterEffect(holder.token, chip.id, own);
    return toSheet(holder, from, { set: { id: chip.id, ...own } });
  }
  if (from.role !== "GM") throw new Error("The GM's turn order keeps this one.");
  await changeEffect(chip.id, { turnsLeft: change.left, pick: change.pick, dc: change.dc });
}

/** The save (or the check) that ends it was made elsewhere, or the DM says so. */
export async function savedAgainst(chip: FightEffectChip, holder: Holder, from: From, ok: boolean): Promise<string> {
  const title = titleOf(chip.on.name, chip.on.pick);
  const store = ownSheet(chip, from);
  // Without a turn order nobody else has to know
  if (store && !holder.combatant) {
    if (ok) store.endEffects([chip.id]);
    return ok ? `${title} is over.` : `${title} goes on.`;
  }
  if (from.role !== "GM") return (await askGm({ op: "saved", who: holder, effect: chip.id, ok })) ?? (ok ? `${title} is over.` : `${title} goes on.`);
  if (holder.combatant) {
    const r = await tryToEnd(chip.id, holder.combatant, { ok });
    return r?.notices.join(" ") || (ok ? `${title} is over.` : `${title} goes on.`);
  }
  if (ok) await endShown(chip, holder, from, false);
  return ok ? `${title} is over.` : `${title} goes on.`;
}
