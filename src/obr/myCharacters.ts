/**
 * What the turn order means for this player's own characters. Their hit
 * points and their sheets' own effects are theirs to keep, so their player's
 * browser does this, in its background page:
 *  - hit points that come with the fight's effects, once, and back when they
 *    end (Aid, False Life);
 *  - what happens by itself on their turns, and their own effects running out;
 *  - what the GM's browser asks of a sheet (inbox.ts);
 *  - effects that end because whoever cast them stopped concentrating;
 *  - DiceCloud's copies of effects that are in the fight: they end with them,
 *    and the other way round (sheet/copies.ts);
 *  - what's over once the fight is.
 */
import OBR, { type Item } from "@owlbear-rodeo/sdk";
import { inWords } from "../engine/format";
import { situationKey } from "../engine/situation";
import { type CombatState, findCombatant } from "../dm/combat";
import { type TurnStep, turnsBetween } from "../dm/turns";
import { fxOf, findDef, paramsOf, titleOf } from "../rules";
import { type OnCharacter, situationOf } from "../sheet/onCharacter";
import { byItself } from "../sheet/ownEffects";
import type { CharacterStore, FightGift, Gift } from "../sheet/store";
import { ignoredFor } from "../sheet/store";
import { type Copy, type InFight, isFor } from "../sheet/copies";
import { list } from "../rules/build";
import { loadSettings, readJSON, writeJSON } from "../storage";
import { type Holder, endShown } from "../ui/effects/change";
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

/** What the fight has on a character, and from it on others, whether or not DiceCloud's numbers have it already. */
export function inFight(fight: CombatState | undefined, characterId: string, tokens: readonly string[]): InFight | undefined {
  if (!fight) return undefined;
  const mine = fight.combatants.filter((c) => (c.tokenId ? tokens.includes(c.tokenId) : c.characterId === characterId));
  const me = new Set(mine.map((c) => c.id));
  const seen = fight.effects.filter((e) => !e.secret);
  const onMe = (e: { targets: readonly string[] }) => e.targets.some((t) => me.has(t));
  return {
    id: fight.id,
    token: mine[0]?.tokenId,
    on: seen.filter((e) => onMe(e) && (!e.source || me.has(e.source))),
    from: seen.filter((e) => !!e.source && me.has(e.source) && !onMe(e)),
  };
}

/** The fight a character was last in, and its token there: its player may be away as it ends. `over`: that's been seen to. */
interface LastFight {
  id: string;
  token?: string;
  over?: boolean;
}

