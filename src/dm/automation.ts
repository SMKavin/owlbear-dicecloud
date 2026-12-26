/**
 * What the DM's browser does by itself while a fight goes on, each with a
 * switch of its own in the settings: a troll regenerates and gets up again,
 * a zombie saves to stay on its feet, a monster that's hurt saves to go on
 * concentrating, a ghast's stench bites whoever starts their turn next to
 * it. Everything shows up on the turn order page, with a way back; where
 * only the DM can say whether it applies, they're asked first.
 */
import OBR, { type Item } from "@owlbear-rodeo/sdk";
import type { RollCard } from "../engine/rollCard";
import { cannot } from "../engine/situation";
import type { Whose } from "../obr/ask";
import { readLink, readVitals } from "../obr/ids";
import { readGrid, feetBetween } from "../obr/distance";
import { type Aura, aurasOf } from "./auras";
import { hpBack, noteDone, openCall, safeFrom } from "./callStore";
import { conditionsByToken } from "./conditionNames";
import { type CombatState, type Combatant, findCombatant, onToken } from "./combat";
import { type Hurt, loadCombat } from "./fightStore";
import { updateInstance } from "./instanceStore";
import { type MonsterInstance, heal, lastBlow, readInstance } from "./instances";
import { getMonster } from "./library";
import { type Monster, passivePerception } from "./monster";
import { type DmSettings, loadDmSettings } from "./tokens";
import { traitsOf } from "./traits";
import { callOfUses } from "./useCast";

