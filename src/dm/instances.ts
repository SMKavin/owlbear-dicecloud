/**
 * A monster on the map. Everything about it lives on its own token, so any
 * GM browser can run it and a copied token is simply another monster:
 *  - hit points and armor class in Stat Bubbles' format, with its "hide"
 *    flag, so Stat Bubbles draws them for the GM and not for players;
 *  - the rest (which stat block, name, uses spent, concentration, notes)
 *    under this extension's key.
 * Players' browsers receive token metadata too; the extension never shows
 * them a monster's numbers, which is enough to keep them from spoilers.
 */
import type { Item } from "@owlbear-rodeo/sdk";
import { Monster, abilityMod, adjustDamage, averageOf } from "./monster";
import { randomDie } from "../engine/dice";
import type { Situation } from "../engine/situation";
import type { OwnEffect } from "../sheet/ownEffects";
import { CONDITIONS_KEY, pluginId } from "../obr/ids";
import { readBubbleStats, writeBubbleStats } from "../obr/bubbles";
import { traitsOf } from "./traits";

export const MONSTER_KEY = pluginId("monster");

/** A blow, as it landed: how much, of what kind, and whether it was a critical hit. */
export interface Blow {
  n: number;
  t?: string;
  c?: boolean;
}

export interface HpChange {
  at: number;
  label: string;
  before: { hp: number; tempHp: number };
  /** It was damage. */
  d?: Blow;
}

export interface MonsterInstance {
  /** The token's id. */
  id: string;
  /** This copy's own id: a token copied in Owlbear carries the original's. */
  uid: string;
  monsterId: string;
  /** The monster's own name, kept in case the monster is deleted later. */
  monsterName: string;
  type?: string;
  size?: string;
  /** "Goblin Warrior 2", or whatever the DM renames it to. */
  name: string;
  number?: number;
  hp: number;
  maxHp: number;
  tempHp: number;
  ac: number;
  /** Conditions kept on the token by this extension (markers are read separately). */
  conditions: string[];
  exhaustion?: number;
  concentration?: string;
  /** Effects on it outside the turn order: they stay with it. */
  fx?: OwnEffect[];
  /** Uses spent, by action name: per-day uses, or 1 for a spent recharge ability. */
  spent?: Record<string, number>;
  legendaryUsed?: number;
  legendaryResistanceUsed?: number;
  /** Kinds of damage it took since its last turn: fire stops a troll's regeneration. */
  took?: string[];
  /** At 0 hit points, but it gets up again on its turn: it isn't out of the fight yet. */
  rises?: boolean;
  notes?: string;
  /** The token it's on (same as id). */
  tokenId?: string;
  /** Recent HP changes, newest last, for Undo. */
  history?: HpChange[];
  /** Shown to players? */
  visible?: boolean;
  createdAt: number;
  updatedAt: number;
}

/** What's stored under MONSTER_KEY on the token. Short keys keep tokens small. */
interface MonsterRecord {
  v: 2;
  u: string;
  /** The token it was made on: a copy has another id. */
  t: string;
  m: string;
  mn: string;
  ty?: string;
  sz?: string;
  n: string;
  no?: number;
  ex?: number;
  conc?: string;
  fx?: OwnEffect[];
  sp?: Record<string, number>;
  lg?: number;
  lr?: number;
  tk?: string[];
  ri?: 1;
  notes?: string;
  h?: HpChange[];
  /** Backup of the HP and AC, used if the Stat Bubbles fields are removed. */
  hp?: number;
  max?: number;
  tmp?: number;
  ac?: number;
  c: number;
  at?: number;
}

const HISTORY_KEEP = 6;

function record(metadata: Record<string, unknown> | undefined): MonsterRecord | undefined {
  const r = metadata?.[MONSTER_KEY] as MonsterRecord | undefined;
  return r && typeof r === "object" && r.v === 2 && typeof r.m === "string" && typeof r.u === "string" ? r : undefined;
}

