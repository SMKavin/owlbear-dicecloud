/** Library entries in a few words, for lists and headings. */
import { ordinal } from "../../engine/format";
import { conditionLabel } from "../../dm/conditionNames";
import type { Cast } from "../../obr/ask";
import { type EffectDef, type Params, concOf, condsOf, findDef, fxLines, hitLine, hitOf, isInstant, lasts, lastsLine, linesOf, paramsOf, roundsOf } from "../../rules";
import type { Creature } from "./creatures";

/** "2nd-level spell", "Barbarian", "Condition". */
export function kindText(def: EffectDef): string {
  if (def.kind === "spell") return def.lv === 0 ? "Cantrip" : `${ordinal(def.lv ?? 1)}-level spell`;
  if (def.kind === "condition") return "Condition";
  return def.from ?? (def.kind === "item" ? "Item" : def.kind === "feature" ? "Feature" : "In a fight");
}

/** "concentration, 1 minute"; nothing when it lasts until it's removed. */
export function lengthText(def: EffectDef, p: Params = paramsOf(def)): string {
  const rounds = roundsOf(def, p);
  return [concOf(def, p) ? "concentration" : "", isInstant(def, p) ? "over at once" : rounds === undefined ? "" : lasts(rounds)].filter(Boolean).join(", ");
}

/**
 * What it does, in a line for a list. With a choice to make: what the first
 * one does, and the others ("Acid: Resists acid damage. Or Cold, Fire…").
 */
export function summaryOf(def: EffectDef, pick?: string): string {
  const first = pick ?? def.picks?.[0];
  const p = paramsOf(def, { pick: first });
  const gives = condsOf(def, p)
    .filter((c) => c !== def.name.toLowerCase())
    .map((c, i) => (i ? conditionLabel(c).toLowerCase() : conditionLabel(c)));
  // (Damage that's only the number asked for: what it starts at)
  const hit = hitOf(def, p);
  const text = [listNames(gives), hitLine(hit?.dice === "num" ? { ...hit, dice: String(p.num) } : hit, def.num?.toLowerCase()), ...linesOf(def, p)]
    .filter(Boolean)
    .slice(0, 4)
    .join(". ")
    .replace(/\.\. /g, ". ");
  // (A choice that goes by the character's level is made by itself)
  if (pick || !first || !def.picks || def.pickAt) return text;
  const name = /[a-z]{2}/i.test(first) ? first : [def.pickName, first].filter(Boolean).join(" ");
  return `${name}${text && text !== name ? `: ${text.replace(/\.$/, "")}` : ""}. Or ${def.picks.slice(1).join(", ")}.`;
}

/** What each choice does, without what's said of all of them (or of all but one: a rest helps against every level of exhaustion but the last). */
export function choicesOf(def: EffectDef): { pick: string; text: string }[] {
  const said = (def.picks ?? []).map((pick) => ({ pick, says: summaryOf(def, pick).replace(/\.$/, "").split(". ") }));
  const shared = (x: string) => said.filter((s) => s.says.includes(x)).length >= Math.max(2, said.length - 1);
  return said.map(({ pick, says }) => {
    const own = says.filter((x) => !shared(x));
    return { pick, text: (own.length ? own : says).join(". ") };
  });
}

/** What one that somebody asks for does, a line for each, the conditions it gives, and how long it lasts. */
export function saysOf(cast: Omit<Cast, "targets">): { lines: string[]; conds: readonly string[]; length: string } {
  const found = cast.own ? undefined : findDef(cast.name);
  const p = found && paramsOf(found.def, { ...cast, pick: cast.pick ?? found.pick });
  const conds = cast.conds ?? (found && p ? condsOf(found.def, p) : []);
  const gives = conds.filter((c) => c !== cast.name.toLowerCase()).map(conditionLabel);
  const does = found && p ? linesOf(found.def, p, cast.dc) : cast.own ? fxLines(cast.own) : [];
  const conc = cast.conc ?? (!!found && !!p && concOf(found.def, p));
  const time = cast.rounds !== undefined ? lasts(cast.rounds ?? undefined) : found && p ? lastsLine(found.def, p) : lasts(undefined);
  return { lines: [listNames(gives), ...does, cast.note ?? ""].filter(Boolean), conds, length: conc ? `while ${cast.source?.name ?? "its caster"} concentrates${time === "until it's removed" ? "" : `, up to ${time}`}` : time };
}

export const sentences = (list: readonly string[]) => list.filter(Boolean).map((x) => (/[.!?]$/.test(x) ? x : `${x}.`)).join(" ");

/** "1 creature", "up to 3 creatures", "" for as many as there are. */
export function howMany(most: number | undefined): string {
  return most === undefined ? "" : most === 1 ? "one creature" : `up to ${most} creatures`;
}

/** Choices spelled the way they read best in a sentence. */
export const listNames = (names: readonly string[]) => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** These creatures, without their names. A person is no "it". */
export const themOrIt = (list: readonly Creature[]) => (list.length > 1 || list[0]?.whose.character ? "them" : "it");

/**
 * What a player's click does where somebody is asked first: what its button
 * says, and whose say it is. `one`: said right under the creature's name.
 */
export function askingWords(targets: readonly Creature[], one = false): { button?: string; hint: string } | undefined {
  const waits = targets.filter((t) => t.asks);
  if (!waits.length) return undefined;
  const own = targets.filter((t) => !t.asks);
  const asked = [...new Set(waits.flatMap((t) => (t.asks!.away ? [] : [t.asks!.who])))];
  const away = waits.filter((t) => t.asks!.away);
  const about = (list: readonly Creature[]) => (one && list.length === targets.length ? themOrIt(list) : listNames(list.map((t) => t.name)));
  const asks = asked.length ? `sk ${listNames(asked)}` : "";
  return {
    button: own.length ? `Put it on ${own.length > 1 ? `${own.length} creatures` : own[0].name}${asks && ` and a${asks}`}` : asks && `A${asks}`,
    hint: [...asked.map((who) => `${cap(who)} decides what goes on ${about(waits.filter((t) => t.asks!.who === who && !t.asks!.away))}.`), away.length ? `The GM isn't here, so nothing goes on ${about(away)} now.` : ""].filter(Boolean).join(" "),
  };
}

/** How long is left, short enough for a chip: "9 rd", "10 min", "8 h". */
export function shortLeft(rounds: number): string {
  if (rounds < 100) return `${rounds} rd`;
  if (rounds < 600) return `${Math.ceil(rounds / 10)} min`;
  return rounds < 14400 ? `${Math.ceil(rounds / 600)} h` : `${Math.ceil(rounds / 14400)} d`;
}

/** What a click on − or + changes it by: a round, a minute, an hour or a day, as it's shown. */
export function stepOf(rounds: number): { n: number; word: string } {
  if (rounds < 100) return { n: 1, word: "round" };
  if (rounds < 600) return { n: 10, word: "minute" };
  return rounds < 14400 ? { n: 600, word: "hour" } : { n: 14400, word: "day" };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The same in a sentence: "9 rounds left", "8 hours left", "until it's removed". */
export function leftText(rounds: number | undefined): string {
  if (rounds === undefined) return "until it's removed";
  if (rounds < 100) return `${plural(rounds, "round")} left`;
  if (rounds < 600) return `about ${plural(Math.ceil(rounds / 10), "minute")} left`;
  return `about ${rounds < 14400 ? plural(Math.ceil(rounds / 600), "hour") : plural(Math.ceil(rounds / 14400), "day")} left`;
}
