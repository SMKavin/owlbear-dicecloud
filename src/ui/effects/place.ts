/**
 * Putting an effect on creatures from this browser. On the player's own
 * character alone it goes straight on the sheet. The GM puts it anywhere;
 * a player asks the GM's browser to. Without a GM here, another character's
 * player is asked (obr/playerAsks.ts), and nothing goes on a monster.
 */
import { decidesAnything, leavesNothing, partsOf } from "../../dm/calls";
import { needsConcentration, putEffect, putText, takeBack } from "../../dm/placing";
import { cannot } from "../../engine/situation";
import { type Cast, NoAnswer, THE_GM, type Whose, ask } from "../../obr/ask";
import { concentrationSeen } from "../../obr/casters";
import { getPlayer } from "../../obr/env";
import { getEveryone, hasCharacter } from "../../obr/party";
import { noteSent } from "../../obr/playerAsks";
import { heldBy, sameEffect, titleOf } from "../../rules";
import { newEffectId, ownFrom, same } from "../../sheet/ownEffects";
import type { CharacterStore } from "../../sheet/store";
import { getSceneSnapshot } from "../sceneStore";
import { listNames } from "./words";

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
export async function onSheet(cast: Cast, store: CharacterStore): Promise<Placed> {
  const healed = healOnSheet(cast, store);
  if (leavesNothing(cast)) return { text: healed ?? "Nothing of it stays.", failed: false };
  const self = isSheets(store, cast.source);
  // From nobody in particular, or somebody who doesn't concentrate on it: then it ends by itself or by hand
  const told = self || (cast.source && (await theyHold(cast.source, cast.name))) ? cast : { ...cast, conc: false };
  const effect = ownFrom(told, self || !cast.source ? undefined : { id: cast.source.character, name: cast.source.name ?? "someone" });
  const was = store.effects.filter((e) => same(e, effect));
  const { added, gifts } = store.addEffects([effect]);
  if (!added.length) return { text: "This sheet can't be changed here.", failed: true };
  const got = gifts.flatMap((g) => [g.temp ? (g.temp.kept ? `${g.temp.total} temporary hit points${/d/.test(g.temp.text) ? ` (${g.temp.text})` : ""}` : `It already has more temporary hit points than ${g.temp.total}`) : "", g.heals ? `${g.heals} hit points` : ""]).filter(Boolean);
  return {
    text: [`${titleOf(cast.name, cast.pick)} on ${store.sheet?.name ?? "the character"}.`, got.length ? `${got.join(", ")}.` : "", healed ?? ""].filter(Boolean).join(" "),
    undo: async () => {
      store.endEffects(added.map((e) => e.id), "undone");
      // The one from before, whose place it took
      store.addEffects(was);
    },
  };
}

export async function placeEffect(cast: Cast, from: From): Promise<Placed> {
  const { store, role } = from;
  if (!cast.targets.length) return { text: "Choose who it's on.", failed: true };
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
  const title = titleOf(cast.name, cast.pick);
  const [everyone, { id: me }] = await Promise.all([getEveryone(), getPlayer()]);
  if (everyone.some((m) => m.role === "GM")) {
    try {
      const answer = await ask(THE_GM, { op: "cast", cast: full });
      return { text: answer.text ?? (answer.ok ? `${title}.` : "That didn't work."), waits: answer.waits, call: answer.call, about: answer.about, failed: !answer.ok };
    } catch (err) {
      if (!(err instanceof NoAnswer)) throw err;
      return { text: "The GM's browser didn't answer. Try again in a moment.", failed: true };
    }
  }
  // Nobody runs the game right now: each player says what goes on their own character
  const by = full.source ? { id: full.source.character, name: full.source.name ?? "someone" } : undefined;
  const playerOf = (t: Whose, mine: boolean) => everyone.find((m) => (m.id === me) === mine && !!t.character && hasCharacter(m, t.character));
  const on: string[] = [];
  const asked: { who: string; name: string }[] = [];
  const not: string[] = [];
  const undo: (() => Promise<unknown>)[] = [];
  for (const t of full.targets) {
    const name = t.name ?? "someone";
    if (isSheets(store, t)) {
      const r = await onSheet({ ...full, targets: [t] }, store!);
      if (r.undo) undo.push(r.undo);
      on.push(name);
    } else if (leavesNothing(full)) not.push(name);
    else if (playerOf(t, true)) {
      const note = { add: [{ ...ownFrom(full, by), since: full.since, id: newEffectId(), at: Date.now() }] };
      const answer = await ask(me, { op: "sheet", character: t.character!, note }).catch(() => undefined);
      (answer?.ok ? on : not).push(name);
    } else {
      const player = playerOf(t, false);
      const answer = player && (await ask(player.id, { op: "may", cast: { ...full, targets: [t] } }).catch(() => undefined));
      if (answer?.about) {
        const alone = full.fresh && full.targets.length === 1 && !!full.source?.character && needsConcentration(full);
        noteSent({ id: answer.about, to: player!.id, who: player!.name, title, character: t.character!, name, held: alone ? { character: full.source!.character!, name: heldBy(full.name) } : undefined });
        asked.push({ who: player!.name, name });
      } else not.push(name);
    }
  }
  const text = [
    on.length ? `${title} on ${listNames(on)}.` : "",
    ...asked.map((a) => `Asked ${a.who}: ${title} for ${a.name}.`),
    not.length ? (leavesNothing(full) ? `The GM isn't here to work it out for ${listNames(not)}.` : `The GM isn't here, so it isn't on ${listNames(not)}: ask again when they're back.`) : "",
  ];
  return { text: text.filter(Boolean).join(" "), waits: asked.length > 0 || undefined, failed: !on.length && !asked.length, undo: undo.length ? () => Promise.all(undo.map((u) => u())) : undefined };
}
