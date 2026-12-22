/**
 * Putting an effect on creatures, each where it's kept: in the turn order
 * when they and whoever it's from are in it, otherwise on the character's
 * sheet or on the monster itself. The GM's browser does this; players' ask
 * it to (askHost.ts).
 */
import OBR, { type Item } from "@owlbear-rodeo/sdk";
import { type Cast, NoAnswer, type Whose, ask } from "../obr/ask";
import { inOwlbear, whenReady } from "../obr/env";
import { readLink } from "../obr/ids";
import { type PartyMember, getPartyMembers } from "../obr/party";
import { concOf, findDef, heldBy, paramsOf, titleOf } from "../rules";
import { type OwnEffect, newEffectId, ownFrom } from "../sheet/ownEffects";
import { loadCharacters } from "../storage";
import { type CombatState, type NewEffect, effectFrom } from "./combat";
import { endEffect, endMonsterEffects, giveMonster, loadCombat, setConcentrationOn, startEffects, tellSheet, whoIs } from "./fightStore";
import { readInstance } from "./instances";

export interface Put {
  /** Names of those it's on now. */
  on: string[];
  /** Who it isn't on, and why. */
  off: string[];
  /** Takes it back. */
  undo: (() => Promise<unknown>)[];
}

/** An effect for combatants, as somebody told it. */
export function effectsOf(cast: Cast, who: { targets: string[]; source?: string }): NewEffect[] {
  const found = cast.own ? undefined : findDef(cast.name);
  const more: Partial<NewEffect> = {};
  if (cast.dc !== undefined) more.dc = cast.dc;
  if (cast.again) more.again = cast.again;
  if (cast.note) more.note = cast.note;
  if (cast.secret) more.secret = true;
  if (cast.remind) more.remind = true;
  if (cast.temp !== undefined) more.temp = cast.temp;
  if (cast.rounds !== undefined) more.turnsLeft = cast.rounds ?? undefined;
  if (cast.conc !== undefined) more.concentration = cast.conc && !!who.source;
  if (cast.when) more.when = cast.when;
  if (cast.conds) more.conditions = [...cast.conds];
  if (cast.place) more.place = true;
  if (found) {
    const all = effectFrom(found.def, { pick: cast.pick ?? found.pick, level: cast.level, num: cast.num }, who, more);
    return cast.countOn === "target" ? all.flatMap((e) => e.targets.map((t) => ({ ...e, targets: [t], on: t }))) : cast.countOn === "source" && who.source ? all.map((e) => ({ ...e, on: who.source })) : all;
  }
  const effect: NewEffect = { name: cast.name, own: cast.own, targets: who.targets, source: who.source, concentration: false, conditions: [], when: "start", on: who.source, ...more };
  return cast.countOn === "target" ? who.targets.map((t) => ({ ...effect, targets: [t], on: t })) : [effect];
}

/** Which of the targets the fight itself keeps it on. Someone who isn't in it can't be the source of anything there. */
export function inTheFight(state: CombatState | undefined, cast: Pick<Cast, "source" | "targets">): { fighting: string[]; alone: Whose[]; source?: string } {
  const source = state && cast.source ? whoIs(state, cast.source)?.id : undefined;
  const fighting: string[] = [];
  const alone: Whose[] = [];
  for (const t of cast.targets) {
    const c = state && whoIs(state, t);
    if (c && (source || !cast.source)) fighting.push(c.id);
    else alone.push(t);
  }
  return { fighting, alone, source };
}

const sameCreature = (a: Whose | undefined, b: Whose) => !!a && ((!!a.token && a.token === b.token) || (!!a.character && a.character === b.character));

/** The player who has a character, to ask their browser. */
export function ownerOf(character: string, items: readonly Item[], members: readonly PartyMember[]): string | undefined {
  const link = items.map((i) => readLink(i.metadata)).find((l) => l?.characterId === character);
  return link?.ownerId ?? members.find((m) => m.info?.characters.some((c) => c.id === character))?.id;
}

