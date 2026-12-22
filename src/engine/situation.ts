/**
 * What's going on with someone in a fight (Bless, Haste, Poisoned, Prone)
 * and what that does to their rolls, Armor Class and speed. The names come
 * from the turn order's effects and the conditions on their token.
 *
 * Only what's always true is counted in: Bless adds its 1d4, Poisoned gives
 * disadvantage. What depends on the moment (Guidance on one check, Hex on
 * one ability) is said beside the roll instead, for the player to decide.
 */
import type { Advantage } from "./rollCard";

/** Everything on someone now: names of effects and conditions, in any spelling, repeats included. */
export type Situation = readonly string[];

export type D20Kind = "attack" | "check" | "save";

/** A die added to a d20 roll (Bless), or taken off it (Bane). */
export interface ExtraDie {
  name: string;
  size: number;
  sign: 1 | -1;
}

interface Mod {
  adv?: 1 | -1;
  /** Only with these abilities ("dexterity"). */
  abilities?: readonly string[];
  /** 4: adds 1d4. -4: takes 1d4 off. */
  die?: number;
  bonus?: number;
  /** The roll fails whatever it comes to. */
  fail?: boolean;
  /** Not counted in: said beside the roll. */
  say?: string;
}

interface Rule {
  title: string;
  /** What it does, for whoever it's on. */
  text: string;
  ac?: number;
  /** AC is this plus Dexterity, if that's better (Mage Armor). */
  acFrom?: number;
  /** AC is at least this (Barkskin). */
  acLeast?: number;
  attack?: Mod;
  check?: Mod;
  save?: Mod;
  /** Speed: 0 can't move, 0.5 halved, 2 doubled. */
  speed?: number;
  /** Feet added to speed. */
  feet?: number;
}

const STR_DEX = ["strength", "dexterity"] as const;