/** A token made a monster by an older version: only an id into that browser's storage. */
export function readLegacyLink(metadata: Record<string, unknown> | undefined): { i: string } | undefined {
  const r = metadata?.[MONSTER_KEY] as { i?: unknown; v?: unknown } | undefined;
  return r && typeof r === "object" && r.v === undefined && typeof r.i === "string" ? { i: r.i } : undefined;
}

export function isMonsterToken(item: Pick<Item, "metadata">): boolean {
  return item.metadata?.[MONSTER_KEY] !== undefined;
}

function stringList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

/** The conditions this extension keeps on a token (not Condition Markers' markers). */
export function storedConditions(metadata: Record<string, unknown> | undefined): string[] {
  return stringList(metadata?.[CONDITIONS_KEY]);
}

/** On a token: the Condition Markers pictures shown for effects its creature keeps itself (see showOwnEffects). */
export const SHOWN_KEY = pluginId("shown");

/** Those pictures, by the names conditions go by. */
export function shownForEffects(metadata: Record<string, unknown> | undefined): string[] {
  return stringList(metadata?.[SHOWN_KEY]);
}

/** The monster on a token, or undefined if it isn't one (this version's kind). */
export function readInstance(item: Pick<Item, "id" | "metadata" | "visible">): MonsterInstance | undefined {
  const r = record(item.metadata);
  if (!r) return undefined;
  const b = readBubbleStats(item.metadata);
  const maxHp = Math.max(1, Math.round(b.maxHp ?? r.max ?? 1));
  return {
    id: item.id,
    uid: r.u,
    monsterId: r.m,
    monsterName: r.mn,
    type: r.ty,
    size: r.sz,
    name: r.n,
    number: r.no,
    hp: Math.max(0, Math.round(b.hp ?? r.hp ?? maxHp)),
    maxHp,
    tempHp: Math.max(0, Math.round(b.tempHp ?? r.tmp ?? 0)),
    ac: Math.round(b.ac ?? r.ac ?? 10),
    conditions: storedConditions(item.metadata),
    exhaustion: r.ex,
    concentration: r.conc,
    fx: Array.isArray(r.fx) && r.fx.length ? r.fx : undefined,
    spent: r.sp,
    legendaryUsed: r.lg,
    legendaryResistanceUsed: r.lr,
    took: Array.isArray(r.tk) && r.tk.length ? r.tk : undefined,
    rises: r.ri ? true : undefined,
    notes: r.notes,
    tokenId: item.id,
    history: r.h,
    visible: item.visible,
    createdAt: r.c,
    updatedAt: r.at ?? r.c,
  };
}

/** A fresh id for a copy of a monster. */
export function newUid(): string {
  return randomId("m");
}

/** Which token a monster record was made on (to spot copies). */
export function recordTokenId(metadata: Record<string, unknown> | undefined): string | undefined {
  return record(metadata)?.t;
}

function toRecord(inst: MonsterInstance): MonsterRecord {
  const r: MonsterRecord = {
    v: 2,
    u: inst.uid,
    t: inst.id,
    m: inst.monsterId,
    mn: inst.monsterName,
    n: inst.name,
    hp: inst.hp,
    max: inst.maxHp,
    tmp: inst.tempHp,
    ac: inst.ac,
    c: inst.createdAt,
    at: Date.now(),
  };
  if (inst.type) r.ty = inst.type;
  if (inst.size) r.sz = inst.size;
  if (inst.number !== undefined) r.no = inst.number;
  if (inst.exhaustion) r.ex = inst.exhaustion;
  if (inst.concentration) r.conc = inst.concentration;
  if (inst.fx?.length) r.fx = inst.fx;
  if (inst.spent && Object.keys(inst.spent).length) r.sp = inst.spent;
  if (inst.legendaryUsed) r.lg = inst.legendaryUsed;
  if (inst.legendaryResistanceUsed) r.lr = inst.legendaryResistanceUsed;
  if (inst.took?.length) r.tk = inst.took;
  if (inst.rises && inst.hp <= 0) r.ri = 1;
  if (inst.notes) r.notes = inst.notes.slice(0, 2000);
  if (inst.history?.length) r.h = inst.history.slice(-HISTORY_KEEP);
  return r;
}