/** Put it on one creature that keeps its own effects. Returns why it couldn't be, or how to take it back. */
async function putAlone(cast: Cast, target: Whose, items: readonly Item[]): Promise<string | (() => Promise<unknown>)> {
  const name = target.name ?? "It";
  const token = items.find((i) => (target.token ? i.id === target.token : !!target.character && readLink(i.metadata)?.characterId === target.character));
  const self = sameCreature(cast.source, target);
  // From nobody in particular: then nobody concentrates on it either
  const effect: OwnEffect = { ...ownFrom(cast.source ? cast : { ...cast, conc: false }, self || !cast.source ? undefined : { id: cast.source.character, name: cast.source.name ?? "someone" }), id: newEffectId(), at: Date.now() };
  if (token && readInstance(token)) {
    await giveMonster(token.id, [effect]);
    if (self && effect.conc) await setConcentrationOn(token.id, heldBy(cast.name));
    return () => endMonsterEffects(token.id, [effect.id]);
  }
  const character = target.character ?? readLink(token?.metadata)?.characterId;
  if (!character) return `${name} isn't in the turn order: add it there first`;
  if (token) {
    // Its player's browser takes it from there, now or when they're back
    await tellSheet(token.id, { add: [effect] });
    return () => tellSheet(token.id, { end: [effect.id] });
  }
  const owner = ownerOf(character, items, await getPartyMembers()) ?? (loadCharacters().some((c) => c.id === character) ? await OBR.player.getId() : undefined);
  const away = `${name}'s player isn't here, and there's no token of theirs on this map`;
  if (!owner) return away;
  try {
    const answer = await ask(owner, { op: "sheet", character, note: { add: [effect] } });
    return answer.ok ? () => ask(owner, { op: "sheet", character, note: { end: [effect.id] } }) : `${name}: ${answer.text ?? "it couldn't be put on the sheet"}`;
  } catch (err) {
    if (err instanceof NoAnswer) return away;
    throw err;
  }
}

/** Put an effect on creatures. */
export async function putEffect(cast: Cast): Promise<Put> {
  const out: Put = { on: [], off: [], undo: [] };
  if (!inOwlbear) throw new Error("This works in an Owlbear room.");
  await whenReady();
  const state = await loadCombat();
  const { fighting, alone, source } = inTheFight(state, cast);
  if (fighting.length) {
    const r = await startEffects(effectsOf(cast, { targets: fighting, source }), cast.since);
    const names = new Map(r?.state.combatants.map((c) => [c.id, c.name]));
    for (const e of r?.result ?? []) {
      out.undo.push(() => endEffect(e.id, true));
      out.on.push(...e.targets.map((t) => names.get(t) ?? "someone"));
    }
  }
  if (alone.length) {
    const items = (await OBR.scene.isReady()) ? await OBR.scene.items.getItems() : [];
    for (const t of alone) {
      const done = await putAlone(cast, t, items);
      if (typeof done === "string") out.off.push(done);
      else {
        out.undo.push(done);
        out.on.push(t.name ?? "someone");
      }
    }
  }
  return out;
}

/** "Bless on Bob and Ann", for a message. */
export function putText(cast: Pick<Cast, "name" | "pick">, put: Put): string {
  const names = put.on.length < 2 ? put.on.join("") : `${put.on.slice(0, -1).join(", ")} and ${put.on[put.on.length - 1]}`;
  return [put.on.length ? `${titleOf(cast.name, cast.pick)} on ${names}.` : "", ...put.off.map((w) => `${w}.`)].filter(Boolean).join(" ");
}

/** Whether an effect needs its caster to concentrate, for telling it before it's put on. */
export function needsConcentration(cast: Pick<Cast, "name" | "pick" | "level" | "num" | "conc" | "own">): boolean {
  if (cast.conc !== undefined) return cast.conc;
  const found = cast.own ? undefined : findDef(cast.name);
  return !!found && concOf(found.def, paramsOf(found.def, { ...cast, pick: cast.pick ?? found.pick }));
}
