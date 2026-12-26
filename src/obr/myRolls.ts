/**
 * What this player's characters have to roll right now: a save against the
 * dragon's breath, a check the DM asked for, the save that ends Hold Person,
 * a Constitution save to keep concentrating, a death save, initiative. The
 * sheet lists them, and a small window on the map asks for them wherever the
 * player is (rollPrompt.ts).
 */
import type { Item } from "@owlbear-rodeo/sdk";
import { type CombatState, type Todo, findCombatant } from "../dm/combat";
import { againFor, findDef, fxOf, paramsOf, titleOf } from "../rules";
import { list } from "../rules/build";
import type { LocalState } from "../sheet/state";
import { readLink, readVitals } from "./ids";
import { type OpenCall, readOpenCalls, readRules } from "./openCalls";

export type DueWhat =
  | { kind: "call"; call: OpenCall }
  | { kind: "rest"; call: OpenCall; rest: "shortRest" | "longRest" }
  | { kind: "again"; todo: Todo; ability: string; check: boolean; adv?: 1 }
  | { kind: "concentration"; dc: number; damage: number; spell: string }
  | { kind: "initiative" }
  | { kind: "death"; turn: string };

export interface DueRoll {
  /** Stays the same as long as it's the same roll. */
  key: string;
  character: string;
  name: string;
  /** Its place in the turn order, if it's in it. */
  combatant?: string;
  what: DueWhat;
}

export interface MyCharacter {
  id: string;
  name: string;
  state?: Partial<Pick<LocalState, "concentration" | "concentrationChecks" | "deathSaves">>;
  /** The turn its death save was rolled on last. */
  deathAt?: string;
}

export interface SceneRolls {
  items: readonly Item[];
  metadata: Record<string, unknown>;
  fight?: CombatState;
}

/** The save (or the check) somebody's effect asks for on their turn. */
function askedBy(todo: Todo, fight: CombatState): { ability: string; check: boolean; adv?: 1 } | undefined {
  if (todo.kind === "again") {
    const again = againFor(todo.what);
    const ability = again?.save ?? again?.check;
    return ability ? { ability, check: !again?.save, adv: todo.when === "hurt" && again?.hurt ? 1 : undefined } : undefined;
  }
  if (todo.kind !== "turn") return undefined;
  const found = findDef(todo.what.name);
  const own = fight.effects.find((e) => e.id === todo.effect)?.own;
  const turn = list((own ?? (found ? fxOf(found.def, paramsOf(found.def, { ...todo.what, pick: todo.what.pick ?? found.pick })) : {})).turn)[todo.n ?? 0];
  return turn?.save ? { ability: turn.save, check: false } : undefined;
}

/** Everything due for these characters of this player. `anywhere`: also for one without a token here (its sheet is open). */
export function dueRolls(scene: SceneRolls, me: string, mine: readonly MyCharacter[], anywhere = false): DueRoll[] {
  const out: DueRoll[] = [];
  const own = new Map(mine.map((c) => [c.id, c]));
  const rules = readRules(scene.metadata);
  const { fight } = scene;
  const tokens = new Map(scene.items.map((i) => [i.id, i]));
  const fighters = new Map<string, string>();
  for (const c of fight?.combatants ?? []) {
    const link = readLink(c.tokenId ? tokens.get(c.tokenId)?.metadata : undefined);
    if (link && link.ownerId === me && own.has(link.characterId)) fighters.set(c.id, link.characterId);
  }
  const combatantOf = (character: string) => [...fighters].find(([, id]) => id === character)?.[0];

  for (const call of readOpenCalls(scene.metadata)) {
    for (const w of call.who) {
      const c = own.get(w.c);
      if (w.p !== me || !c) continue;
      const base = { key: `call:${call.id}:${w.c}`, character: c.id, name: c.name, combatant: combatantOf(c.id) };
      if (call.rest) out.push({ ...base, what: { kind: "rest", call, rest: call.rest } });
      else if (call.asked) out.push({ ...base, what: { kind: "call", call } });
    }
  }
  if (rules.saves === "player") {
    for (const todo of fight?.todo ?? []) {
      const character = fighters.get(todo.who);
      if (!character || todo.secret || todo.rolled !== undefined) continue;
      const asked = askedBy(todo, fight!);
      if (asked) out.push({ key: `todo:${todo.id}:${fight!.round}`, character, name: own.get(character)!.name, combatant: todo.who, what: { kind: "again", todo, ...asked } });
    }
  }
  // (Only of characters who are here: the others' are for another day)
  const here = new Set(scene.items.flatMap((i) => {
    const link = readLink(i.metadata);
    return link && link.ownerId === me ? [link.characterId] : [];
  }));
  for (const c of mine) {
    if (!anywhere && !here.has(c.id)) continue;
    const check = c.state?.concentrationChecks?.[0];
    const spell = c.state?.concentration?.name;
    if (check && spell) out.push({ key: `conc:${c.id}:${check.at}`, character: c.id, name: c.name, combatant: combatantOf(c.id), what: { kind: "concentration", dc: check.dc, damage: check.damage, spell } });
  }
  for (const [id, character] of fighters) {
    const c = findCombatant(fight!, id)!;
    const who = own.get(character)!;
    if (c.initiative === undefined) out.push({ key: `init:${fight!.id}:${id}`, character, name: who.name, combatant: id, what: { kind: "initiative" } });
    const saves = who.state?.deathSaves;
    const turn = `${fight!.id}:${fight!.round}:${id}`;
    const hp = readVitals(tokens.get(c.tokenId ?? "")?.metadata)?.hp;
    if (fight!.started && fight!.turn === id && hp === 0 && who.deathAt !== turn && (saves?.successes ?? 0) < 3 && (saves?.failures ?? 0) < 3) out.push({ key: `death:${turn}`, character, name: who.name, combatant: id, what: { kind: "death", turn } });
  }
  return out;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** In words: what to roll, against what, and the DC if they're told. */
export function dueWords(d: DueRoll, showDc = true): { roll: string; about: string; dc?: number; button: string } {
  const { what } = d;
  switch (what.kind) {
    case "call": {
      const { call } = what;
      const a = call.asked!;
      const roll = a.skill ? `${cap(a.skill)}${a.or ? ` or ${cap(a.or.skill)}` : ""} check` : `${cap(a.ability)} ${a.kind}`;
      return { roll, about: call.plain ? "The GM asks for it" : `against ${call.title}${call.from ? ` (${call.from})` : ""}`, dc: call.dc, button: a.or ? "Roll the better one" : `Roll ${a.skill ? cap(a.skill) : `the ${a.kind}`}` };
    }
    case "rest":
      return { roll: what.rest === "longRest" ? "Long rest" : "Short rest", about: "The GM calls a rest", button: what.rest === "longRest" ? "Take a long rest" : "Take a short rest" };
    case "again":
      return { roll: `${cap(what.ability)} ${what.check ? "check" : "save"}`, about: `against ${titleOf(what.todo.what.name, what.todo.what.pick)}`, dc: showDc ? (what.todo.dc ?? findDef(what.todo.what.name)?.def.dc) : undefined, button: `Roll the ${what.check ? "check" : "save"}` };
    case "concentration":
      return { roll: "Constitution save", about: `to keep concentrating on ${what.spell} (took ${what.damage} damage)`, dc: what.dc, button: "Roll the save" };
    case "initiative":
      return { roll: "Initiative", about: "A fight is starting", button: "Roll initiative" };
    case "death":
      return { roll: "Death saving throw", about: "It's your turn, and you're at 0 hit points", button: "Roll it" };
  }
}