/** By lower-case name. Conditions first, then spells and features. */
const RULES: Record<string, Rule> = {
  blinded: {
    title: "Blinded",
    text: "Can't see. Your attacks have disadvantage; attacks against you have advantage.",
    attack: { adv: -1 },
    check: { say: "a check that needs sight fails" },
  },
  charmed: { title: "Charmed", text: "Can't attack the charmer, who has advantage on social checks with you." },
  deafened: { title: "Deafened", text: "Can't hear.", check: { say: "a check that needs hearing fails" } },
  exhaustion: {
    title: "Exhaustion",
    text: "Level 1: disadvantage on ability checks. More levels do more: speed halved (2), disadvantage on attacks and saves (3), maximum HP halved (4), speed 0 (5).",
    check: { adv: -1 },
    attack: { say: "disadvantage at level 3 and up" },
    save: { say: "disadvantage at level 3 and up" },
  },
  frightened: {
    title: "Frightened",
    text: "Disadvantage on checks and attacks while you can see what you're afraid of, and you can't move closer to it.",
    attack: { adv: -1 },
    check: { adv: -1 },
  },
  grappled: { title: "Grappled", text: "Your speed is 0.", speed: 0 },
  incapacitated: { title: "Incapacitated", text: "Can't take actions or reactions." },
  invisible: { title: "Invisible", text: "Your attacks have advantage; attacks against you have disadvantage.", attack: { adv: 1 } },
  paralyzed: {
    title: "Paralyzed",
    text: "Can't move, speak or act. Strength and Dexterity saves fail. Attacks against you have advantage, and hits from within 5 feet are critical.",
    save: { fail: true, abilities: STR_DEX },
    speed: 0,
  },
  petrified: {
    title: "Petrified",
    text: "Turned to stone: can't move or act. Strength and Dexterity saves fail, attacks against you have advantage, and you resist all damage.",
    save: { fail: true, abilities: STR_DEX },
    speed: 0,
  },
  poisoned: { title: "Poisoned", text: "Disadvantage on attacks and ability checks.", attack: { adv: -1 }, check: { adv: -1 } },
  prone: {
    title: "Prone",
    text: "Your attacks have disadvantage. Attacks against you have advantage from within 5 feet, disadvantage from farther away. Standing up takes half your speed.",
    attack: { adv: -1 },
  },
  restrained: {
    title: "Restrained",
    text: "Your speed is 0. Your attacks and Dexterity saves have disadvantage; attacks against you have advantage.",
    attack: { adv: -1 },
    save: { adv: -1, abilities: ["dexterity"] },
    speed: 0,
  },
  stunned: {
    title: "Stunned",
    text: "Can't move or act. Strength and Dexterity saves fail; attacks against you have advantage.",
    save: { fail: true, abilities: STR_DEX },
    speed: 0,
  },
  unconscious: {
    title: "Unconscious",
    text: "Can't move or act. Strength and Dexterity saves fail. Attacks against you have advantage, and hits from within 5 feet are critical.",
    save: { fail: true, abilities: STR_DEX },
    speed: 0,
  },

  bless: { title: "Bless", text: "Adds 1d4 to your attack rolls and saving throws.", attack: { die: 4 }, save: { die: 4 } },
  bane: { title: "Bane", text: "Takes 1d4 off your attack rolls and saving throws.", attack: { die: -4 }, save: { die: -4 } },
  haste: {
    title: "Haste",
    text: "+2 AC, advantage on Dexterity saves, doubled speed and an extra action each turn. When it ends you can't move or act for a turn.",
    ac: 2,
    save: { adv: 1, abilities: ["dexterity"] },
    speed: 2,
  },
  slow: {
    title: "Slow",
    text: "−2 AC and Dexterity saves, half speed, no reactions, and one action or bonus action a turn.",
    ac: -2,
    save: { bonus: -2, abilities: ["dexterity"] },
    speed: 0.5,
  },
  shield: { title: "Shield", text: "+5 AC until the start of your next turn, and no damage from Magic Missile.", ac: 5 },
  "shield of faith": { title: "Shield of Faith", text: "+2 AC.", ac: 2 },
  "warding bond": {
    title: "Warding Bond",
    text: "+1 AC and saving throws, and resistance to all damage. The caster takes the damage you take.",
    ac: 1,
    save: { bonus: 1 },
  },
  "mage armor": { title: "Mage Armor", text: "Your AC is 13 + your Dexterity modifier while you wear no armor.", acFrom: 13 },
  barkskin: { title: "Barkskin", text: "Your AC can't be less than 16.", acLeast: 16 },
  dodge: {
    title: "Dodge",
    text: "Attacks against you have disadvantage, and you have advantage on Dexterity saves.",
    save: { adv: 1, abilities: ["dexterity"] },
  },
  rage: {
    title: "Rage",
    text: "Advantage on Strength checks and saves, bonus damage with Strength weapon attacks, and resistance to bludgeoning, piercing and slashing damage.",
    check: { adv: 1, abilities: ["strength"] },
    save: { adv: 1, abilities: ["strength"] },
    attack: { say: "add your Rage damage to a hit with a Strength weapon" },
  },
  foresight: {
    title: "Foresight",
    text: "Advantage on attacks, checks and saves; attacks against you have disadvantage.",
    attack: { adv: 1 },
    check: { adv: 1 },
    save: { adv: 1 },
  },
  "reckless attack": {
    title: "Reckless Attack",
    text: "Your Strength weapon attacks have advantage this turn; attacks against you have advantage.",
    attack: { adv: 1 },
  },
  "beacon of hope": {
    title: "Beacon of Hope",
    text: "Advantage on Wisdom saves and death saves, and healing gives you the most it can.",
    save: { adv: 1, abilities: ["wisdom", "death"] },
  },
  "bears endurance": { title: "Bear's Endurance", text: "Advantage on Constitution checks.", check: { adv: 1, abilities: ["constitution"] } },
  "bulls strength": { title: "Bull's Strength", text: "Advantage on Strength checks.", check: { adv: 1, abilities: ["strength"] } },
  "cats grace": { title: "Cat's Grace", text: "Advantage on Dexterity checks.", check: { adv: 1, abilities: ["dexterity"] } },
  "eagles splendor": { title: "Eagle's Splendor", text: "Advantage on Charisma checks.", check: { adv: 1, abilities: ["charisma"] } },
  "foxs cunning": { title: "Fox's Cunning", text: "Advantage on Intelligence checks.", check: { adv: 1, abilities: ["intelligence"] } },
  "owls wisdom": { title: "Owl's Wisdom", text: "Advantage on Wisdom checks.", check: { adv: 1, abilities: ["wisdom"] } },
  longstrider: { title: "Longstrider", text: "+10 feet of speed.", feet: 10 },

  guidance: { title: "Guidance", text: "You can add 1d4 to one ability check; then it ends.", check: { say: "you can add 1d4 to one check, and then it ends" } },
  resistance: { title: "Resistance", text: "You can add 1d4 to one saving throw; then it ends.", save: { say: "you can add 1d4 to one save, and then it ends" } },
  "bardic inspiration": {
    title: "Bardic Inspiration",
    text: "You can add your Bardic Inspiration die to one attack, check or save.",
    attack: { say: "you can add your die to one roll" },
    check: { say: "you can add your die to one roll" },
    save: { say: "you can add your die to one roll" },
  },
  hex: {
    title: "Hex",
    text: "The caster's hits deal you 1d6 more necrotic damage, and you have disadvantage on checks with the ability they chose.",
    check: { say: "disadvantage if it's the ability chosen for Hex" },
  },
  "compelled duel": {
    title: "Compelled Duel",
    text: "Disadvantage on attacks against anyone but the caster.",
    attack: { say: "disadvantage against anyone but the caster" },
  },
  "divine favor": { title: "Divine Favor", text: "Your weapon hits deal 1d4 more radiant damage.", attack: { say: "+1d4 radiant damage on a weapon hit" } },
  "enlarge reduce": {
    title: "Enlarge/Reduce",
    text: "Enlarged: advantage on Strength checks and saves, +1d4 weapon damage. Reduced: disadvantage on them, −1d4 weapon damage.",
    attack: { say: "1d4 more weapon damage if enlarged, 1d4 less if reduced" },
    check: { say: "advantage if enlarged, disadvantage if reduced", abilities: ["strength"] },
    save: { say: "advantage if enlarged, disadvantage if reduced", abilities: ["strength"] },
  },
  heroism: { title: "Heroism", text: "You can't be frightened, and you gain temporary hit points at the start of each of your turns." },
  "faerie fire": { title: "Faerie Fire", text: "Attacks against you have advantage, and you can't be invisible." },
  blur: { title: "Blur", text: "Attacks against you have disadvantage." },
  "mirror image": { title: "Mirror Image", text: "Attacks may hit one of your three duplicates instead." },
  sanctuary: { title: "Sanctuary", text: "Whoever attacks you must first make a Wisdom save. It ends if you attack or cast at an enemy." },
  "hunters mark": { title: "Hunter's Mark", text: "The caster's weapon hits deal you 1d6 more damage." },
  fly: { title: "Fly", text: "A flying speed of 60 feet." },
};