const listed = (names: readonly string[], and = "and") => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} ${and} ${names[names.length - 1]}`);
const points = (n: number) => `${n} hit point${n === 1 ? "" : "s"}`;

// ---------------------------------------------------------------------------
// A monster was hurt
// ---------------------------------------------------------------------------

/** What damage sets off for monsters: a concentration save, and what keeps some of them on their feet. */
export async function monstersHurt(hurt: readonly Hurt[], items: readonly Item[]): Promise<void> {
  const settings = await loadDmSettings();
  if (!settings.monsterConcentration && !settings.monsterTraits) return;
  const byId = new Map(items.map((i) => [i.id, i]));
  for (const h of hurt) {
    const item = byId.get(h.token);
    const inst = item && readInstance(item);
    if (!inst) continue;
    if (inst.hp > 0) {
      if (settings.monsterConcentration && inst.concentration && h.lost) await keepsConcentrating(inst, h);
    } else if (settings.monsterTraits && h.dropped) await goesDown(inst, h);
  }
}

async function keepsConcentrating(inst: MonsterInstance, h: Hurt) {
  await openCall({
    title: inst.concentration!,
    asked: { kind: "save", ability: "constitution" },
    dc: Math.min(30, Math.max(10, Math.floor((lastBlow(inst)?.n ?? h.lost!) / 2))),
    then: "concentration",
    was: h.had,
    targets: [{ token: inst.id, name: inst.name }],
  });
}

async function goesDown(inst: MonsterInstance, h: Hurt) {
  const { relentless, fortitude, regeneration } = traitsOf(await getMonster(inst.monsterId).catch(() => undefined));
  if (!relentless && !fortitude && !regeneration) return;
  const who: Whose = { token: inst.id, name: inst.name };
  const blow = lastBlow(inst) ?? { n: h.lost ?? 0, types: [], crit: false };
  const by = (kinds: readonly string[] | undefined) => blow.types.filter((t) => kinds?.includes(t));
  if (relentless && !inst.spent?.[relentless.name] && (relentless.most === undefined || blow.n <= relentless.most) && !by(relentless.unless).length) {
    let up = false;
    await updateInstance(inst.id, (m) => {
      if (m.hp > 0) return;
      m.hp = 1;
      m.spent = { ...(m.spent ?? {}), [relentless.name]: 1 };
      up = true;
    });
    if (up) await noteDone({ title: relentless.name, source: who, lines: [`${inst.name} has 1 hit point instead of 0 (${relentless.name}).${relentless.then ? ` It ${relentless.then}.` : ""}`], hp: [{ token: inst.id, name: inst.name, hp: [0, 1] }] });
    return;
  }
  if (fortitude) {
    const stops = by(fortitude.unless);
    if (stops.length || blow.crit) return;
    await openCall({ title: fortitude.name, asked: { kind: "save", ability: "constitution" }, dc: fortitude.dc + blow.n, then: "fortitude", targets: [who] });
    return;
  }
  // A troll isn't dead yet, unless something keeps it from regenerating
  if (!regeneration || regeneration.alive || (inst.took ?? []).some((t) => regeneration.unless.includes(t))) return;
  let rises = false;
  await updateInstance(inst.id, (m) => {
    if (m.hp > 0) return;
    m.rises = true;
    rises = true;
  });
  if (rises) await noteDone({ title: regeneration.name, source: who, lines: [`${inst.name} is down, but regenerates and gets up on its turn${regeneration.unless.length ? ` unless it takes ${listed(regeneration.unless, "or")} damage` : ""}.`] });
}

/** Hit points came back: what was to be saved against may be off. */
export const monstersHealed = hpBack;

// ---------------------------------------------------------------------------
// A turn starts
// ---------------------------------------------------------------------------

async function regenerates(inst: MonsterInstance, monster: Monster | undefined, on: ReturnType<typeof onToken>): Promise<void> {
  const r = traitsOf(monster).regeneration;
  const took = inst.took ?? [];
  const was = inst.hp;
  const rises = inst.rises;
  if (took.length || rises) {
    await updateInstance(inst.id, (m) => {
      delete m.took;
      delete m.rises;
    });
  }
  if (!r || was >= inst.maxHp || (was <= 0 && (r.alive || !rises))) return;
  const source: Whose = { token: inst.id, name: inst.name };
  const stops = [...new Set(took.filter((t) => r.unless.includes(t)))];
  const barred = cannot(on, "heal");
  if (stops.length || barred.length) {
    await noteDone({ title: r.name, source, lines: [`${inst.name} doesn't regenerate this turn: ${stops.length ? `it took ${listed(stops)} damage` : listed(barred)}.${was <= 0 ? " It's dead." : ""}`] });
    return;
  }
  if (r.when) {
    await openCall({ title: r.name, source, maybe: `Only while ${/^(?:in|within|on|near|touching|at)\b/.test(r.when) ? "it's " : ""}${r.when}.`, harm: { dealt: [{ full: [{ amount: r.amount, heal: true }] }] }, targets: [source] });
    return;
  }
  let now = was;
  await updateInstance(inst.id, (m) => {
    heal(m, r.amount);
    now = m.hp;
  });
  if (now > was) await noteDone({ title: r.name, source, lines: [`${inst.name} regains ${points(now - was)}${was <= 0 ? " and gets up again" : ""}: ${now}/${inst.maxHp}.${r.not ? ` (Not ${r.not}.)` : ""}`], hp: [{ token: inst.id, name: inst.name, hp: [was, now] }] });
}

/** Monsters whose auras count now: up, able to act, and in the fight. */
async function aurasHere(state: CombatState, items: ReadonlyMap<string, Item>, conditions: ReadonlyMap<string, string[]>): Promise<{ c: Combatant; item: Item; inst: MonsterInstance; auras: Aura[] }[]> {
  const out: { c: Combatant; item: Item; inst: MonsterInstance; auras: Aura[] }[] = [];
  for (const c of state.combatants) {
    const item = c.kind === "monster" && !c.skip && c.tokenId ? items.get(c.tokenId) : undefined;
    const inst = item && readInstance(item);
    if (!inst || inst.hp <= 0) continue;
    const auras = aurasOf(await getMonster(inst.monsterId).catch(() => undefined));
    if (!auras.length || cannot(onToken(state, item, conditions.get(item.id) ?? [], true), "act").length) continue;
    out.push({ c, item, inst, auras });
  }
  return out;
}

