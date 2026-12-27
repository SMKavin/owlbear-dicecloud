/**
 * Putting an effect on creatures, each where it's kept: in the turn order
 * when they and whoever it's from are in it, otherwise on the character's
 * sheet or on the monster itself. The GM's browser does this; players' ask
 * it to (askHost.ts).
 */
import OBR, { type Item } from "@owlbear-rodeo/sdk";
import { type Cast, NoAnswer, type Whose, ask } from "../obr/ask";
import { concentrationSeen } from "../obr/casters";
import { inOwlbear, whenReady } from "../obr/env";
import { readLink } from "../obr/ids";
import type { SheetNote } from "../obr/inbox";
import { type PartyMember, getEveryone, getPartyMembers, hasCharacter } from "../obr/party";
import { concOf, findDef, heldBy, paramsOf, sameEffect, titleOf } from "../rules";
import { type OwnEffect, newEffectId, ownFrom, same } from "../sheet/ownEffects";
import { loadCharacters } from "../storage";
import type { Made } from "./calls";
import { type CombatState, type NewEffect, effectFrom, ownOn } from "./combat";
import { conditionsByToken, setTokenCondition } from "./conditions";
import { type Kept, bringBack, changeKept, endEffect, loadCombat, setConcentrationOn, setEffectTargets, startEffects, tellSheet, whoIs } from "./fightStore";
import { readInstance } from "./instances";

export interface Put {
  /** Names of those it's on now. */
  on: string[];
  /** The same, as they were told. */
  got: Whose[];
  /** Who it isn't on, and why. */
  off: string[];
  /** Where it went, to take it back. */
  made: Made[];
}

/** Take an effect back from where it was put: it was a mistake, so nothing follows on it. */
export async function takeBack(made: readonly Made[]): Promise<void> {
  const own = new Map<string, Kept>();
  for (const m of made) if ((m.on === "monster" || m.on === "sheet") && m.token) changeFor(own, m.token, { end: [m.id], add: m.was });
  await changeKept(own);
  for (const m of made) {
    if (m.on === "fight") await endFor(m.id, m.who);
    else if (m.on === "instead") await bringBack(m.of);
    else if (m.on === "focus") await tellCaster(m.source, m.player, { conc: { name: m.name, again: true } });
    else if (m.on === "held") await tellCaster(m.source, m.player, { conc: { name: null, was: m.name } });
    else if (m.on === "condition") await setTokenCondition(m.token, m.key, false);
    else if (m.on === "sheet" && !m.token && m.player) await ask(m.player, { op: "sheet", character: m.character, note: { end: [m.id] } }).catch(() => undefined);
  }
}

/** An effect of the fight, for these of those it's on, or for everyone. */
async function endFor(id: string, who?: readonly string[]) {
  const left = who && (await loadCombat())?.effects.find((e) => e.id === id)?.targets.filter((t) => !who.includes(t));
  await (left?.length ? setEffectTargets(id, left) : endEffect(id, true));
}