/** Other names for the same thing, mostly Condition Markers' pictures. */
const ALIASES: Record<string, string> = {
  blessed: "bless",
  baned: "bane",
  hasted: "haste",
  hastened: "haste",
  slowed: "slow",
  dodging: "dodge",
  raging: "rage",
  hexed: "hex",
  inspired: "bardic inspiration",
  highlighted: "faerie fire",
  outlined: "faerie fire",
  exhausted: "exhaustion",
  flying: "fly",
  guided: "guidance",
  shielded: "shield",
  reckless: "reckless attack",
  asleep: "unconscious",
  sleeping: "unconscious",
};

/** One name for each thing, however it's written. */
export function situationKey(name: string): string {
  const key = name
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return ALIASES[key] ?? key;
}

function ruleOf(name: string): Rule | undefined {
  const key = situationKey(name);
  return Object.prototype.hasOwnProperty.call(RULES, key) ? RULES[key] : undefined;
}

/** What an effect or condition does to whoever it's on, in a sentence or two; undefined if it isn't known here. */
export function situationText(name: string): string | undefined {
  return ruleOf(name)?.text;
}

/** Whether it changes numbers here (rolls, AC, speed), rather than only being said. */
export function changesNumbers(name: string): boolean {
  const r = ruleOf(name);
  if (!r) return false;
  const counts = (m: Mod | undefined) => !!m && (m.adv !== undefined || m.die !== undefined || m.bonus !== undefined || !!m.fail);
  return r.ac !== undefined || r.acFrom !== undefined || r.acLeast !== undefined || r.speed !== undefined || r.feet !== undefined || counts(r.attack) || counts(r.check) || counts(r.save);
}

