/**
 * Where DiceCloud's switches, its buttons ("events") and its buffs go on the
 * sheet.
 *
 * On their own they say little: "Portent 1", "Load Wizard Spells". But in
 * DiceCloud each sits inside something, and that's where a player looks for
 * it: on the feature, with the list of spells, on the item. It goes by where
 * it sits and never by its name, so it works for every library.
 */
import { countsNow, groupEffects, onCharacter } from "../dicecloud/effects";
import { ancestors } from "../dicecloud/normalize";
import type { CharacterData, DCProp } from "../dicecloud/types";
import type { Sheet } from "./model";

/** What sits in one thing on the sheet and is used from there. */
export interface Controls {
  switches: DCProp[];
  buttons: DCProp[];
  /** Buffs that are part of it and only say something. */
  cards: DCProp[];
}

export interface Places {
  /** By the id of what they sit in: a feature, a list of spells, a spell, an action, an item, a buff that's on. */
  at: ReadonlyMap<string, Controls>;
  /** Buffs that are on the character, copies of the same one together: in the Effects box. */
  buffs: DCProp[][];
  /** Switches for what the character does now, the player's own and those that are on and change numbers: there as well. */
  switches: DCProp[];
  /** Moments that give something back as a rest does ("Midnight"): with the rests. */
  moments: DCProp[];
  /** Buttons beside the character's death saves in DiceCloud. */
  dying: DCProp[];
  /** What belongs nowhere: a card to read (with what's in it), or a switch or a button alone. */
  others: DCProp[];
}

export const NOWHERE: Places = { at: new Map(), buffs: [], switches: [], moments: [], dying: [], others: [] };

type Seen = Pick<Sheet, "features" | "spellGroups" | "actions" | "equipped" | "carried" | "containers" | "buffs" | "toggles" | "events" | "deathSaves">;

const nothing = (): Controls => ({ switches: [], buttons: [], cards: [] });

export function isOn(toggle: DCProp): boolean {
  return toggle.enabled ? true : toggle.disabled ? false : !!toggle.condition?.value;
}

/**
 * On the character for a while: put there by a spell, a feature or a player.
 * One that a library built in is only if it changes something; else it's a
 * card to read, like the introduction that Tameran's Library brings.
 */
function inPlay(char: CharacterData, buff: DCProp): boolean {
  return onCharacter(char, buff) || countsNow(char, buff);
}

export function placesOf(char: CharacterData, sheet: Seen): Places {
  const cards = sheet.buffs.filter((b) => !inPlay(char, b));
  const buffs = sheet.buffs.filter((b) => !cards.includes(b));
  const shown = new Set<string>();
  const show = (list: readonly (DCProp | undefined)[]) => list.forEach((p) => p && shown.add(p._id));
  show(sheet.features);
  show(sheet.equipped);
  show(sheet.carried);
  show(sheet.buffs);
  for (const g of sheet.spellGroups) show([g.list, ...g.spells]);
  for (const g of sheet.containers) show([g.container, ...g.items]);
  for (const list of Object.values(sheet.actions)) show(list);

  /** The nearest thing around it that's on the sheet. */
  const homeOf = (p: DCProp) => ancestors(char, p).find((a) => shown.has(a._id));
  const at = new Map<string, Controls>();
  const put = (id: string, kind: keyof Controls, p: DCProp) => {
    const c = at.get(id) ?? nothing();
    c[kind].push(p);
    at.set(id, c);
  };
  /** Built from a library, so what's in it is there for good. */
  const inSlot = (p: DCProp) => ancestors(char, p).some((a) => a.type === "propertySlot");

  const switches: DCProp[] = [];
  const moments: DCProp[] = [];
  const dying: DCProp[] = [];
  const alone: DCProp[] = [];
  const spellLists = new Set(sheet.spellGroups.map((g) => g.list?._id));
  for (const t of sheet.toggles) {
    const home = homeOf(t);
    if (home) put(home._id, "switches", t);
    if (home ? home.type !== "buff" && !spellLists.has(home._id) && isOn(t) && countsNow(char, t) : !inSlot(t) || countsNow(char, t)) switches.push(t);
    else if (!home) alone.push(t);
  }
  const deathSaves = sheet.deathSaves?.successes.parentId;
  for (const e of sheet.events) {
    const home = homeOf(e);
    if (home) put(home._id, "buttons", e);
    else if (deathSaves && e.parentId === deathSaves) dying.push(e);
    // (A name for formulas is what other things name to be given back at that moment)
    else if (e.variableName) moments.push(e);
    else alone.push(e);
  }
  for (const c of cards) {
    const home = homeOf(c);
    if (home) put(home._id, "cards", c);
    else alone.push(c);
  }
  return {
    at,
    buffs: groupEffects(buffs),
    switches,
    moments,
    dying,
    others: alone.sort((a, b) => a.left - b.left),
  };
}
