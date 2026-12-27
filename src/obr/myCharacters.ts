/**
 * What the turn order means for this player's own characters. Their hit
 * points and their sheets' own effects are theirs to keep, so their player's
 * browser does this, in its background page:
 *  - hit points that come with the fight's effects, once, and back when they
 *    end (Aid, False Life);
 *  - what happens by itself on their turns, and their own effects running out;
 *  - what the GM's browser asks of a sheet (inbox.ts);
 *  - effects that end because whoever cast them stopped concentrating.
 */
import OBR, { type Item } from "@owlbear-rodeo/sdk";
import { situationKey } from "../engine/situation";
import { type CombatState, findCombatant } from "../dm/combat";
import { type TurnStep, turnsBetween } from "../dm/turns";
import { fxOf, findDef, paramsOf, titleOf } from "../rules";
import { situationOf } from "../sheet/onCharacter";
import { byItself } from "../sheet/ownEffects";
import type { CharacterStore, FightGift, Gift } from "../sheet/store";
import { ignoredFor } from "../sheet/store";
import { list } from "../rules/build";
import { loadSettings } from "../storage";
import { type SceneSnapshot, getSceneSnapshot, subscribeScene } from "../ui/sceneStore";
import { alone } from "./alone";
import { SETTLE_MS, letGo } from "./casters";
import { type PlayerInfo, notify } from "./env";
import { INBOX_KEY, readLink } from "./ids";
import { clearNotes, readInbox } from "./inbox";
import { getEveryone, onPartyChange } from "./party";

export interface MyCharactersHost {
  me(): PlayerInfo | undefined;
  storeFor(characterId: string): Promise<CharacterStore | undefined>;
  /** Its hit points and effects changed: put them on its tokens. (It has the character to itself: see alone.ts.) */
  publish(characterId: string, store: CharacterStore): Promise<void>;
}

/** The fight's effects on a character, as far as its hit points go. Not those its numbers have already, or that it doesn't count. */
export function giftsFor(fight: CombatState | undefined, combatant: string | undefined, skip: readonly string[]): FightGift[] {
  if (!fight || !combatant) return [];
  const without = new Set(skip);
  return fight.effects
    .filter((e) => !e.secret && !e.place && e.targets.includes(combatant) && !without.has(situationKey(e)))
    .map((e) => {
      const found = findDef(e.name);
      const fx = e.own ?? (found ? fxOf(found.def, paramsOf(found.def, { ...e, pick: e.pick ?? found.pick })) : {});
      return { id: e.id, title: titleOf(e.name, e.pick), fx, temp: e.temp, done: e.gave?.[combatant] !== undefined };
    });
}

