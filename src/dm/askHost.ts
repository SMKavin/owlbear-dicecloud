/**
 * What players' browsers ask of the GM's: put this spell on those creatures,
 * my character attacked, I made the save. What helps is done right away.
 * What the target could save against, or the attack could miss, waits for
 * the DM's say on the turn order page (a Prompt).
 */
import OBR from "@owlbear-rodeo/sdk";
import { type Answer, type Asker, type AskWhat, type Cast, THE_GM, type Whose, answerAsks } from "../obr/ask";
import { notify } from "../obr/env";
import { concentrationSeen } from "../obr/casters";
import { readLink, readVitals } from "../obr/ids";
import { getPartyMembers, readParty } from "../obr/party";
import { type Ability, findDef, heldBy, hitOf, paramsOf, sameEffect, saveOf, titleOf } from "../rules";
import { characterConcentration } from "./combat";
import { type SaveOutcome, did, endEffect, freeFrom, loadCombat, noteRoll, rollSaves, settleTodo, tryToEnd, whoIs } from "./fightStore";
import { readInstance } from "./instances";
import { type Put, needsConcentration, putEffect, putText } from "./placing";
import { dmGet, dmSet, newId, notifyDm } from "./store";

/** A player's spell that waits for the DM: who did it land on? */
export interface Prompt {
  id: string;
  at: number;
  /** The player who cast it. */
  player: string;
  cast: Cast;
  /** What decides it: whether the attack hit, a save against the DC, or who has the fewest hit points (Sleep). */
  save?: Ability;
  attack?: boolean;
  pool?: boolean;
}

const KEY = "prompts";
/** Nobody comes back to one after this long. */
const STALE_MS = 6 * 3600_000;

export async function loadPrompts(): Promise<Prompt[]> {
  const now = Date.now();
  return ((await dmGet<Prompt[]>(KEY)) ?? []).filter((p) => now - p.at < STALE_MS);
}

async function savePrompts(list: Prompt[]) {
  await dmSet(KEY, list.slice(-20));
  notifyDm("prompts");
}

export async function dropPrompt(id: string) {
  await savePrompts((await loadPrompts()).filter((p) => p.id !== id));
}

/** Roll the saves a prompt waits for, of these targets. Those whose result nobody can tell (no DC) have no `ok`. */
export async function rollPrompt(p: Prompt, targets: readonly Whose[] = p.cast.targets): Promise<SaveOutcome[]> {
  return p.save && targets.length ? rollSaves(targets, { kind: "save", ability: p.save }, p.cast.dc, titleOf(p.cast.name, p.cast.pick)) : [];
}

/** The DM says who it's on after all. */
export async function settlePrompt(p: Prompt, targets: Whose[]): Promise<Put | undefined> {
  const put = targets.length ? await putEffect({ ...p.cast, targets }) : undefined;
  await dropPrompt(p.id);
  return put;
}

/** What has to be known before a spell's effect is on someone. Nothing, for those who want it. */
export function waitsFor(cast: Pick<Cast, "name" | "own" | "pick" | "level">): Pick<Prompt, "save" | "attack" | "pool"> | undefined {
  const found = cast.own ? undefined : findDef(cast.name);
  if (!found) return undefined;
  const { def } = found;
  if (def.on === "self" || def.on === "ally") return undefined;
  const p = paramsOf(def, { ...cast, pick: cast.pick ?? found.pick });
  const save = saveOf(def, p);
  if (save) return { save, ...(def.attack ? { attack: true } : {}) };
  if (def.attack) return { attack: true };
  return hitOf(def, p)?.what ? { pool: true } : undefined;
}

/** Whether this creature is the asker's own: a token linked to them, or a character their browser says it has. */
async function belongsTo(asker: Asker, who: Whose | undefined): Promise<boolean> {
  if (asker.role === "GM") return true;
  if (!who) return false;
  const state = await loadCombat();
  const token = who.token ?? (state && whoIs(state, who)?.tokenId);
  if (token) {
    const [item] = (await OBR.scene.isReady()) ? await OBR.scene.items.getItems([token]) : [];
    const link = readLink(item?.metadata);
    if (link) return link.ownerId === asker.id;
  }
  const player = (await OBR.party.getPlayers()).find((p) => p.id === asker.id);
  return !!who.character && !!readParty(player?.metadata)?.characters.some((c) => c.id === who.character);
}

const NOT_YOURS: Answer = { ok: false, text: "That character isn't yours." };

