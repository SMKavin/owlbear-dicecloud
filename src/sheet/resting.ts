/**
 * What a rest gives back to this character, so that a player can choose
 * between a short and a long one before taking it: the same that
 * CharacterStore.rest() does, and what the library does on top of it.
 */
import { ancestors, descendants, propTitle } from "../dicecloud/normalize";
import type { CharacterData, DCProp } from "../dicecloud/types";
import { firedTriggers } from "../engine/effects";
import { ordinal } from "../engine/format";
import { titleOf } from "../rules";
import { CORE_ABILITIES, attributeVisible, spellSlotLevel } from "./model";
import { afterRest } from "./ownEffects";
import type { CharacterStore } from "./store";

export interface Regained {
  name: string;
  /** How many there are now, and after it; left out where nobody can say (a library's own doing). */
  now?: number;
  then?: number;
}

export interface RestGives {
  /** What there's more of after it. */
  back: Regained[];
  /** What it would give back if it weren't full. */
  full: string[];
  /** Effects that are over after it. */
  ends: string[];
}

const RESTS = new Set(["shortRest", "longRest"]);

/** The feature, action or item something sits in, as the sheet calls it. */
function holderOf(char: CharacterData, p: DCProp): string | undefined {
  const holder = ancestors(char, p).find((a) => (a.type === "feature" || a.type === "action" || a.type === "spell" || a.type === "item") && !a.inactive);
  return holder && propTitle(holder);
}

/** `when`: "shortRest", "longRest", or the name that a library gives another moment (see Places.moments). */
export function restGives(store: CharacterStore, when: string, moment?: DCProp): RestGives {
  const { char, sheet } = store;
  const out: RestGives = { back: [], full: [], ends: [] };
  if (!char || !sheet) return out;
  const long = when === "longRest";
  const matches = (reset: unknown) => reset === when || (long && reset === "shortRest");
  const known = new Set<string>();
  const add = (name: string, now?: number, then?: number) => {
    const key = name.toLowerCase();
    if (known.has(key)) return;
    known.add(key);
    if (now !== undefined && then !== undefined && now >= then) out.full.push(name);
    else out.back.push({ name, now, then });
  };

  if (RESTS.has(when)) out.ends = afterRest(store.effects, when as "shortRest" | "longRest").ended.flatMap((e) => (e.timer ? [] : titleOf(e.name, e.pick)));

  const points = store.hitPoints();
  if (sheet.hp && points && matches(sheet.hp.reset)) add("Hit points", points.value, out.ends.length ? points.ownMax : Math.max(points.max, points.ownMax));
  if (long && sheet.hitDice.length) {
    const left = sheet.hitDice.reduce((n, d) => n + (Number(d.value) || 0), 0);
    const more = store.hitDiceRecovery().reduce((n, d) => n + d.value - (Number(d.prop.value) || 0), 0);
    add("Hit Dice", left, left + more);
  }
  const slots = sheet.spellSlots.filter((s) => matches(s.reset));
  const spent = slots.filter((s) => (Number(s.damage) || 0) > 0);
  if (slots.length && !spent.length) add("Spell slots", 0, 0);
  for (const s of spent) add(s.variableName === "pactSlot" ? "Pact slots" : `${ordinal(spellSlotLevel(s))}-level slots`, Number(s.value) || 0, Number(s.total) || 0);

  const done = new Set([sheet.hp?._id, ...sheet.hitDice.map((d) => d._id), ...sheet.spellSlots.map((s) => s._id)]);
  for (const raw of char.props) {
    if (raw.inactive || raw.removed || done.has(raw._id) || !matches(raw.reset)) continue;
    const p = store.view(raw);
    if (p.type === "attribute") {
      const total = Number(p.total) || 0;
      const damage = Number(p.damage) || 0;
      if (attributeVisible(p)) {
        // (An ability score comes back only if something took from it)
        if (damage || !CORE_ABILITIES.includes(p.variableName ?? "")) add(propTitle(p), total - damage, total);
      } else if (total || damage) add(holderOf(char, p) ?? propTitle(p), damage ? undefined : 0, damage ? undefined : 0);
    } else if ((p.type === "action" || p.type === "spell") && p.uses) {
      const total = Number(p.uses.value) || 0;
      add(propTitle(p), total - (Number(p.usesUsed) || 0), total);
    }
  }
  // What the library does itself then: Portent's new rolls
  const triggers = moment ? firedTriggers(char, moment) : char.props.filter((t) => t.type === "trigger" && !t.inactive && !t.removed && (t.event === when || (RESTS.has(when) && t.event === "anyRest")));
  for (const t of triggers) {
    const holder = holderOf(char, t);
    if (holder && descendants(char, t._id).some((d) => d.type === "adjustment")) add(holder);
  }
  return out;
}
