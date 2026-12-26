/**
 * What one of a stat block's own uses (actionEffects.ts) asks of those it's
 * on, and leaves on them, in the shape calls and casts have.
 */
import type { Cast, Whose } from "../obr/ask";
import { type EffectDef, type Params, againOf, condsOf, findDef, fxOf, hitOf, isInstant, noteOf, paramsOf, roundsOf, saveOf } from "../rules";
import { type ActionUse, condsLabel } from "./actionEffects";
import type { NewCall } from "./callStore";
import { scaledHit } from "./calls";

interface Said {
  note?: string;
  rounds?: number | null;
  countOn?: "source" | "target";
  when?: "start" | "end";
}

/** An effect made from a stat block's words, said in full: nobody else can look it up. */
export function saidInFull(def: EffectDef, p: Params, said: Said = {}) {
  const conds = condsOf(def, p);
  const does = fxOf(def, p);
  const plain = !Object.keys(does).length;
  const name = plain && conds.length ? condsLabel(conds) : def.name;
  return {
    name,
    pick: undefined,
    conds: conds.length && !(plain && conds.length === 1) ? [...conds] : undefined,
    own: plain ? undefined : does,
    again: againOf(def, p),
    rounds: said.rounds !== undefined ? said.rounds : (roundsOf(def, p) ?? null),
    countOn: said.countOn ?? def.countOn,
    when: said.when ?? def.when,
    note: said.note?.trim() || [name !== def.name ? `${def.name}.` : "", noteOf(def, p) ?? ""].filter(Boolean).join(" ") || undefined,
  } satisfies Partial<Cast>;
}

/** One use as a call: the save it asks for, its damage, and what stays on those who fail. */
export function callOfUse(use: ActionUse, title: string, source: Whose): Omit<NewCall, "targets"> | undefined {
  const found = use.def ? undefined : findDef(use.name);
  const def = use.def ?? found?.def;
  if (!def) return undefined;
  const told = { pick: use.pick ?? found?.pick ?? def.picks?.[0] };
  const p = paramsOf(def, told);
  const hit = hitOf(def, p);
  const save = saveOf(def, p) ?? use.save ?? hit?.save;
  const dc = use.dc ?? def.dc;
  const cast = isInstant(def, p) ? undefined : use.def ? { ...saidInFull(def, p), dc, source } : { name: def.name, pick: p.pick || undefined, dc, rounds: use.rounds, countOn: use.countOn, when: use.when, source };
  return {
    title,
    source,
    dc,
    asked: save && { kind: "save", ability: save },
    harm: hit && !hit.what ? { by: save ? "save" : undefined, dice: scaledHit(def, told), half: hit.half, plain: true } : undefined,
    cast,
  };
}

/** Everything one trait does to somebody, as one call: they save once against its damage and its poison. */
export function callOfUses(uses: readonly ActionUse[], title: string, source: Whose): Omit<NewCall, "targets"> | undefined {
  const calls = uses.flatMap((u) => callOfUse(u, title, source) ?? []);
  const [first, ...rest] = calls;
  if (!first) return undefined;
  const same = rest.filter((c) => c.asked?.ability === first.asked?.ability && c.dc === first.dc);
  return { ...first, harm: first.harm ?? same.find((c) => c.harm)?.harm, cast: first.cast ?? same.find((c) => c.cast)?.cast };
}