/** The rules at work, each once: two Blesses still add one die. */
function rulesOn(s: Situation | undefined): Rule[] {
  const seen = new Set<Rule>();
  for (const name of s ?? []) {
    const r = ruleOf(name);
    if (r) seen.add(r);
  }
  return [...seen];
}

export interface D20Mods {
  /** Names of what gives advantage and what gives disadvantage. */
  gives: string[];
  takes: string[];
  dice: ExtraDie[];
  bonus: { name: string; value: number }[];
  /** Names of what makes it fail. */
  fails: string[];
  says: { name: string; text: string }[];
}

/** What a situation does to one d20 roll. `ability` is the full name ("dexterity"), or "death" for a death save. */
export function d20Mods(s: Situation | undefined, roll: { kind: D20Kind; ability?: string }): D20Mods {
  const out: D20Mods = { gives: [], takes: [], dice: [], bonus: [], fails: [], says: [] };
  for (const r of rulesOn(s)) {
    const m = r[roll.kind];
    if (!m) continue;
    if (m.abilities && !(roll.ability && m.abilities.includes(roll.ability))) continue;
    if (m.adv === 1) out.gives.push(r.title);
    if (m.adv === -1) out.takes.push(r.title);
    if (m.die) out.dice.push({ name: r.title, size: Math.abs(m.die), sign: m.die < 0 ? -1 : 1 });
    if (m.bonus) out.bonus.push({ name: r.title, value: m.bonus });
    if (m.fail) out.fails.push(r.title);
    if (m.say) out.says.push({ name: r.title, text: m.say });
  }
  return out;
}

export function noMods(): D20Mods {
  return { gives: [], takes: [], dice: [], bonus: [], fails: [], says: [] };
}

/** Advantage and disadvantage together, however many of each: they cancel out. */
export function combineAdvantage(own: Advantage, mods: D20Mods): Advantage {
  const adv = own === 1 || mods.gives.length > 0;
  const dis = own === -1 || mods.takes.length > 0;
  return adv === dis ? 0 : adv ? 1 : -1;
}

