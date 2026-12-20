/**
 * A monster on the map: its own hit points, conditions and uses, separate
 * from every other copy of the same monster. Kept in the DM's browser only.
 */
import { Monster, abilityMod, adjustDamage, averageOf } from "./monster";
import { dmDel, dmEntries, dmGet, dmSet, newId, notifyDm } from "./store";
import { randomDie } from "../engine/dice";

export interface HpChange {
  at: number;
  label: string;
  before: { hp: number; tempHp: number };
}

export interface MonsterInstance {
  id: string;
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
  conditions: string[];
  exhaustion?: number;
  concentration?: string;
  /** Uses spent, by action name: per-day uses, or 1 for a spent recharge ability. */
  spent?: Record<string, number>;
  legendaryUsed?: number;
  legendaryResistanceUsed?: number;
  notes?: string;
  /** The token it's on, when it's on the map. */
  tokenId?: string;
  /** Recent HP changes, newest last, for Undo. */
  history?: HpChange[];
  createdAt: number;
  updatedAt: number;
}

const key = (id: string) => `inst:${id}`;

export async function getInstance(id: string): Promise<MonsterInstance | undefined> {
  return dmGet<MonsterInstance>(key(id));
}

export async function getInstances(ids: string[]): Promise<Map<string, MonsterInstance>> {
  const out = new Map<string, MonsterInstance>();
  await Promise.all(
    ids.map(async (id) => {
      const inst = await getInstance(id);
      if (inst) out.set(id, inst);
    }),
  );
  return out;
}

export async function allInstances(): Promise<MonsterInstance[]> {
  return (await dmEntries<MonsterInstance>("inst:")).map(([, v]) => v);
}

export async function saveInstance(inst: MonsterInstance): Promise<MonsterInstance> {
  const saved = { ...inst, updatedAt: Date.now() };
  await dmSet(key(inst.id), saved);
  notifyDm("instances", inst.id);
  return saved;
}

export async function deleteInstance(id: string): Promise<void> {
  await dmDel(key(id));
  notifyDm("instances", id);
}

/** Read, change and save one instance. */
export async function updateInstance(id: string, change: (inst: MonsterInstance) => MonsterInstance | void): Promise<MonsterInstance | undefined> {
  const inst = await getInstance(id);
  if (!inst) return undefined;
  const next = change(structuredClone(inst)) ?? inst;
  return saveInstance(next);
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

export function newInstance(monster: Monster, opts: { number?: number; hpMode?: HpMode; tokenId?: string } = {}): MonsterInstance {
  const rolled = opts.hpMode === "roll" && monster.hitDice ? rollHitDice(monster.hitDice) : undefined;
  const maxHp = rolled ?? monster.hp ?? averageOf(monster.hitDice) ?? 1;
  const now = Date.now();
  return {
    id: newId("m"),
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
    tokenId: opts.tokenId,
    createdAt: now,
    updatedAt: now,
  };
}

/** The next free number for another copy of this monster (2 if one exists unnumbered). */
export function nextNumber(monsterId: string, existing: MonsterInstance[]): number {
  let max = 0;
  for (const inst of existing) if (inst.monsterId === monsterId) max = Math.max(max, inst.number ?? 1);
  return max + 1;
}

function remember(inst: MonsterInstance, label: string) {
  const history = [...(inst.history ?? []), { at: Date.now(), label, before: { hp: inst.hp, tempHp: inst.tempHp } }];
  inst.history = history.slice(-10);
}

export interface DamageResult {
  /** Damage after resistances, before temporary HP. */
  dealt: number;
  reason?: "immune" | "resistant" | "vulnerable";
  /** How much temporary HP took. */
  absorbed: number;
  /** Constitution save DC to keep concentrating, when it was. */
  concentrationDc?: number;
  dropped: boolean;
}

export function damage(inst: MonsterInstance, monster: Monster | undefined, amount: number, type?: string, magical = false): DamageResult {
  const adjusted = monster ? adjustDamage(monster, amount, type, magical) : { amount: Math.max(0, amount) };
  remember(inst, `${adjusted.amount} ${type ?? ""} damage`.replace(/\s+/g, " ").trim());
  const absorbed = Math.min(inst.tempHp, adjusted.amount);
  inst.tempHp -= absorbed;
  const before = inst.hp;
  inst.hp = Math.max(0, inst.hp - (adjusted.amount - absorbed));
  const result: DamageResult = { dealt: adjusted.amount, reason: adjusted.reason, absorbed, dropped: before > 0 && inst.hp === 0 };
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
  return true;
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

/** A monster's initiative bonus, and its Dexterity modifier for breaking ties. */
export function initiativeOf(monster: Monster | undefined): { bonus: number; dex: number } {
  const dex = abilityMod(monster?.abilities.dex ?? 10);
  return { bonus: typeof monster?.initiative === "number" ? monster.initiative : dex, dex };
}