/** Write a monster onto its token's metadata (an Owlbear draft). Conditions are left alone. */
export function writeInstance(metadata: Record<string, unknown>, inst: MonsterInstance) {
  metadata[MONSTER_KEY] = toRecord(inst);
  writeBubbleStats(metadata, { hp: inst.hp, maxHp: inst.maxHp, tempHp: inst.tempHp, ac: inst.ac, hide: true });
}

/** Roll hit dice like "7d10+21". */
export function rollHitDice(hitDice: string): number | undefined {
  const m = hitDice.match(/^\s*(\d+)\s*d\s*(\d+)\s*(?:([+\-−])\s*(\d+))?\s*$/i);
  if (!m) return undefined;
  let total = 0;
  for (let i = 0; i < Number(m[1]); i++) total += randomDie(Number(m[2]));
  if (m[4]) total += (m[3] === "+" ? 1 : -1) * Number(m[4]);
  return Math.max(1, total);
}

export type HpMode = "average" | "roll";

function randomId(prefix: string): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  const raw = c?.randomUUID ? c.randomUUID().replace(/-/g, "").slice(0, 16) : Math.random().toString(36).slice(2, 18);
  return prefix + raw;
}

/** A new monster for a token (the token's id is filled in when it's known). */
export function newInstance(monster: Monster, opts: { number?: number; hpMode?: HpMode; tokenId?: string } = {}): MonsterInstance {
  const rolled = opts.hpMode === "roll" && monster.hitDice ? rollHitDice(monster.hitDice) : undefined;
  const maxHp = rolled ?? monster.hp ?? averageOf(monster.hitDice) ?? 1;
  const now = Date.now();
  const id = opts.tokenId ?? randomId("t");
  return {
    id,
    uid: randomId("m"),
    monsterId: monster.id,
    monsterName: monster.name,
    type: monster.type,
    size: monster.size,
    name: opts.number ? `${monster.name} ${opts.number}` : monster.name,
    number: opts.number,
    hp: maxHp,
    maxHp,
    tempHp: 0,
    ac: monster.ac,
    conditions: [],
    tokenId: id,
    createdAt: now,
    updatedAt: now,
  };
}

/** The next free number for another copy of this monster (2 if one exists unnumbered). */
export function nextNumber(monsterId: string, existing: Pick<MonsterInstance, "monsterId" | "number">[]): number {
  let max = 0;
  for (const inst of existing) if (inst.monsterId === monsterId) max = Math.max(max, inst.number ?? 1);
  return max + 1;
}

function remember(inst: MonsterInstance, label: string, d?: Blow) {
  const history = [...(inst.history ?? []), { at: Date.now(), label, before: { hp: inst.hp, tempHp: inst.tempHp }, ...(d ? { d } : {}) }];
  inst.history = history.slice(-HISTORY_KEEP);
}

export interface DamageResult {
  /** Damage after resistances, before temporary HP. */
  dealt: number;
  reason?: "immune" | "resistant" | "vulnerable";
  /** "resistant: Rage" */
  because?: string;
  /** How much temporary HP took. */
  absorbed: number;
  /** Constitution save DC to keep concentrating, when it was. */
  concentrationDc?: number;
  dropped: boolean;
}