const giftText = (g: Gift) => [g.temp?.kept ? `${g.temp.total} temporary hit points` : "", g.heals ? `${g.heals} hit point${g.heals === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ");

export function followMyCharacters(host: MyCharactersHost): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let casterTimer: ReturnType<typeof setTimeout> | undefined;
  /** Someone here has an effect that hangs on another's concentration. */
  let watchesCasters = false;
  /** Whose turns are counted so far. */
  let counted: CombatState | undefined;
  /** Characters that had something from the scene when it was last looked at. */
  const touched = new Set<string>();

  const mine = (items: readonly Item[]) => {
    const me = host.me();
    const out = new Map<string, Item[]>();
    for (const i of items) {
      const link = readLink(i.metadata);
      if (link && me && link.ownerId === me.id) out.set(link.characterId, [...(out.get(link.characterId) ?? []), i]);
    }
    return out;
  };

  /** What the GM's browser left for them. Returns how to take it off the tokens. */
  const takeInbox = async (characterId: string, tokens: readonly Item[]): Promise<(() => Promise<void>) | undefined> => {
    const waiting = tokens.filter((t) => t.metadata[INBOX_KEY] !== undefined);
    if (!waiting.length) return undefined;
    const store = await host.storeFor(characterId);
    if (!store?.sheet) return undefined;
    const notes = waiting.flatMap((t) => readInbox(t.metadata)).sort((a, b) => a.t - b.t);
    const said = store.takeNotes(notes);
    for (const s of said) void notify(s, "INFO");
    const done = new Set(notes.map((n) => n.id));
    const clear = () =>
      OBR.scene.items
        .updateItems(
          waiting.map((t) => t.id),
          (drafts) => {
            for (const d of drafts) clearNotes(d.metadata, done);
          },
        )
        // (Not allowed to change it: the sheet remembers what it has done)
        .catch(() => undefined);
    if (!notes.some((n) => n.had)) return clear;
    // Until that's off, the numbers on the token are somebody else's (vitals.ts)
    await clear();
    return async () => undefined;
  };

  const look = async () => {
    const scene = getSceneSnapshot();
    if (stopped || !scene.loaded) return;
    const all = mine(scene.items);
    const steps = turnsBetween(counted, scene.fight);
    counted = scene.fight;
    const everyone = [...new Set([...all.keys(), ...touched])];
    let casters = false;
    for (const characterId of everyone) {
      const again = await alone(characterId, () => lookAt(characterId, all.get(characterId) ?? [], scene, steps)).catch((err) => {
        console.warn("Couldn't bring a character up to date with the fight", err);
        return false;
      });
      casters ||= again;
    }
    watchesCasters = casters;
  };

  /** Returns whether it has an effect that hangs on somebody else's concentration. */
  const lookAt = async (characterId: string, tokens: readonly Item[], scene: SceneSnapshot, steps: readonly TurnStep[]): Promise<boolean> => {
    const clearInbox = await takeInbox(characterId, tokens);
    let changed = !!clearInbox;
    const store = await host.storeFor(characterId);
    if (!store?.sheet || stopped) return false;
    const settings = loadSettings();
    const on = situationOf(store, scene, "PLAYER", settings.fightEffects);
    if (tokens.length) touched.add(characterId);
    else touched.delete(characterId);
    const before = JSON.stringify(store.vitals());
    const skip = [...on.onSheet, ...ignoredFor(characterId), ...(settings.fightEffects ? [] : (scene.fight?.effects.map(situationKey) ?? []))];
    const taken = store.state.taken?.fight;
    const over = !scene.fight && !!taken && scene.ended === taken;
    for (const g of store.follow(on.outside, giftsFor(scene.fight, on.combatant, skip), scene.fight?.id ?? (over ? taken : undefined), over)) void notify(`${store.sheet!.name}: ${giftText(g)} (${g.effect}).`, "INFO");
    // Its turns: what it gets by itself, and what runs out
    for (const s of steps) {
      if (s.who !== on.combatant) continue;
      const fight = s.quiet ? [] : (scene.fight?.effects ?? []).filter((e) => !e.secret && !e.place && e.targets.includes(s.who) && !skip.includes(situationKey(e)));
      const gives = fight.flatMap((e) => {
        const found = findDef(e.name);
        const fx = e.own ?? (found ? fxOf(found.def, paramsOf(found.def, { ...e, pick: e.pick ?? found.pick })) : {});
        return list(fx.turn).filter((t) => t.at === s.when && byItself(t)).map((turn) => ({ id: e.id, title: titleOf(e.name, e.pick), turn }));
      });
      const { ended, gifts } = store.takeTurn(s.when, s.turn, gives);
      const said = [...gifts.map((g) => `${giftText(g)} (${g.effect})`), ...ended.map((e) => `${titleOf(e.name, e.pick)} ended`)];
      if (said.length) void notify(`${store.sheet!.name}: ${said.join(". ")}.`, "INFO");
    }
    // Spells others put on it, whose concentration is over
    let casters = false;
    if (store.effects.some((e) => e.conc && e.by?.id)) {
      const { over: gone, again } = letGo(store.effects, scene.items, await getEveryone());
      if (gone.length) {
        store.endEffects(gone.map((e) => e.id));
        void notify(`${store.sheet!.name}: ${gone.map((e) => `${titleOf(e.name, e.pick)} ended, ${e.by!.name} stopped concentrating`).join("; ")}.`, "INFO");
      }
      casters = true;
      if (again) {
        if (casterTimer) clearTimeout(casterTimer);
        casterTimer = setTimeout(() => schedule(0), SETTLE_MS);
      }
    }
    changed ||= before !== JSON.stringify(store.vitals());
    if (changed) await host.publish(characterId, store);
    // Only now: what's in a note counts as on it (ownOn), so nobody sees it gone in between
    await clearInbox?.();
    return casters;
  };

  let running: Promise<void> | undefined;
  let waiting = false;
  /** One look at a time; what changes meanwhile is looked at right after. */
  const run = () => {
    if (running) {
      waiting = true;
      return;
    }
    running = look()
      .catch((err) => console.warn("Couldn't follow the fight", err))
      .finally(() => {
        running = undefined;
        if (waiting && !stopped) {
          waiting = false;
          run();
        }
      });
  };
  const schedule = (ms = 60) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(run, ms);
  };
  let hadFight = false;
  const stopScene = subscribeScene(() => {
    const fight = !!getSceneSnapshot().fight;
    // As a fight ends, what lasts longer is handed over: that note may still be on its way
    schedule(hadFight && !fight ? 500 : 60);
    hadFight = fight;
  });
  const stopParty = onPartyChange(() => {
    if (watchesCasters) schedule(200);
  });
  schedule();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    if (casterTimer) clearTimeout(casterTimer);
    stopScene();
    stopParty();
  };
}

/** Whose turn it is, when it has just become theirs, for telling them. */
export function turnOf(before: CombatState | undefined, now: CombatState | undefined) {
  const step = turnsBetween(before, now).find((s) => s.when === "start" && !s.quiet);
  return step && now ? findCombatant(now, step.who) : undefined;
}