const names = (list: string[]) => (list.length < 2 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`);

/** The same mods under another name for some of them (an effect only the GM knows of). */
export function renameMods(mods: D20Mods, rename: (name: string) => string): D20Mods {
  const named = <T extends { name: string }>(list: T[]) => list.map((x) => ({ ...x, name: rename(x.name) }));
  return {
    gives: mods.gives.map(rename),
    takes: mods.takes.map(rename),
    fails: mods.fails.map(rename),
    dice: named(mods.dice),
    bonus: named(mods.bonus),
    says: named(mods.says),
  };
}

/** The sentence for a roll that fails outright. */
export function failNote(mods: D20Mods, kind: D20Kind): string | undefined {
  return mods.fails.length ? `${mods.fails.join(" and ")}: this ${kind} fails, whatever the dice say.` : undefined;
}

/**
 * What the situation did to a roll, for its card: "Bless: +1d4. Poisoned:
 * disadvantage." `own` is the sheet's own advantage, `used` what was rolled.
 */
export function describeMods(mods: D20Mods, own: Advantage, used: Advantage): string | undefined {
  const parts: string[] = [];
  for (const d of mods.dice) parts.push(`${d.name}: ${d.sign < 0 ? "−" : "+"}1d${d.size}`);
  for (const b of mods.bonus) parts.push(`${b.name}: ${b.value < 0 ? "−" : "+"}${Math.abs(b.value)}`);
  const due = combineAdvantage(own, mods);
  const { gives, takes } = mods;
  if (gives.length || takes.length) {
    if (used !== due) {
      // The player picked something else for this roll
      const would = [gives.length ? `${names(gives)}: advantage` : "", takes.length ? `${names(takes)}: disadvantage` : ""].filter(Boolean).join(", ");
      parts.push(`${used === 1 ? "Advantage" : "Disadvantage"} as chosen (${would})`);
    } else {
      // The sheet's own, when the fight is against it
      if (due === 0 && own === 1 && !gives.length) parts.push("The sheet: advantage");
      if (due === 0 && own === -1 && !takes.length) parts.push("The sheet: disadvantage");
      if (gives.length) parts.push(`${names(gives)}: advantage`);
      if (takes.length) parts.push(`${names(takes)}: disadvantage`);
      if (due === 0) parts.push("They cancel out");
    }
  }
  const text = parts.map((p) => `${p}.`).join(" ");
  const said = mods.says.map((x) => `${x.name}: ${x.text}.`).join(" ");
  return [text, said].filter(Boolean).join(" ") || undefined;
}

export interface Adjusted {
  value: number;
  /** "Haste +2", "Shield of Faith +2" */
  because: string[];
}

const feet = (n: number) => (n < 0 ? `−${Math.abs(n)}` : `+${n}`);

/** Armor Class with everything on them counted in. */
export function acWith(s: Situation | undefined, base: number, dexMod?: number): Adjusted {
  let value = base;
  const because: string[] = [];
  const rules = rulesOn(s);
  for (const r of rules) {
    if (r.acFrom === undefined || dexMod === undefined) continue;
    const from = r.acFrom + dexMod;
    if (from > value) {
      because.push(`${r.title}: ${r.acFrom} ${dexMod < 0 ? "−" : "+"} ${Math.abs(dexMod)}`);
      value = from;
    }
  }
  for (const r of rules) {
    if (!r.ac) continue;
    value += r.ac;
    because.push(`${r.title} ${feet(r.ac)}`);
  }
  for (const r of rules) {
    if (r.acLeast === undefined || r.acLeast <= value) continue;
    value = r.acLeast;
    because.push(`${r.title}: at least ${r.acLeast}`);
  }
  return { value, because };
}

/** Speed with everything on them counted in. */
export function speedWith(s: Situation | undefined, base: number): Adjusted {
  const rules = rulesOn(s);
  const because: string[] = [];
  let value = base;
  for (const r of rules) {
    if (!r.feet) continue;
    value += r.feet;
    because.push(`${r.title} ${feet(r.feet)}`);
  }
  for (const r of rules) {
    if (r.speed === undefined || r.speed === 0) continue;
    value = Math.floor(value * r.speed);
    because.push(`${r.title}: ${r.speed === 2 ? "doubled" : r.speed === 0.5 ? "halved" : `×${r.speed}`}`);
  }
  const held = rules.filter((r) => r.speed === 0);
  if (held.length) return { value: 0, because: held.map((r) => `${r.title}: can't move`) };
  return { value: Math.max(0, value), because };
}

/**
 * The names in `on` that a sheet already counts: DiceCloud's own Haste on
 * the character has its +2 AC in the numbers, so the fight's Haste mustn't
 * add another.
 */
export function withoutThose(on: Situation, counted: readonly string[]): string[] {
  const skip = new Set(counted.map(situationKey));
  return on.filter((n) => !skip.has(situationKey(n)));
}

/** Each thing once, keeping the first spelling. */
export function uniqueSituation(on: Situation): string[] {
  const seen = new Set<string>();
  return on.filter((n) => {
    const k = situationKey(n);
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