/** `on`: what's on it, which can make it resist (Stoneskin). `crit`: from a critical hit. */
export function damage(inst: MonsterInstance, monster: Monster | undefined, amount: number, type?: string, magical = false, on: Situation = [], crit = false): DamageResult {
  const adjusted = adjustDamage(monster, amount, type, magical, on);
  remember(inst, `${adjusted.amount} ${type ?? ""} damage`.replace(/\s+/g, " ").trim(), { n: adjusted.amount, ...(type ? { t: type } : {}), ...(crit ? { c: true } : {}) });
  if (type && adjusted.amount > 0 && !inst.took?.includes(type)) inst.took = [...(inst.took ?? []), type];
  // Fire on a troll that's down: it stays down
  if (inst.rises && type && adjusted.amount > 0 && traitsOf(monster).regeneration?.unless.includes(type)) delete inst.rises;
  const absorbed = Math.min(inst.tempHp, adjusted.amount);
  inst.tempHp -= absorbed;
  const before = inst.hp;
  inst.hp = Math.max(0, inst.hp - (adjusted.amount - absorbed));
  const result: DamageResult = { dealt: adjusted.amount, reason: adjusted.reason, because: adjusted.because, absorbed, dropped: before > 0 && inst.hp === 0 };
  if (inst.concentration && adjusted.amount > 0) result.concentrationDc = Math.min(30, Math.max(10, Math.floor(adjusted.amount / 2)));
  return result;
}

export function heal(inst: MonsterInstance, amount: number) {
  remember(inst, `healed ${amount}`);
  inst.hp = Math.min(inst.maxHp, inst.hp + Math.max(0, amount));
}

export function setTempHp(inst: MonsterInstance, amount: number) {
  remember(inst, `${amount} temporary HP`);
  inst.tempHp = Math.max(inst.tempHp, Math.max(0, amount));
}

export function setHp(inst: MonsterInstance, hp: number, maxHp?: number) {
  remember(inst, "HP set");
  if (maxHp !== undefined && maxHp > 0) inst.maxHp = Math.round(maxHp);
  inst.hp = Math.max(0, Math.min(inst.maxHp, Math.round(hp)));
}

/** Put HP back to before the last change. */
export function undoHp(inst: MonsterInstance): boolean {
  const last = inst.history?.pop();
  if (!last) return false;
  inst.hp = last.before.hp;
  inst.tempHp = last.before.tempHp;
  if (last.d?.t) neverTook(inst, [last.d.t]);
  return true;
}

/** That damage was taken back: as if it never was, unless another blow was of the same kind. */
export function neverTook(inst: MonsterInstance, kinds: readonly string[]) {
  const rest = inst.took?.filter((k) => !kinds.includes(k));
  inst.took = rest?.length ? rest : undefined;
}

/** The blow it took last, all of its kinds of damage together (a flaming sword's fire comes with its steel). */
export function lastBlow(inst: Pick<MonsterInstance, "history">, now = Date.now()): { n: number; types: string[]; crit: boolean } | undefined {
  const all = inst.history ?? [];
  const last = all[all.length - 1];
  if (!last?.d || now - last.at > 6000) return undefined;
  const parts = all.filter((h) => h.d && last.at - h.at < 400).map((h) => h.d!);
  return { n: parts.reduce((s, d) => s + d.n, 0), types: parts.flatMap((d) => (d.t && d.n > 0 ? [d.t] : [])), crit: parts.some((d) => !!d.c) };
}

export type HealthTier = "unhurt" | "hurt" | "bloodied" | "down";

/** What players are told about a monster's health: no numbers. */
export function healthTier(inst: Pick<MonsterInstance, "hp" | "maxHp">): HealthTier {
  if (inst.hp <= 0) return "down";
  if (inst.hp <= inst.maxHp / 2) return "bloodied";
  if (inst.hp < inst.maxHp) return "hurt";
  return "unhurt";
}

export const HEALTH_LABEL: Record<HealthTier, string> = { unhurt: "Unhurt", hurt: "Hurt", bloodied: "Bloodied", down: "Down" };

/** What its own record says is on it, besides effects: how exhausted it is. */
export function exhaustionOf(inst: Pick<MonsterInstance, "exhaustion"> | undefined): string[] {
  return inst?.exhaustion ? [`Exhaustion ${Math.min(6, inst.exhaustion)}`] : [];
}

/** A monster's initiative bonus, and its Dexterity modifier for breaking ties. */
export function initiativeOf(monster: Monster | undefined): { bonus: number; dex: number } {
  const dex = abilityMod(monster?.abilities.dex ?? 10);
  return { bonus: typeof monster?.initiative === "number" ? monster.initiative : dex, dex };
}