/** Something for the sheet of whoever cast it: straight to its player, or by its token for when they're back. */
export async function tellCaster(source: Whose, player: string, note: Omit<SheetNote, "id" | "t">): Promise<void> {
  if (!source.character) return;
  const answer = await ask(player, { op: "sheet", character: source.character, note }).catch(() => undefined);
  if (!answer?.ok && source.token) await tellSheet(source.token, note);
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

/** Which of the targets the fight itself keeps it on. Someone who isn't in it can't be the source of anything there (what only the DM sees is in it all the same, from nobody). */
export function inTheFight(state: CombatState | undefined, cast: Pick<Cast, "source" | "targets" | "secret">): { fighting: string[]; alone: Whose[]; source?: string } {
  const source = state && cast.source ? whoIs(state, cast.source)?.id : undefined;
  const fighting: string[] = [];
  const alone: Whose[] = [];
  for (const t of cast.targets) {
    const c = state && whoIs(state, t);
    if (c && (source || !cast.source || cast.secret)) fighting.push(c.id);
    else alone.push(t);
  }
  return { fighting, alone, source };
}

/** One thing more to change of what a token's creature keeps itself. */
function changeFor(own: Map<string, Kept>, token: string, { add = [], end = [] }: Kept) {
  const had = own.get(token);
  const all = { add: [...(had?.add ?? []), ...add], end: [...(had?.end ?? []), ...end] };
  own.set(token, { add: all.add.length ? all.add : undefined, end: all.end.length ? all.end : undefined });
}

const sameCreature = (a: Whose | undefined, b: Whose) => !!a && ((!!a.token && a.token === b.token) || (!!a.character && a.character === b.character));

/** The player who has a character, to ask their browser. */
export function ownerOf(character: string, items: readonly Item[], members: readonly PartyMember[]): string | undefined {
  const link = items.map((i) => readLink(i.metadata)).find((l) => l?.characterId === character);
  return link?.ownerId ?? members.find((m) => hasCharacter(m, character))?.id;
}

/**
 * Put it on one creature that keeps its own effects. `own`: what's to change
 * on tokens, for all of them in one go. Returns why it couldn't be, or where
 * it goes (nowhere, if it had it).
 */
async function putAlone(cast: Cast, target: Whose, items: readonly Item[], own: Map<string, Kept>): Promise<string | Made | undefined> {
  const name = target.name ?? "It";
  // A sheet is its player's, and a token everybody's
  if (cast.secret) return `${name} isn't in the turn order: only there can you have one that nobody else sees`;
  const token = items.find((i) => (target.token ? i.id === target.token : !!target.character && readLink(i.metadata)?.characterId === target.character));
  const self = sameCreature(cast.source, target);
  // (A sheet doesn't tell its player the name of somebody who's still hidden)
  const by = items.find((i) => !!cast.source?.token && i.id === cast.source.token)?.visible === false ? undefined : cast.source?.name;
  // From nobody in particular: then nobody concentrates on it either
  const effect: OwnEffect = { ...ownFrom(cast.source ? cast : { ...cast, conc: false }, self || !cast.source ? undefined : { id: cast.source.character, name: by ?? "someone" }), id: newEffectId(), at: Date.now() };
  if (effect.conc && effect.by?.id && cast.since) effect.since = cast.since;
  const had = ownOn(token).filter((e) => same(e, effect));
  const was = had.length ? had : undefined;
  if (token && readInstance(token)) {
    changeFor(own, token.id, { add: [effect] });
    if (self && effect.conc) await setConcentrationOn(token.id, heldBy(cast.name));
    return { on: "monster", token: token.id, id: effect.id, was };
  }
  const character = target.character ?? readLink(token?.metadata)?.characterId;
  if (!character) {
    // Nobody keeps effects for it. It can have a condition all the same, without a level or an end
    const def = cast.own ? undefined : findDef(cast.name)?.def;
    if (!token || def?.kind !== "condition") return `${name} isn't in the turn order: add it there first`;
    const key = def.name.toLowerCase();
    if (conditionsByToken(items).get(token.id)?.includes(key)) return undefined;
    await setTokenCondition(token.id, key, true);
    return { on: "condition", token: token.id, key };
  }
  if (token) {
    // Its player's browser takes it from there, now or when they're back
    changeFor(own, token.id, { add: [effect] });
    return { on: "sheet", token: token.id, character, id: effect.id, was };
  }
  const owner = ownerOf(character, items, await getPartyMembers()) ?? (loadCharacters().some((c) => c.id === character) ? await OBR.player.getId() : undefined);
  const away = `${name}'s player isn't here, and there's no token of theirs on this map`;
  if (!owner) return away;
  try {
    const answer = await ask(owner, { op: "sheet", character, note: { add: [effect] } });
    return answer.ok ? { on: "sheet", character, player: owner, id: effect.id } : `${name}: ${answer.text ?? "it couldn't be put on the sheet"}`;
  } catch (err) {
    if (err instanceof NoAnswer) return away;
    throw err;
  }
}

/**
 * Put an effect on creatures. `joins`: the same casting has it on somebody in
 * the fight already, and these are added there; `apart`: they get one of their
 * own beside it, as something about theirs is different.
 */
export async function putEffect(cast: Cast, { joins, apart }: { joins?: string; apart?: boolean } = {}): Promise<Put> {
  const out: Put = { on: [], got: [], off: [], made: [] };
  if (!inOwlbear) throw new Error("This works in an Owlbear room.");
  await whenReady();
  const state = await loadCombat();
  const { fighting, alone, source } = inTheFight(state, cast);
  // (Another one that needs concentration would end the first)
  const there = joins ? state?.effects.find((e) => e.id === joins && e.concentration) : undefined;
  if (fighting.length && there && !apart) {
    const more = fighting.filter((t) => !there.targets.includes(t));
    if (more.length) await setEffectTargets(there.id, [...there.targets, ...more]);
    out.made.push({ on: "fight", id: there.id, who: more });
    out.on.push(...state!.combatants.filter((c) => fighting.includes(c.id)).map((c) => c.name));
  } else if (fighting.length) {
    // (It's the same casting: unless somebody said so, it lasts as long as that)
    const lasting = there && cast.rounds === undefined ? { rounds: there.turnsLeft ?? null, when: cast.when ?? there.when } : {};
    const r = await startEffects(effectsOf({ ...cast, ...lasting }, { targets: fighting, source }), cast.since, !!there);
    const names = new Map(r?.state.combatants.map((c) => [c.id, c.name]));
    for (const e of r?.result ?? []) {
      out.made.push({ on: "fight", id: e.id });
      out.on.push(...e.targets.map((t) => names.get(t) ?? "someone"));
    }
    if (r?.ended) out.made.push({ on: "instead", of: r.ended });
  }
  if (fighting.length) out.got.push(...cast.targets.filter((t) => !alone.includes(t)));
  if (alone.length) {
    const items = (await OBR.scene.isReady()) ? await OBR.scene.items.getItems() : [];
    const own = new Map<string, Kept>();
    for (const t of alone) {
      const done = await putAlone(cast, t, items, own);
      if (typeof done === "string") out.off.push(done);
      else {
        if (done) out.made.push(done);
        out.on.push(t.name ?? "someone");
        out.got.push(t);
      }
    }
    await changeKept(own);
    const held = !fighting.length && (await holdFor(cast, out.got, items));
    if (held) out.made.push(held);
  }
  return out;
}

/**
 * In the turn order, whoever it's from concentrates on it from then on.
 * Outside it their sheet has to be told, if it wasn't cast there: without
 * its caster's concentration it would be over in a moment.
 */
async function holdFor(cast: Cast, on: readonly Whose[], items: readonly Item[]): Promise<Made | undefined> {
  const { source } = cast;
  // (A sheet that has it on itself knows)
  if (!source?.character || cast.since !== undefined || !on.length || on.some((t) => sameCreature(source, t)) || !needsConcentration(cast)) return undefined;
  const name = heldBy(cast.name);
  const everyone = await getEveryone();
  const seen = concentrationSeen(source.character, items, everyone)?.on;
  const player = ownerOf(source.character, items, everyone);
  if (!player || (seen && sameEffect(seen, name))) return undefined;
  await tellCaster(source, player, { conc: { name } });
  return { on: "held", source, player, name };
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
