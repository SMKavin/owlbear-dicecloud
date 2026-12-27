/**
 * Putting an effect on creatures from this browser. On the player's own
 * character alone it goes straight on the sheet. The GM puts it anywhere;
 * a player asks the GM's browser to, or without a GM, the other players'.
 */
import { decidesAnything, leavesNothing, partsOf } from "../../dm/calls";
import { putEffect, putText, takeBack } from "../../dm/placing";
import { cannot } from "../../engine/situation";
import { type Cast, NoAnswer, THE_GM, type Whose, ask } from "../../obr/ask";
import { concentrationSeen } from "../../obr/casters";
import { getEveryone } from "../../obr/party";
import { heldBy, sameEffect, titleOf } from "../../rules";
import { newEffectId, ownFrom } from "../../sheet/ownEffects";
import type { CharacterStore } from "../../sheet/store";
import { getSceneSnapshot } from "../sceneStore";

export interface From {
  role: "GM" | "PLAYER";
  /** The open sheet, when it's this player's own. */
  store?: CharacterStore;
}

export interface Placed {
  /** "Bless on Bob and Ann." */
  text: string;
  /** It isn't on anyone yet: the GM says how it went. */
  waits?: boolean;
  /** The monsters' saves, when the GM lets whoever cast it roll them. */
  call?: string;
  /** The GM's record of it, for what's added to it later. */
  about?: string;
  /** Nothing came of it. */
  failed?: boolean;
  undo?: () => Promise<unknown>;
}

const isSheets = (store: CharacterStore | undefined, w: Whose | undefined) => !!store?.editable && !!w?.character && w.character === store.id;

/**
 * Something of the open sheet's own character goes on somebody: on others
 * only, it leaves nothing on the character. (What a blow deals doesn't stay
 * on anyone: that says nothing about the character.)
 */
export function sayWho(cast: Pick<Cast, "name" | "pick" | "source" | "strike" | "targets">, store: CharacterStore | undefined) {
  if (!cast.strike && isSheets(store, cast.source)) store!.putOnSomebody(cast, cast.targets.some((t) => isSheets(store, t)));
}

/** Whether somebody else concentrates on this right now, as far as this browser can tell. */
async function theyHold(who: Whose, name: string): Promise<boolean> {
  const on = who.character ? concentrationSeen(who.character, getSceneSnapshot().items, await getEveryone())?.on : undefined;
  return !!on && sameEffect(on, heldBy(name));
}

/** What a spell on the character does to its hit points, there and then. */
function healOnSheet(cast: Cast, store: CharacterStore): string | undefined {
  const parts = (cast.dealt ?? []).flatMap((s) => s.full);
  if (!parts.length) return undefined;
  const name = store.sheet?.name ?? "The character";
  const barred = parts.some((d) => d.heal) ? cannot(store.counted(), "heal") : [];
  if (barred.length) return `${name} can't regain hit points: ${barred.join(", ")}.`;
  const before = store.hitPoints()?.value ?? 0;
  for (const d of parts) store.changeHealth(d.heal ? -d.amount : d.amount);
  const by = (store.hitPoints()?.value ?? before) - before;
  return by > 0 ? `${name} healed ${by} hit point${by === 1 ? "" : "s"}.` : by < 0 ? `${name} took ${-by} damage.` : `${name} is at full hit points already.`;
}

/** On the sheet itself. */
async function onSheet(cast: Cast, store: CharacterStore): Promise<Placed> {
  const healed = healOnSheet(cast, store);
  if (leavesNothing(cast)) return { text: healed ?? "Nothing of it stays.", failed: false };
  const self = isSheets(store, cast.source);
  // From nobody in particular, or somebody who doesn't concentrate on it: then it ends by itself or by hand
  const told = self || (cast.source && (await theyHold(cast.source, cast.name))) ? cast : { ...cast, conc: false };
  const { added, gifts } = store.addEffects([ownFrom(told, self || !cast.source ? undefined : { id: cast.source.character, name: cast.source.name ?? "someone" })]);
  if (!added.length) return { text: "This sheet can't be changed here.", failed: true };
  const got = gifts.flatMap((g) => [g.temp ? (g.temp.kept ? `${g.temp.total} temporary hit points${/d/.test(g.temp.text) ? ` (${g.temp.text})` : ""}` : `It already has more temporary hit points than ${g.temp.total}`) : "", g.heals ? `${g.heals} hit points` : ""]).filter(Boolean);
  return {
    text: [`${titleOf(cast.name, cast.pick)} on ${store.sheet?.name ?? "the character"}.`, got.length ? `${got.join(", ")}.` : "", healed ?? ""].filter(Boolean).join(" "),
    undo: async () => store.endEffects(added.map((e) => e.id), "undone"),
  };
}

export async function placeEffect(cast: Cast, from: From): Promise<Placed> {
  const { store, role } = from;
  if (!cast.targets.length) return { text: "Choose who it's on.", failed: true };
  sayWho(cast, store);
  // (Just cast, and with a save against it: that's asked of them like of anyone)
  const parts = partsOf(cast);
  if (store && cast.targets.every((t) => isSheets(store, t)) && !(cast.fresh && decidesAnything(parts))) return onSheet(cast, store);
  // What the sheet says about its concentration is on its way: the others needn't wait for it
  const conc = store?.state.concentration;
  const full: Cast = isSheets(store, cast.source) && conc && sameEffect(conc.name, heldBy(cast.name)) ? { ...cast, since: store!.state.concAt ?? conc.since } : cast;
  if (role === "GM") {
    const put = await putEffect(full);
    return { text: putText(full, put), failed: !put.on.length, undo: put.made.length ? () => takeBack(put.made) : undefined };
  }
  try {
    const answer = await ask(THE_GM, { op: "cast", cast: full });
    return { text: answer.text ?? (answer.ok ? `${titleOf(cast.name, cast.pick)}.` : "That didn't work."), waits: answer.waits, call: answer.call, about: answer.about, failed: !answer.ok };
  } catch (err) {
    if (!(err instanceof NoAnswer)) throw err;
  }
  // Nobody runs the game right now: characters' own players can still do it
  const done: string[] = [];
  const not: string[] = [];
  const everyone = await getEveryone();
  for (const t of full.targets) {
    if (isSheets(store, t)) {
      await onSheet({ ...full, targets: [t] }, store!);
      done.push(t.name ?? "you");
      continue;
    }
    const owner = t.character && everyone.find((m) => m.info?.characters.some((c) => c.id === t.character))?.id;
    const by = full.source ? { id: full.source.character, name: full.source.name ?? "someone" } : undefined;
    const answer = owner ? await ask(owner, { op: "sheet", character: t.character!, note: { add: [{ ...ownFrom(full, by), since: full.since, id: newEffectId(), at: Date.now() }] } }).catch(() => undefined) : undefined;
    if (answer?.ok) done.push(t.name ?? "someone");
    else not.push(t.name ?? "someone");
  }
  const why = not.length ? `The GM isn't here to put it on ${not.join(", ")}.` : "";
  return { text: [done.length ? `${titleOf(cast.name, cast.pick)} on ${done.join(", ")}.` : "", why].filter(Boolean).join(" "), failed: !done.length };
}
