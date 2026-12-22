/**
 * Putting an effect on creatures from this browser. On the player's own
 * character alone it goes straight on the sheet. The GM puts it anywhere;
 * a player asks the GM's browser to, or without a GM, the other players'.
 */
import { putEffect, putText } from "../../dm/placing";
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
  /** Nothing came of it. */
  failed?: boolean;
  undo?: () => Promise<unknown>;
}

const isSheets = (store: CharacterStore | undefined, w: Whose | undefined) => !!store?.editable && !!w?.character && w.character === store.id;

/** Whether somebody else concentrates on this right now, as far as this browser can tell. */
async function theyHold(who: Whose, name: string): Promise<boolean> {
  const on = who.character ? concentrationSeen(who.character, getSceneSnapshot().items, await getEveryone())?.on : undefined;
  return !!on && sameEffect(on, heldBy(name));
}

/** On the sheet itself. */
async function onSheet(cast: Cast, store: CharacterStore): Promise<Placed> {
  const self = isSheets(store, cast.source);
  // From nobody in particular, or somebody who doesn't concentrate on it: then it ends by itself or by hand
  const told = self || (cast.source && (await theyHold(cast.source, cast.name))) ? cast : { ...cast, conc: false };
  const { added, gifts } = store.addEffects([ownFrom(told, self || !cast.source ? undefined : { id: cast.source.character, name: cast.source.name ?? "someone" })]);
  if (!added.length) return { text: "This sheet can't be changed here.", failed: true };
  const got = gifts.flatMap((g) => [g.temp ? (g.temp.kept ? `${g.temp.total} temporary hit points${/d/.test(g.temp.text) ? ` (${g.temp.text})` : ""}` : `It already has more temporary hit points than ${g.temp.total}`) : "", g.heals ? `${g.heals} hit points` : ""]).filter(Boolean);
  return {
    text: `${titleOf(cast.name, cast.pick)} on ${store.sheet?.name ?? "the character"}.${got.length ? ` ${got.join(", ")}.` : ""}`,
    undo: async () => store.endEffects(added.map((e) => e.id), "undone"),
  };
}

export async function placeEffect(cast: Cast, from: From): Promise<Placed> {
  const { store, role } = from;
  if (!cast.targets.length) return { text: "Choose who it's on.", failed: true };
  if (store && cast.targets.every((t) => isSheets(store, t))) return onSheet(cast, store);
  // What the sheet says about its concentration is on its way: the others needn't wait for it
  const conc = store?.state.concentration;
  const full: Cast = isSheets(store, cast.source) && conc && sameEffect(conc.name, heldBy(cast.name)) ? { ...cast, since: store!.state.concAt ?? conc.since } : cast;
  if (role === "GM") {
    const put = await putEffect(full);
    return { text: putText(full, put), failed: !put.on.length, undo: put.undo.length ? () => Promise.all(put.undo.map((u) => u())) : undefined };
  }
  try {
    const answer = await ask(THE_GM, { op: "cast", cast: full });
    return { text: answer.text ?? (answer.ok ? `${titleOf(cast.name, cast.pick)}.` : "That didn't work."), waits: answer.waits, failed: !answer.ok };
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
    const answer = owner ? await ask(owner, { op: "sheet", character: t.character!, note: { add: [{ ...ownFrom(full, by), id: newEffectId(), at: Date.now() }] } }).catch(() => undefined) : undefined;
    if (answer?.ok) done.push(t.name ?? "someone");
    else not.push(t.name ?? "someone");
  }
  const why = not.length ? `The GM isn't here to put it on ${not.join(", ")}.` : "";
  return { text: [done.length ? `${titleOf(cast.name, cast.pick)} on ${done.join(", ")}.` : "", why].filter(Boolean).join(" "), failed: !done.length };
}
