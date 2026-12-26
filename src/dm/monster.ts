/**
 * Monster stat blocks: the shape the library and custom monsters share, the
 * numbers worked out from them, and checking a monster that comes from JSON.
 */

import { type Defenses, type Situation, type Taken, damageTaken } from "../engine/situation";

export type Ability = "str" | "dex" | "con" | "int" | "wis" | "cha";
export const ABILITIES: Ability[] = ["str", "dex", "con", "int", "wis", "cha"];
export const ABILITY_NAMES: Record<Ability, string> = {
  str: "Strength",
  dex: "Dexterity",
  con: "Constitution",
  int: "Intelligence",
  wis: "Wisdom",
  cha: "Charisma",
};

/** Skill → the ability it uses. Keys match the library (snake_case). */
export const SKILLS: Record<string, Ability> = {
  acrobatics: "dex",
  animal_handling: "wis",
  arcana: "int",
  athletics: "str",
  deception: "cha",
  history: "int",
  insight: "wis",
  intimidation: "cha",
  investigation: "int",
  medicine: "wis",
  nature: "int",
  perception: "wis",
  performance: "cha",
  persuasion: "cha",
  religion: "int",
  sleight_of_hand: "dex",
  stealth: "dex",
  survival: "wis",
};

export function skillName(key: string): string {
  return key.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export const SIZES = ["tiny", "small", "medium", "large", "huge", "gargantuan"] as const;
export type Size = (typeof SIZES)[number] | "titanic";

export const TYPES = [
  "aberration",
  "beast",
  "celestial",
  "construct",
  "dragon",
  "elemental",
  "fey",
  "fiend",
  "giant",
  "humanoid",
  "monstrosity",
  "ooze",
  "plant",
  "undead",
] as const;

export const DAMAGE_TYPES = [
  "acid",
  "bludgeoning",
  "cold",
  "fire",
  "force",
  "lightning",
  "necrotic",
  "piercing",
  "poison",
  "psychic",
  "radiant",
  "slashing",
  "thunder",
] as const;

export const CONDITIONS = [
  "blinded",
  "charmed",
  "deafened",
  "exhaustion",
  "frightened",
  "grappled",
  "incapacitated",
  "invisible",
  "paralyzed",
  "petrified",
  "poisoned",
  "prone",
  "restrained",
  "stunned",
  "unconscious",
] as const;

export interface Damage {
  /** "1d6 + 2", "2d8", or a flat "5". */
  dice: string;
  type?: string;
}

export interface Attack {
  toHit?: number;
  reach?: number;
  range?: number;
  longRange?: number;
  spell?: boolean;
  /** When there are several ways to do it: "melee", "two hands", "half its hit points or fewer". */
  label?: string;
  damage: Damage[];
}

export interface MonsterAction {
  name: string;
  desc: string;
  uses?: { perDay?: number; recharge?: number; rest?: boolean };
  /** Legendary action cost, when it isn't 1. */
  cost?: number;
  attacks?: Attack[];
}

export interface Monster {
  /** "srd-2024:goblin-warrior" for the library, "custom:…" for your own. */
  id: string;
  source: string;
  name: string;
  size: Size;
  type: string;
  subtype?: string;
  alignment?: string;
  ac: number;
  acNote?: string;
  hp: number;
  hitDice?: string;
  speed: { walk?: number; fly?: number; swim?: number; climb?: number; burrow?: number; hover?: boolean };
  abilities: Record<Ability, number>;
  /** Saving throw bonuses that differ from the ability modifier (proficient ones). */
  saves?: Partial<Record<Ability, number>>;
  skills?: Record<string, number>;
  vulnerabilities?: string[];
  resistances?: string[];
  immunities?: string[];
  /** Fuller wording when the list alone doesn't say it all ("…from nonmagical attacks"). */
  vulnerabilityNote?: string;
  resistanceNote?: string;
  immunityNote?: string;
  conditionImmunities?: string[];
  senses?: { darkvision?: number; blindsight?: number; tremorsense?: number; truesight?: number; telepathy?: number; passivePerception?: number };
  languages?: string;
  cr: number;
  xp?: number;
  proficiencyBonus?: number;
  /** Initiative bonus when the stat block gives one (2024 rules); otherwise Dexterity. */
  initiative?: number;
  traits?: MonsterAction[];
  actions?: MonsterAction[];
  bonusActions?: MonsterAction[];
  reactions?: MonsterAction[];
  legendaryActions?: MonsterAction[];
  lairActions?: MonsterAction[];
  /** Legendary actions per round. */
  legendaryCount?: number;
  /** Legendary Resistance uses per day. */
  legendaryResistance?: number;
  /** Notes or lore, Markdown. */
  description?: string;
  /** Picture for its token (a URL). */
  image?: string;
  updatedAt?: number;
}

export const ACTION_GROUPS: { key: "traits" | "actions" | "bonusActions" | "reactions" | "legendaryActions" | "lairActions"; title: string }[] = [
  { key: "traits", title: "Traits" },
  { key: "actions", title: "Actions" },
  { key: "bonusActions", title: "Bonus actions" },
  { key: "reactions", title: "Reactions" },
  { key: "legendaryActions", title: "Legendary actions" },
  { key: "lairActions", title: "Lair actions" },
];

// ---------------------------------------------------------------------------
// Numbers worked out from a stat block
// ---------------------------------------------------------------------------

export function abilityMod(score: number): number {
  return Math.floor((score - 10) / 2);
}

export function signed(n: number): string {
  return n >= 0 ? `+${n}` : `−${-n}`;
}

export function saveBonus(m: Monster, ability: Ability): number {
  const explicit = m.saves?.[ability];
  return typeof explicit === "number" ? explicit : abilityMod(m.abilities[ability] ?? 10);
}

export function skillBonus(m: Monster, skill: string): number {
  const explicit = m.skills?.[skill];
  if (typeof explicit === "number") return explicit;
  const ability = SKILLS[skill];
  return ability ? abilityMod(m.abilities[ability] ?? 10) : 0;
}

export function initiativeBonus(m: Monster): number {
  return typeof m.initiative === "number" ? m.initiative : abilityMod(m.abilities.dex ?? 10);
}

/** Legendary actions it has a round. */
export const legendaryPerRound = (m: Pick<Monster, "legendaryActions" | "legendaryCount"> | null | undefined): number => m?.legendaryCount ?? (m?.legendaryActions?.length ? 3 : 0);

export function passivePerception(m: Monster): number {
  return m.senses?.passivePerception ?? 10 + skillBonus(m, "perception");
}

export function proficiencyForCr(cr: number): number {
  if (cr < 5) return 2;
  return Math.min(9, 2 + Math.ceil((cr - 4) / 4));
}

const XP_BY_CR: Record<string, number> = {
  "0": 10,
  "0.125": 25,
  "0.25": 50,
  "0.5": 100,
  "1": 200,
  "2": 450,
  "3": 700,
  "4": 1100,
  "5": 1800,
  "6": 2300,
  "7": 2900,
  "8": 3900,
  "9": 5000,
  "10": 5900,
  "11": 7200,
  "12": 8400,
  "13": 10000,
  "14": 11500,
  "15": 13000,
  "16": 15000,
  "17": 18000,
  "18": 20000,
  "19": 22000,
  "20": 25000,
  "21": 33000,
  "22": 41000,
  "23": 50000,
  "24": 62000,
  "25": 75000,
  "26": 90000,
  "27": 105000,
  "28": 120000,
  "29": 135000,
  "30": 155000,
};

export function xpForCr(cr: number): number {
  return XP_BY_CR[String(cr)] ?? 0;
}

export function monsterXp(m: Monster): number {
  return m.xp ?? xpForCr(m.cr);
}

export function crLabel(cr: number): string {
  if (cr === 0.125) return "1/8";
  if (cr === 0.25) return "1/4";
  if (cr === 0.5) return "1/2";
  return String(cr);
}

/** "1/2" → 0.5, "3" → 3. */
export function parseCr(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return undefined;
  const s = value.trim();
  const frac = s.match(/^(\d+)\s*\/\s*(\d+)$/);
  if (frac) return Number(frac[1]) / Number(frac[2]);
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

/** How many grid squares across a creature of this size takes. */
export function sizeCells(size: string): number {
  switch (size) {
    case "tiny":
      return 0.5;
    case "large":
      return 2;
    case "huge":
      return 3;
    case "gargantuan":
    case "titanic":
      return 4;
    default:
      return 1;
  }
}

const DICE_RE = /^\s*(\d+)\s*d\s*(\d+)\s*(?:([+\-−])\s*(\d+))?\s*$/i;

/** Average of "3d6 + 2" style dice, rounded down; undefined if it isn't dice. */
export function averageOf(dice: string | undefined): number | undefined {
  if (!dice) return undefined;
  const m = dice.match(DICE_RE);
  if (!m) return /^\s*\d+\s*$/.test(dice) ? Number(dice) : undefined;
  const count = Number(m[1]);
  const size = Number(m[2]);
  const bonus = m[4] ? (m[3] === "+" ? 1 : -1) * Number(m[4]) : 0;
  return Math.floor((count * (size + 1)) / 2) + bonus;
}

export function isDice(text: string): boolean {
  return DICE_RE.test(text) || /^\s*\d+\s*$/.test(text);
}

/** The speeds in stat-block order: "30 ft., fly 60 ft. (hover)". */
export function speedText(m: Monster): string {
  const s = m.speed ?? {};
  const parts: string[] = [];
  if (s.walk !== undefined) parts.push(`${s.walk} ft.`);
  for (const k of ["burrow", "climb", "fly", "swim"] as const) {
    if (s[k]) parts.push(`${k} ${s[k]} ft.${k === "fly" && s.hover ? " (hover)" : ""}`);
  }
  return parts.join(", ") || "0 ft.";
}

export function sensesText(m: Monster): string {
  const s = m.senses ?? {};
  const parts: string[] = [];
  for (const k of ["blindsight", "darkvision", "tremorsense", "truesight", "telepathy"] as const) {
    if (s[k]) parts.push(`${k} ${s[k]} ft.`);
  }
  parts.push(`passive Perception ${passivePerception(m)}`);
  return parts.join(", ");
}

export function typeLine(m: Monster): string {
  const size = m.size ? m.size.charAt(0).toUpperCase() + m.size.slice(1) : "";
  const type = [m.type, m.subtype ? `(${m.subtype})` : ""].filter(Boolean).join(" ");
  return [size, type].filter(Boolean).join(" ") + (m.alignment ? `, ${m.alignment}` : "");
}

/** A line of text listing damage types, using the fuller note when there is one. */
export function defenseText(list: string[] | undefined, note: string | undefined): string {
  if (note) return note.replace(/,(?=\S)/g, ", ");
  return (list ?? []).join(", ");
}

type OwnDefenses = Pick<Monster, "resistances" | "immunities" | "vulnerabilities" | "resistanceNote" | "immunityNote">;

/** What a monster resists by itself, as the effects engine takes it: "slashing*" is only from nonmagical attacks. */
export function monsterDefenses(m: OwnDefenses | undefined): Defenses {
  const listed = (types: readonly string[] | undefined, note: string | undefined) =>
    (types ?? []).map((t) => (/^(bludgeoning|piercing|slashing)$/.test(t) && /nonmagical|non-magical/i.test(note ?? "") ? `${t}*` : t));
  return { resist: listed(m?.resistances, m?.resistanceNote), immune: listed(m?.immunities, m?.immunityNote), weak: m?.vulnerabilities ?? [] };
}

/**
 * Damage after a monster's resistances, immunities and vulnerabilities, its
 * own and what's on it (Stoneskin). `magical`: the attack counts as magical,
 * which gets past "from nonmagical attacks".
 */
export function adjustDamage(m: OwnDefenses | undefined, amount: number, type: string | undefined, magical = false, on: Situation = []): Taken {
  return damageTaken(amount, type, on, monsterDefenses(m), magical);
}

/** Whether a "from nonmagical attacks" note makes it worth asking if the attack was magical. */
export function hasNonmagicalClause(m: Pick<Monster, "resistanceNote" | "immunityNote">): boolean {
  return /nonmagical|non-magical/i.test(`${m.resistanceNote ?? ""} ${m.immunityNote ?? ""}`);
}

/** Saving throw DCs and damage written in an action's text ("DC 21", "59 (17d6) Fire damage"). */
export function textRolls(desc: string): { dc?: { value: number; ability?: Ability }; damage: Damage[] } {
  const out: { dc?: { value: number; ability?: Ability }; damage: Damage[] } = { damage: [] };
  const dc = desc.match(/DC\s*(\d+)/i);
  if (dc) {
    const around = desc.slice(Math.max(0, (dc.index ?? 0) - 40), (dc.index ?? 0) + 40);
    const name = around.match(/(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)/i)?.[1];
    const ability = name ? (ABILITIES.find((a) => ABILITY_NAMES[a].toLowerCase() === name.toLowerCase()) as Ability) : undefined;
    out.dc = { value: Number(dc[1]), ability };
  }
  const re = /\d+\s*\((\d+d\d+(?:\s*[+\-−]\s*\d+)?)\)\s*([A-Za-z]+)?\s*damage/gi;
  for (const match of desc.matchAll(re)) {
    const type = match[2]?.toLowerCase();
    out.damage.push({ dice: match[1].replace(/−/g, "-"), type: type && (DAMAGE_TYPES as readonly string[]).includes(type) ? type : undefined });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Checking a monster that comes from JSON (import, the editor)
// ---------------------------------------------------------------------------

export interface MonsterCheck {
  monster?: Monster;
  errors: string[];
  warnings: string[];
}

const KNOWN_KEYS = new Set([
  "id",
  "source",
  "name",
  "size",
  "type",
  "subtype",
  "alignment",
  "ac",
  "acNote",
  "hp",
  "hitDice",
  "speed",
  "abilities",
  "saves",
  "skills",
  "vulnerabilities",
  "resistances",
  "immunities",
  "vulnerabilityNote",
  "resistanceNote",
  "immunityNote",
  "conditionImmunities",
  "senses",
  "languages",
  "cr",
  "xp",
  "proficiencyBonus",
  "initiative",
  "traits",
  "actions",
  "bonusActions",
  "reactions",
  "legendaryActions",
  "lairActions",
  "legendaryCount",
  "legendaryResistance",
  "description",
  "image",
  "updatedAt",
]);

function text(v: unknown, max: number): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t ? t.slice(0, max) : undefined;
}

function num(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() && Number.isFinite(Number(v))) return Number(v);
  return undefined;
}

function stringList(v: unknown, allowed?: readonly string[]): { list: string[]; bad: string[] } {
  const list: string[] = [];
  const bad: string[] = [];
  const items = Array.isArray(v) ? v : typeof v === "string" ? v.split(",") : [];
  for (const item of items) {
    if (typeof item !== "string" || !item.trim()) continue;
    const t = item.trim().toLowerCase();
    if (allowed && !allowed.includes(t)) bad.push(item.trim());
    else if (!list.includes(t)) list.push(t);
  }
  return { list, bad };
}

/**
 * Check a monster from JSON and return a clean copy. Errors stop it being
 * used; warnings say what was filled in or left out.
 */
export function checkMonster(raw: unknown, label = "The monster"): MonsterCheck {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { errors: [`${label} isn't a JSON object.`], warnings };
  const r = raw as Record<string, unknown>;
  const name = text(r.name, 120);
  const who = name ? `“${name}”` : label;
  if (!name) errors.push(`${label} needs a "name".`);
  const unknown = Object.keys(r).filter((k) => !KNOWN_KEYS.has(k));
  if (unknown.length) warnings.push(`${who}: left out ${unknown.map((k) => `"${k}"`).join(", ")} (not part of the format).`);

  const ac = num(r.ac);
  if (ac === undefined) errors.push(`${who} needs "ac" (Armor Class), a number.`);
  else if (ac < 0 || ac > 40) errors.push(`${who}: "ac" ${ac} is outside 0–40.`);
  let hp = num(r.hp);
  const hitDice = text(r.hitDice, 40);
  if (hitDice && !isDice(hitDice)) errors.push(`${who}: "hitDice" "${hitDice}" isn't dice like "4d8 + 4".`);
  if (hp === undefined && hitDice && isDice(hitDice)) {
    hp = averageOf(hitDice);
    warnings.push(`${who}: no "hp", so it uses the average of ${hitDice} (${hp}).`);
  }
  if (hp === undefined) errors.push(`${who} needs "hp" (hit points), a number.`);
  else if (hp < 1 || hp > 100000) errors.push(`${who}: "hp" ${hp} should be at least 1.`);

  let size = typeof r.size === "string" ? r.size.trim().toLowerCase() : "medium";
  if (!(SIZES as readonly string[]).includes(size) && size !== "titanic") {
    warnings.push(`${who}: size "${String(r.size)}" isn't one of ${SIZES.join(", ")}; using medium.`);
    size = "medium";
  }
  const type = typeof r.type === "string" ? r.type.trim().toLowerCase().slice(0, 40) : "";

  let cr = 0;
  if (r.cr !== undefined) {
    const parsed = parseCr(r.cr);
    if (parsed === undefined || parsed < 0 || parsed > 30) errors.push(`${who}: "cr" ${JSON.stringify(r.cr)} should be 0–30 (or "1/8", "1/4", "1/2").`);
    else cr = parsed;
  } else warnings.push(`${who}: no "cr", so it's CR 0.`);

  const abilities = {} as Record<Ability, number>;
  const rawAbilities = (r.abilities && typeof r.abilities === "object" ? r.abilities : {}) as Record<string, unknown>;
  const missing: string[] = [];
  for (const a of ABILITIES) {
    const v = num(rawAbilities[a]);
    if (v === undefined) {
      abilities[a] = 10;
      missing.push(a.toUpperCase());
    } else if (v < 0 || v > 50) {
      // Some books go past 30 (Black Flag's dragons)
      errors.push(`${who}: ${a.toUpperCase()} ${v} should be 0–50.`);
      abilities[a] = 10;
    } else abilities[a] = Math.round(v);
  }
  if (missing.length) warnings.push(`${who}: ${missing.join(", ")} not given, so 10.`);

  const bonuses = (v: unknown, keys: readonly string[], what: string) => {
    const out: Record<string, number> = {};
    if (!v || typeof v !== "object") return out;
    for (const [k, value] of Object.entries(v as Record<string, unknown>)) {
      const key = k.trim().toLowerCase().replace(/\s+/g, "_");
      const n = num(value);
      if (!keys.includes(key)) warnings.push(`${who}: left out ${what} "${k}" (not one of the ${what}s).`);
      else if (n === undefined) warnings.push(`${who}: left out ${what} "${k}" (its bonus isn't a number).`);
      else out[key] = n;
    }
    return out;
  };
  const saves = bonuses(r.saves, ABILITIES, "save") as Partial<Record<Ability, number>>;
  const skills = bonuses(r.skills, Object.keys(SKILLS), "skill");

  const defenses = (key: "vulnerabilities" | "resistances" | "immunities") => {
    const { list, bad } = stringList(r[key], DAMAGE_TYPES);
    if (bad.length) warnings.push(`${who}: "${key}" left out ${bad.join(", ")} (use the note for wording like "from nonmagical attacks").`);
    return list;
  };
  const conditions = stringList(r.conditionImmunities, CONDITIONS);
  if (conditions.bad.length) warnings.push(`${who}: "conditionImmunities" left out ${conditions.bad.join(", ")}.`);

  const speedRaw = (r.speed && typeof r.speed === "object" ? r.speed : {}) as Record<string, unknown>;
  const speed: Monster["speed"] = {};
  for (const k of ["walk", "fly", "swim", "climb", "burrow"] as const) {
    const v = num(speedRaw[k]);
    if (v !== undefined && v >= 0) speed[k] = v;
  }
  if (typeof r.speed === "number") speed.walk = r.speed;
  if (speedRaw.hover === true) speed.hover = true;
  if (!Object.keys(speed).length) speed.walk = 30;

  const sensesRaw = (r.senses && typeof r.senses === "object" ? r.senses : {}) as Record<string, unknown>;
  const senses: NonNullable<Monster["senses"]> = {};
  for (const k of ["darkvision", "blindsight", "tremorsense", "truesight", "telepathy", "passivePerception"] as const) {
    const v = num(sensesRaw[k]);
    if (v !== undefined && v >= 0) senses[k] = v;
  }

  const actions = (key: string): MonsterAction[] | undefined => {
    const v = r[key];
    if (v === undefined) return undefined;
    if (!Array.isArray(v)) {
      errors.push(`${who}: "${key}" should be a list.`);
      return undefined;
    }
    const out: MonsterAction[] = [];
    v.forEach((a, i) => {
      if (!a || typeof a !== "object") return errors.push(`${who}: ${key} #${i + 1} isn't an object.`);
      const x = a as Record<string, unknown>;
      const aname = text(x.name, 120);
      if (!aname) return errors.push(`${who}: ${key} #${i + 1} needs a "name".`);
      const entry: MonsterAction = { name: aname, desc: text(x.desc, 20000) ?? "" };
      const uses = x.uses as Record<string, unknown> | undefined;
      if (uses && typeof uses === "object") {
        const perDay = num(uses.perDay);
        const recharge = num(uses.recharge);
        entry.uses = {};
        if (perDay !== undefined && perDay > 0) entry.uses.perDay = Math.round(perDay);
        if (recharge !== undefined && recharge >= 2 && recharge <= 6) entry.uses.recharge = Math.round(recharge);
        if (uses.rest === true) entry.uses.rest = true;
        if (!Object.keys(entry.uses).length) delete entry.uses;
      }
      const cost = num(x.cost);
      if (cost !== undefined && cost > 1) entry.cost = Math.round(cost);
      if (Array.isArray(x.attacks)) {
        const attacks: Attack[] = [];
        x.attacks.forEach((atk, j) => {
          if (!atk || typeof atk !== "object") return;
          const y = atk as Record<string, unknown>;
          const damage: Damage[] = [];
          for (const d of Array.isArray(y.damage) ? y.damage : []) {
            const dd = d as Record<string, unknown>;
            const diceText = typeof dd?.dice === "string" ? dd.dice.trim() : typeof dd?.dice === "number" ? String(dd.dice) : "";
            if (!diceText) continue;
            if (!isDice(diceText)) {
              errors.push(`${who}: ${aname} attack ${j + 1} damage "${diceText}" isn't dice like "1d6 + 2".`);
              continue;
            }
            const dtype = typeof dd.type === "string" ? dd.type.trim().toLowerCase() : undefined;
            damage.push({ dice: diceText, type: dtype || undefined });
          }
          const attack: Attack = { damage };
          const toHit = num(y.toHit);
          if (toHit !== undefined) attack.toHit = toHit;
          for (const k of ["reach", "range", "longRange"] as const) {
            const n = num(y[k]);
            if (n !== undefined) attack[k] = n;
          }
          if (y.spell === true) attack.spell = true;
          if (typeof y.label === "string" && y.label.trim()) attack.label = y.label.trim().slice(0, 60);
          if (attack.toHit !== undefined || damage.length) attacks.push(attack);
        });
        if (attacks.length) entry.attacks = attacks;
      }
      out.push(entry);
    });
    return out.length ? out : undefined;
  };

  const monster: Monster = {
    id: typeof r.id === "string" && r.id.startsWith("custom:") ? r.id : "",
    source: "custom",
    name: name ?? "",
    size: size as Size,
    type,
    subtype: text(r.subtype, 60),
    alignment: text(r.alignment, 60),
    ac: ac ?? 10,
    acNote: text(r.acNote, 120),
    hp: Math.round(hp ?? 1),
    hitDice: hitDice && isDice(hitDice) ? hitDice : undefined,
    speed,
    abilities,
    saves: Object.keys(saves).length ? saves : undefined,
    skills: Object.keys(skills).length ? skills : undefined,
    vulnerabilities: defenses("vulnerabilities"),
    resistances: defenses("resistances"),
    immunities: defenses("immunities"),
    vulnerabilityNote: text(r.vulnerabilityNote, 300),
    resistanceNote: text(r.resistanceNote, 300),
    immunityNote: text(r.immunityNote, 300),
    conditionImmunities: conditions.list,
    senses: Object.keys(senses).length ? senses : undefined,
    languages: text(r.languages, 300),
    cr,
    xp: num(r.xp),
    proficiencyBonus: num(r.proficiencyBonus),
    initiative: num(r.initiative),
    traits: actions("traits"),
    actions: actions("actions"),
    bonusActions: actions("bonusActions"),
    reactions: actions("reactions"),
    legendaryActions: actions("legendaryActions"),
    lairActions: actions("lairActions"),
    legendaryCount: num(r.legendaryCount),
    legendaryResistance: num(r.legendaryResistance),
    description: text(r.description, 50000),
    image: typeof r.image === "string" && /^https:\/\//.test(r.image.trim()) ? r.image.trim() : undefined,
  };
  if (typeof r.image === "string" && r.image.trim() && !monster.image) warnings.push(`${who}: "image" left out (it has to be an https:// link).`);
  if (monster.legendaryActions && !monster.legendaryCount) monster.legendaryCount = 3;
  // Drop empty lists so a saved monster reads like the template
  for (const k of ["vulnerabilities", "resistances", "immunities", "conditionImmunities"] as const) {
    if (!monster[k]?.length) delete monster[k];
  }
  for (const k of Object.keys(monster) as (keyof Monster)[]) if (monster[k] === undefined) delete monster[k];
  return { monster: errors.length ? undefined : monster, errors, warnings };
}

/**
 * Read monsters from JSON text: one monster, a list, or {"monsters": [...]}
 * (what Export writes).
 */
export function parseMonsterJson(textIn: string): { monsters: Monster[]; errors: string[]; warnings: string[] } {
  let data: unknown;
  try {
    data = JSON.parse(textIn);
  } catch (err) {
    return { monsters: [], errors: [`That isn't valid JSON: ${(err as Error).message}`], warnings: [] };
  }
  const list = Array.isArray(data)
    ? data
    : data && typeof data === "object" && Array.isArray((data as { monsters?: unknown }).monsters)
      ? (data as { monsters: unknown[] }).monsters
      : [data];
  const monsters: Monster[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];
  list.forEach((item, i) => {
    const check = checkMonster(item, `Monster #${i + 1}`);
    errors.push(...check.errors);
    warnings.push(...check.warnings);
    if (check.monster) monsters.push(check.monster);
  });
  if (!list.length) errors.push("There are no monsters in it.");
  return { monsters, errors, warnings };
}

/** What Export writes: a file Import reads back. */
export function exportMonsters(monsters: Monster[]): string {
  const clean = monsters.map((m) => {
    const copy: Record<string, unknown> = { ...m };
    delete copy.source;
    delete copy.updatedAt;
    return copy;
  });
  return JSON.stringify({ format: "dicecloud-sheets-monsters", version: 1, monsters: clean }, null, 2);
}

/** A homebrew monster showing every field, for people writing their own JSON. */
export const MONSTER_TEMPLATE: Record<string, unknown> = {
  name: "Mossback Lurker",
  size: "large",
  type: "monstrosity",
  alignment: "unaligned",
  ac: 14,
  acNote: "natural armor",
  hp: 59,
  hitDice: "7d10 + 21",
  speed: { walk: 30, swim: 30 },
  abilities: { str: 18, dex: 12, con: 16, int: 3, wis: 12, cha: 6 },
  saves: { con: 5 },
  skills: { stealth: 5, perception: 3 },
  vulnerabilities: ["fire"],
  resistances: ["cold"],
  immunities: [],
  resistanceNote: "",
  conditionImmunities: ["prone"],
  senses: { darkvision: 60, passivePerception: 13 },
  languages: "—",
  cr: 3,
  traits: [{ name: "Moss Camouflage", desc: "The lurker has advantage on Dexterity (Stealth) checks made in swamps and forests." }],
  actions: [
    { name: "Multiattack", desc: "The lurker makes two Bite attacks." },
    {
      name: "Bite",
      desc: "Melee Attack: +6 to hit, reach 5 ft. Hit: 11 (2d6 + 4) piercing damage.",
      attacks: [{ toHit: 6, reach: 5, damage: [{ dice: "2d6 + 4", type: "piercing" }] }],
    },
    {
      name: "Spore Cloud",
      desc: "Each creature within 10 feet must make a DC 13 Constitution saving throw, taking 14 (4d6) poison damage on a failed save, or half as much on a success.",
      uses: { recharge: 5 },
    },
  ],
  bonusActions: [],
  reactions: [{ name: "Submerge", desc: "When hit by an attack while in water, the lurker dives and becomes hidden." }],
  legendaryActions: [],
  description: "A homebrew example. Every field except name, ac and hp can be left out.",
};