/** Whether somebody concentrates on this right now. */
async function holds(who: Whose, name: string): Promise<boolean> {
  const state = await loadCombat();
  const c = state && whoIs(state, who);
  const items = (await OBR.scene.isReady()) ? await OBR.scene.items.getItems() : [];
  const item = items.find((i) => i.id === (who.token ?? c?.tokenId));
  const monster = item && readInstance(item);
  const on = monster ? monster.concentration : c ? characterConcentration(c, readVitals(item?.metadata)) : who.character ? concentrationSeen(who.character, items, await getPartyMembers())?.on : undefined;
  return !!on && sameEffect(on, heldBy(name));
}

async function castFor(asker: Asker, cast: Cast): Promise<Answer> {
  if (!Array.isArray(cast?.targets) || !cast.targets.length || typeof cast.name !== "string") return { ok: false, text: "Nobody to put it on." };
  const theirs = !!cast.source && (await belongsTo(asker, cast.source));
  // What's on their own character is theirs to note, whoever it's from: nobody rolls for that any more
  let own = asker.role !== "GM";
  for (const t of cast.targets) own &&= await belongsTo(asker, t);
  if (!theirs && !own && asker.role !== "GM") return cast.source ? NOT_YOURS : { ok: false, text: "Say which of your characters it's from." };
  // What only the DM knows of is the DM's to add
  const clean: Cast = { ...cast, secret: undefined };
  // It hangs on somebody else's concentration only if they do concentrate on it
  if (cast.source && !theirs && needsConcentration(clean) && !(await holds(cast.source, clean.name))) clean.conc = false;
  const waits = asker.role === "GM" || own ? undefined : waitsFor(clean);
  if (!waits) {
    const put = await putEffect(clean);
    return { ok: put.on.length > 0, text: putText(clean, put) };
  }
  const prompt: Prompt = { id: newId("p"), at: Date.now(), player: asker.name, cast: clean, ...waits };
  await savePrompts([...(await loadPrompts()), prompt]);
  const names = clean.targets.map((t) => t.name).filter(Boolean).join(", ");
  void notify(`${clean.source?.name ?? asker.name}: ${titleOf(clean.name, clean.pick)} on ${names}. ${waits.save ? "Roll the save" : waits.attack ? "Say if it hit" : "Say who it reaches"} on the turn order page.`, "INFO");
  return { ok: true, waits: true, text: waits.save ? `The GM rolls the save${clean.targets.length > 1 ? "s" : ""} for ${names}.` : waits.attack ? `The GM says whether it hit ${names}.` : `The GM says who of ${names} it reaches.` };
}

async function handle(what: AskWhat, asker: Asker): Promise<Answer | undefined> {
  switch (what.op) {
    case "cast":
      return castFor(asker, what.cast);
    case "end": {
      const state = await loadCombat();
      const e = state?.effects.find((x) => x.id === what.effect);
      if (!state || !e) return { ok: true };
      const c = what.who && whoIs(state, what.who);
      const on = !!c && e.targets.includes(c.id);
      const cast = !!e.source && (await belongsTo(asker, { combatant: e.source }));
      if (!cast && !(on && (await belongsTo(asker, what.who)))) return NOT_YOURS;
      // Somebody else's spell on several: only the asker's own character is let off
      if (on && e.targets.length > 1 && !(cast && what.all !== false)) await freeFrom(e.id, c.id, "removed");
      else await endEffect(e.id, what.undone);
      return { ok: true };
    }
    case "did": {
      if (!(await belongsTo(asker, what.who))) return NOT_YOURS;
      const ended = await did(what.who, what.what ?? [], what.used ?? []);
      return { ok: true, text: ended.join(", ") || undefined };
    }
    case "saved": {
      if (!(await belongsTo(asker, what.who))) return NOT_YOURS;
      const state = await loadCombat();
      const c = state && whoIs(state, what.who);
      if (what.todo) {
        const t = state?.todo?.find((x) => x.id === what.todo);
        if (!t || t.who !== c?.id) return { ok: false, text: "That isn't due any more." };
        if (what.ok === undefined) {
          await noteRoll(what.todo, Number(what.total) || 0);
          return { ok: true, waits: true, text: "The GM says whether that's enough." };
        }
        const r = await settleTodo(what.todo, { ok: what.ok });
        return { ok: true, text: r?.notices.join(" ") || undefined };
      }
      if (!what.effect || !c || what.ok === undefined) return { ok: false };
      const r = await tryToEnd(what.effect, c.id, { ok: what.ok });
      return { ok: true, text: r?.notices.join(" ") || undefined };
    }
    default:
      return undefined;
  }
}

/** The GM's one runner tab answers what players ask. Returns a function that stops it. */
export function hostAsks(): () => void {
  return answerAsks(() => THE_GM, handle);
}