async function aurasBite(state: CombatState, c: Combatant, items: ReadonlyMap<string, Item>, conditions: ReadonlyMap<string, string[]>): Promise<void> {
  const has = await aurasHere(state, items, conditions);
  if (!has.length) return;
  const grid = await readGrid();
  if (!grid) return;
  const heroes = state.combatants.flatMap((x) => {
    const item = x.kind === "character" && x.tokenId ? items.get(x.tokenId) : undefined;
    return item ? [{ c: x, item }] : [];
  });
  const bites = has.flatMap((m) =>
    m.auras.flatMap((aura) => {
      if (aura.turn === "own" ? m.c.id !== c.id : c.kind !== "character") return [];
      const near = (aura.turn === "own" ? heroes : heroes.filter((h) => h.c.id === c.id)).flatMap((h) => {
        const feet = feetBetween(h.item, m.item, grid);
        return feet !== undefined && feet <= aura.feet ? [{ ...h, feet }] : [];
      });
      return near.length ? [{ ...m, aura, near, feet: Math.min(...near.map((n) => n.feet)) }] : [];
    }),
  );
  bites.sort((a, b) => a.feet - b.feet);
  const seen = new Set<string>();
  for (const { inst, item, aura, near } of bites) {
    // Three ghasts next to somebody: one stench
    const kind = `${inst.monsterId}|${aura.name}`;
    if (aura.turn === "theirs" && seen.has(kind)) continue;
    const key = aura.safe ? (aura.safe.kin ? kind : `${inst.uid}|${aura.name}`) : undefined;
    const targets: Whose[] = [];
    for (const n of near) {
      const whose: Whose = { combatant: n.c.id, token: n.item.id, character: n.c.characterId, name: n.c.name };
      if (!key || !(await safeFrom(key, whose))) targets.push(whose);
    }
    if (!targets.length) continue;
    seen.add(kind);
    const source: Whose = { token: inst.id, name: inst.name };
    const part = callOfUses(aura.uses, aura.name, source) ?? (aura.harm && { title: aura.name, source, harm: { dice: aura.harm, plain: true } });
    const words = aura.desc.length > 600 ? `${aura.desc.slice(0, 600)}…` : aura.desc;
    if (!part) {
      await noteDone({ title: aura.name, source, lines: [`${listed(targets.map((t) => t.name ?? "someone"))} ${targets.length > 1 ? "are" : "is"} within ${aura.feet} feet of ${inst.name}: ${aura.name}.`], words });
      continue;
    }
    // Players don't know of it yet: asking them would tell them it's there
    const maybe = [item.visible ? undefined : `${inst.name} is still hidden: asking for the roll tells the players it's there.`, aura.maybe && `Only ${aura.maybe}.`].filter(Boolean).join(" ");
    await openCall({ ...part, targets, near: aura.feet, aura: key, words, maybe: maybe || undefined });
  }
}

// ---------------------------------------------------------------------------
// Somebody hides
// ---------------------------------------------------------------------------

/** How far off somebody still counts as having a chance to notice, outside a fight. */
const EARSHOT = 120;

/** Who notices a Stealth check, by passive Perception: characters for a monster, monsters for a character. */
export function noticedBy(total: number, watchers: readonly { name: string; passive: number }[]): { see: string[]; miss: string[] } {
  const say = (list: readonly { name: string; passive: number }[]) => list.map((w) => `${w.name} (${w.passive})`);
  const sorted = [...watchers].sort((a, b) => b.passive - a.passive);
  // (A tie: the one who hides wins it only if the total is as high as the passive score, as with any DC)
  return { see: say(sorted.filter((w) => w.passive > total)), miss: say(sorted.filter((w) => w.passive <= total)) };
}