/** What ended because the fight (`id`) is over, for this character at least, and what's back because it goes on after all. */
function followFight(store: CharacterStore, fight: LastFight | undefined, ended: string | undefined, here: readonly string[]): { id?: string; names: string[] } {
  const key = `fight.${store.id}`;
  const last = readJSON<LastFight | null>(key, null);
  // (On another scene nobody can tell)
  const over = !!last && !last.over && last.id !== fight?.id && (ended === last.id || (!!last.token && here.includes(last.token)));
  const names = over ? store.fightOver(last.id) : [];
  if (fight) store.fightGoesOn(fight.id);
  const next = fight ?? (over ? { ...last, over } : last);
  if (next && JSON.stringify(next) !== JSON.stringify(last)) writeJSON(key, next);
  return { id: last?.id, names };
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
  /** Stores whose copies are watched. */
  const watched = new Map<CharacterStore, () => void>();

  const mine = (items: readonly Item[]) => {
    const me = host.me();
    const out = new Map<string, Item[]>();
    for (const i of items) {
      const link = readLink(i.metadata);
      if (link && me && link.ownerId === me.id) out.set(link.characterId, [...(out.get(link.characterId) ?? []), i]);
    }
    return out;
  };

  /** What the GM's browser left for them. */
  const takeInbox = async (characterId: string, tokens: readonly Item[]): Promise<boolean> => {
    const waiting = tokens.filter((t) => t.metadata[INBOX_KEY] !== undefined);
    if (!waiting.length) return false;
    const store = await host.storeFor(characterId);
    if (!store?.sheet) return false;
    const notes = waiting.flatMap((t) => readInbox(t.metadata)).sort((a, b) => a.t - b.t);
    const said = store.takeNotes(notes);
    for (const s of said) void notify(s, "INFO");
    const done = new Set(notes.map((n) => n.id));
    await OBR.scene.items
      .updateItems(
        waiting.map((t) => t.id),
        (drafts) => {
          for (const d of drafts) clearNotes(d.metadata, done);
        },
      )
      // (Not allowed to change it: the sheet remembers what it has done)
      .catch(() => undefined);
    return true;
  };

  const look = async () => {
    const scene = getSceneSnapshot();
    if (stopped || !scene.loaded) return;
    const all = mine(scene.items);
    const steps = turnsBetween(counted, scene.fight);
    counted = scene.fight;
    const everyone = [...new Set([...all.keys(), ...touched])];
    let casters = false;
    const toEnd: (() => Promise<unknown>)[] = [];
    for (const characterId of everyone) {
      const again = await alone(characterId, () => lookAt(characterId, all.get(characterId) ?? [], scene, steps, toEnd)).catch((err) => {
        console.warn("Couldn't bring a character up to date with the fight", err);
        return false;
      });
      casters ||= again;
    }
    watchesCasters = casters;
    // (The GM's browser may take a while, or not be there: then it's asked again later)
    for (const end of toEnd) void end().catch((err) => console.warn("Couldn't end an effect that DiceCloud has ended", err));
  };

  /** An effect was taken off in DiceCloud, or by a button of its own: the fight's has to end as well. */
  const watch = (store: CharacterStore) => {
    if (watched.has(store)) return;
    watched.set(
      store,
      store.subscribe(() => {
        if (store.copies.some((c) => c.gone && !c.asked)) schedule();
      }),
    );
  };

  /** Ends the fight's effect a copy was of. */
  const endInFight = (copy: Copy, store: CharacterStore, on: OnCharacter) => async () => {
    const chip = on.effects.find((e) => !e.sheet && (!e.from || e.mine || e.source) && isFor(copy, e.on));
    const me = host.me();
    if (!chip || !me) return;
    const holder: Holder = { combatant: on.combatant, token: on.tokens[0], character: store.id, name: store.sheet?.name };
    await endShown(chip, holder, { role: me.role, store }, !!chip.mine || !!chip.source);
  };

  /** Returns whether it has an effect that hangs on somebody else's concentration. */
  const lookAt = async (characterId: string, tokens: readonly Item[], scene: SceneSnapshot, steps: readonly TurnStep[], toEnd: (() => Promise<unknown>)[]): Promise<boolean> => {
    let changed = await takeInbox(characterId, tokens);
    const store = await host.storeFor(characterId);
    if (!store?.sheet || stopped) return false;
    watch(store);
    const settings = loadSettings();
    const on = situationOf(store, scene, "PLAYER", settings.fightEffects);
    if (tokens.length) touched.add(characterId);
    else touched.delete(characterId);
    const before = JSON.stringify(store.vitals());
    const skip = [...on.onSheet, ...ignoredFor(characterId), ...(settings.fightEffects ? [] : (scene.fight?.effects.map(situationKey) ?? []))];
    const taken = store.state.taken?.fight;
    const over = !scene.fight && !!taken && scene.ended === taken;
    const here = tokens.map((t) => t.id);
    const has = { fight: inFight(scene.fight, characterId, here), over: scene.ended, here };
    const fighting = scene.fight?.started && on.combatant ? { id: scene.fight.id, token: has.fight?.token } : undefined;
    const spent = followFight(store, fighting, scene.ended, here);
    if (spent.names.length) void notify(spent.id === scene.fight?.id ? `${store.sheet!.name} left the turn order: ${inWords(spent.names)} ended.` : `${store.sheet!.name}: ${inWords(spent.names)} ended with the fight.`, "INFO");
    for (const g of store.follow(on.outside, giftsFor(scene.fight, on.combatant, skip), scene.fight?.id ?? (over ? taken : undefined), over, has)) void notify(`${store.sheet!.name}: ${giftText(g)} (${g.effect}).`, "INFO");
    for (const copy of store.copiesToEnd(scene.fight?.id)) toEnd.push(endInFight(copy, store, on));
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
    for (const stop of watched.values()) stop();
  };
}

/** Whose turn it is, when it has just become theirs, for telling them. */
export function turnOf(before: CombatState | undefined, now: CombatState | undefined) {
  const step = turnsBetween(before, now).find((s) => s.when === "start" && !s.quiet);
  return step && now ? findCombatant(now, step.who) : undefined;
}