/** A Stealth check landed in the log. (One that says what it's against was compared by whoever asked for it.) */
export async function stealthRolled(card: Pick<RollCard, "title" | "subtitle" | "character" | "entries">): Promise<void> {
  if (!/^stealth check$/i.test(card.title) || /^against\b/.test(card.subtitle ?? "") || !(await loadDmSettings()).stealth) return;
  const total = Number(card.entries.find((e) => (e.kind === "check" || e.kind === "roll") && typeof e.total === "number")?.total);
  const who = card.character.id;
  if (!Number.isFinite(total) || !who || !(await OBR.scene.isReady().catch(() => false))) return;
  const list = await OBR.scene.items.getItems((i) => i.layer === "CHARACTER" || i.layer === "MOUNT");
  const conditions = conditionsByToken(list);
  const state = await loadCombat();
  const monster = who.startsWith("monster:") ? who.slice("monster:".length) : undefined;
  const hider = list.find((i) => (monster ? i.id === monster : readLink(i.metadata)?.characterId === who));
  if (monster && !hider) return;
  const grid = await readGrid();
  const inFight = new Set(state?.started ? state.combatants.map((c) => c.tokenId) : []);
  const near = (i: Item) => (inFight.size ? inFight.has(i.id) : (feetBetween(hider, i, grid) ?? 0) <= EARSHOT);
  const watchers: { name: string; passive: number }[] = [];
  const told = new Set<string>();
  for (const i of list) {
    if (i.id === hider?.id || !near(i)) continue;
    const on = onToken(state, i, conditions.get(i.id) ?? [], true);
    // (Asleep, or out cold: it notices nothing)
    const out = on.some((x) => (typeof x === "string" ? x : x.name).toLowerCase() === "unconscious");
    const inst = readInstance(i);
    if (inst && !monster) {
      const m = inst.hp > 0 && !out ? await getMonster(inst.monsterId).catch(() => undefined) : undefined;
      if (m) watchers.push({ name: inst.name, passive: passivePerception(m) });
    } else if (!inst && monster) {
      const link = readLink(i.metadata);
      const passive = readVitals(i.metadata)?.passive?.[0];
      if (!link || passive === undefined || out || told.has(link.characterId)) continue;
      told.add(link.characterId);
      watchers.push({ name: link.name || i.name, passive });
    }
  }
  if (!watchers.length) return;
  const { see, miss } = noticedBy(total, watchers);
  const few = (names: string[]) => (names.length > 8 ? `${names.slice(0, 7).join(", ")} and ${names.length - 7} more` : listed(names));
  await noteDone({
    title: "Stealth",
    source: { token: hider?.id, name: card.character.name },
    lines: [`${card.character.name} hides with ${total}. ${see.length ? `Notices: ${few(see)}.` : "Nobody notices."}${miss.length ? ` ${see.length ? "Doesn't" : "Passive Perception"}: ${few(miss)}.` : ""}`],
  });
}

export interface TurnWatch {
  /** The fight changed: see whether somebody's turn has started. */
  look(): Promise<void>;
  /** Another scene. */
  forget(): void;
}

/** Follows whose turn it is, and does what its start sets off, once for each turn (not again after going back one). */
export function followTurns(): TurnWatch {
  let fight: string | undefined;
  let primed = false;
  const seen = new Set<string>();
  const begin = async (state: CombatState, settings: DmSettings) => {
    const c = findCombatant(state, state.turn);
    if (!c) return;
    const list = await OBR.scene.items.getItems();
    const items = new Map(list.map((i) => [i.id, i]));
    const conditions = conditionsByToken(list);
    const item = c.tokenId ? items.get(c.tokenId) : undefined;
    const inst = item && readInstance(item);
    if (inst && settings.monsterTraits) await regenerates(inst, await getMonster(inst.monsterId).catch(() => undefined), onToken(state, item!, conditions.get(item!.id) ?? [], true));
    if (settings.auras) await aurasBite(state, c, items, conditions);
  };
  /** Damage from before the fight doesn't keep a troll from regenerating on its first turn. */
  const forgetBlows = async (state: CombatState) => {
    const list = await OBR.scene.items.getItems(state.combatants.flatMap((c) => (c.kind === "monster" && c.tokenId ? [c.tokenId] : [])));
    for (const i of list) if (readInstance(i)?.took && !readInstance(i)?.rises) await updateInstance(i.id, (m) => void delete m.took);
  };
  return {
    async look() {
      const state = await loadCombat();
      const first = !primed;
      primed = true;
      if (!state?.started || !state.turn) {
        if (!state) fight = undefined;
        return;
      }
      const key = `${state.round}:${state.turn}`;
      if (fight !== state.id) {
        fight = state.id;
        seen.clear();
        // Opened in the middle of it: this turn started before
        if (first) return void seen.add(key);
        if (state.round === 1) await forgetBlows(state);
      }
      if (seen.has(key)) return;
      seen.add(key);
      const settings = await loadDmSettings();
      if (settings.monsterTraits || settings.auras) await begin(state, settings);
    },
    forget() {
      fight = undefined;
      primed = false;
      seen.clear();
    },
  };
}
