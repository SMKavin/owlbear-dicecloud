/**
 * The effects library: everything in the 2014 rules that can be on a
 * creature for a while (conditions, spells, class features, potions, cover)
 * and what each does to its rolls, damage, Armor Class, speed and so on.
 *
 * What's always true is counted by the sheet and the turn order (Bless adds
 * its 1d4). What the player decides on is offered as a button after the roll
 * (Guidance, Bardic Inspiration). What depends on things the sheet can't
 * know is said beside the roll.
 */

export type Ability = "strength" | "dexterity" | "constitution" | "intelligence" | "wisdom" | "charisma";

export const ABILITIES: readonly Ability[] = ["strength", "dexterity", "constitution", "intelligence", "wisdom", "charisma"];

export type Many<T> = T | readonly T[];

/** What an effect is told about itself when it's put on someone. */
export interface Params {
  /** The choice made: "Fire", "Strength", "2" for exhaustion. Empty when it has none. */
  pick: string;
  /** The level it's cast at. */
  level: number;
  /** The number it asked for: the caster's spellcasting modifier, a proficiency bonus, temporary hit points rolled. */
  num: number;
}

/** What tells one attack from another. All that's listed has to be true. */
export type AttackKind = "weapon" | "spell" | "melee" | "ranged" | "unarmed" | Ability;

/** What it does to one kind of d20 roll. */
export interface RollMod {
  adv?: 1 | -1;
  /** 4 adds 1d4, -4 takes 1d4 off. */
  die?: number;
  /** How many of those dice (one, if it doesn't say). */
  dice?: number;
  bonus?: number;
  /** It fails, whatever it comes to. */
  fail?: boolean;
  /** A d20 that shows less than this counts as this (Glibness: 15). */
  least?: number;
  /** Checks and saves: only with these abilities ("dexterity", "death"), skills ("stealth"), for "initiative", or to keep "concentration". */
  of?: readonly string[];
  /** Attacks: only this kind. */
  by?: readonly AttackKind[];
  /** The player decides, before or after the roll: a button on its card. */
  offer?: boolean;
  /** Good for one roll: it ends when it's used. */
  once?: boolean;
  /** Not counted: said beside the roll. */
  say?: string;
}

/** What it does to the damage of an attack that hits. */
export interface DamageMod {
  /** "1d4", "2d6", "-1d4". A critical hit doubles the dice. */
  dice?: string;
  bonus?: number;
  /** "radiant"; without one it's the attack's own type. */
  type?: string;
  /** Which attacks (weapon attacks, if it doesn't say). */
  by?: readonly AttackKind[];
  /** A button on the card: it's only against one creature, or once a turn. */
  offer?: boolean;
  /** Good for one hit: it ends when it's used (a smite). */
  once?: boolean;
  /** The attack deals half its damage. */
  half?: boolean;
  /** When it counts: "against the target". */
  when?: string;
}

/** What happens at the start or the end of its turns. */
export interface TurnMod {
  at: "start" | "end";
  damage?: string;
  type?: string;
  heal?: string | number;
  /** Temporary hit points. */
  temp?: string | number;
  save?: Ability;
  /** A successful save halves the damage; otherwise it avoids it. */
  half?: boolean;
  /** A successful save ends the effect, too. */
  ends?: boolean;
  say?: string;
}

/** What someone with it can't do. */
export type Cannot = "act" | "react" | "move" | "speak" | "cast" | "attack" | "concentrate" | "heal" | "see" | "hear";

/** Everything an effect can do to whoever it's on. */
export interface Fx {
  attack?: Many<RollMod>;
  check?: Many<RollMod>;
  save?: Many<RollMod>;
  damage?: Many<DamageMod>;
  /** Attack rolls against it; `once`: only the next one. */
  hitBy?: Many<{ adv: 1 | -1; when?: string; once?: boolean }>;
  ac?: number;
  /** AC is this plus Dexterity, if that's better (Mage Armor). */
  acFrom?: number;
  /** AC is at least this (Barkskin). */
  acLeast?: number;
  /** Speed: 0 can't move, 0.5 halved, 2 doubled. */
  speed?: number;
  /** Feet added to speed. */
  feet?: number;
  /** Speed is this at most. */
  speedMost?: number;
  /** Magic and difficult terrain can't slow it down (Freedom of Movement). */
  free?: boolean;
  /** Other ways to move, in feet; "speed": as fast as it walks. */
  fly?: number | "speed";
  swim?: number | "speed";
  climb?: number | "speed";
  burrow?: number | "speed";
  /** Damage types; "all"; with "*" only from nonmagical attacks ("slashing*"). */
  resist?: readonly string[];
  immune?: readonly string[];
  weak?: readonly string[];
  /** Conditions it can't have ("frightened"). */
  cantBe?: readonly string[];
  /** Added to (or taken off) maximum hit points. */
  maxHp?: number;
  /** Maximum hit points times this. */
  maxHpTimes?: number;
  /** Temporary hit points it gives when it starts. */
  temp?: string | number;
  /** Hit points it gives back when it starts. */
  heals?: number;
  /** Ability scores become this, if they're lower. */
  scoreLeast?: Partial<Record<Ability, number>>;
  /** Ability scores become this. */
  scoreTo?: Partial<Record<Ability, number>>;
  /** Added to (or taken off) ability scores. */
  scoreAdd?: Partial<Record<Ability, number>>;
  turn?: Many<TurnMod>;
  senses?: readonly string[];
  cant?: readonly Cannot[];
}

/** A save (or a check) that ends it. */
export interface Again {
  save?: Ability;
  /** A check instead ("strength"), against the same DC. */
  check?: Ability;
  /** At the start or the end of each of its turns, as an action, or when it's hurt. */
  at: "start" | "end" | "action" | "hurt";
  /** One isn't enough: three successes (Flesh to Stone). */
  times?: number;
  /** And each time it's hurt, with advantage (Tasha's Hideous Laughter). */
  hurt?: boolean;
  /** This many failures settle it: no more saves... */
  fails?: number;
  /** ...and it has this condition instead ("petrified"). */
  worse?: string;
}

/** Damage or healing it deals when it's cast. */
export interface Hit {
  /** "8d6"; "1d8+num" adds the caster's modifier. */
  dice: string;
  type?: string;
  heal?: boolean;
  /** Added for each slot level above its own ("1d6"). */
  up?: string;
  /** Every this many slot levels (Spiritual Weapon: 2). */
  every?: number;
  /** A cantrip: its dice grow at levels 5, 11 and 17. */
  cantrip?: boolean;
  /** Several of them, each with its own roll: rays, beams, darts. */
  times?: number;
  timesUp?: number;
  attack?: "melee" | "ranged";
  save?: Ability;
  /** Half damage on a successful save. */
  half?: boolean;
  /** What the dice are, if not damage ("hit points of creatures"). */
  what?: string;
  /** A second kind of damage that comes with it: Flame Strike's radiant. */
  and?: Hit;
  /** Not magic: a dragon's wing. */
  plain?: boolean;
}

/**
 * What can end an effect before its time: it attacks, it casts a spell (or
 * only one that harms), it's hurt, its temporary hit points are gone, it
 * drops to 0 hit points, or it takes a long rest.
 */
export type Ending = "attack" | "cast" | "harm" | "hurt" | "temp" | "down" | "rest";

export type EffectKind = "condition" | "situation" | "spell" | "feature" | "item";

export interface EffectDef {
  name: string;
  kind: EffectKind;
  /** Other names for the same thing: the free rules' ("Acid Arrow"), a marker's ("Blessed"). */
  also?: readonly string[];
  /** Where it's from: "Barbarian", "Potion", "Combat". */
  from?: string;
  /** A spell's level; 0 is a cantrip. */
  lv?: number;
  /** How long it lasts, in rounds; undefined: until it's removed. 0: it's over at once. */
  rounds?: number | ((p: Params) => number | undefined);
  conc?: boolean | ((p: Params) => boolean);
  /** Who it's for: whoever does it, others who want it, enemies, or a place or thing (nobody). */
  on: "self" | "ally" | "foe" | "any" | "none";
  /** How many creatures; undefined: everyone in its area. */
  most?: number | ((level: number) => number);
  /** Choices to make ("Fire", "Cold"), and what to call them. */
  picks?: readonly string[];
  pickName?: string;
  /** A choice that goes by the level in a class: the first one from the first of these levels, and so on. */
  pickAt?: { of: string; levels: readonly number[] };
  /** A choice's own name stands for the whole ("Bull's Strength"). */
  pickIsName?: boolean;
  /** Casting it with a higher slot changes what it does (or how long, or on how many). */
  scales?: boolean;
  /**
   * A number it needs, in words ("Charisma modifier"), and where it comes
   * from: "charisma", "5 + 2 * cleric", "1d10 + warlock" (rolled), "spell" (the
   * spellcasting modifier), "damage" (what the spell just dealt).
   */
  num?: string;
  numFrom?: string;
  /** Whose sheet it's from, when it isn't the caster's: Skill Empowerment doubles its target's proficiency bonus. */
  numOf?: "target";
  /** What to start that number at, if no sheet says. */
  numDefault?: number;
  /** The save that avoids it. */
  save?: Ability | ((p: Params) => Ability | undefined);
  /** It takes a hit. */
  attack?: "melee" | "ranged" | "weapon";
  again?: Again | ((p: Params) => Again | undefined);
  /** Conditions it gives. */
  conds?: readonly string[] | ((p: Params) => readonly string[]);
  /** Condition Markers' pictures for it. */
  marks?: readonly string[] | ((p: Params) => readonly string[]);
  /** Whose turns count it down: the one's it's from (default), or each target's. */
  countOn?: "source" | "target";
  /** Counted at the start (default) or the end of those turns. */
  when?: "start" | "end";
  /** The DC, when it's always the same (a net, a poison). */
  dc?: number;
  /** What ends it early. */
  ends?: readonly Ending[] | ((p: Params) => readonly Ending[]);
  /** Damage wakes it: it's no longer unconscious, and the rest stays. */
  wakes?: boolean;
  /** The same as another entry, for not adding up: a potion of speed is Haste. */
  as?: string;
  /** Only the best of these counts: "cover". */
  group?: string;
  /** Does nothing while it's incapacitated or can't move (Dodge). */
  needsFeet?: boolean;
  /** What it does, beyond the numbers. */
  note?: string | ((p: Params) => string);
  fx?: Fx | ((p: Params) => Fx);
  /** What it does for the one it's from, while it's on someone else (Hex: +1d6). */
  mine?: Fx | ((p: Params) => Fx);
  hit?: Hit | ((p: Params) => Hit | undefined);
  /** What follows when it ends (Haste's lethargy): the name of another. */
  after?: string;
  /** What it leaves on whoever it's used on (a smite's fire): the name of another. */
  then?: string;
}

/** One thing on someone: which one, and what it was told. */
export interface Active {
  name: string;
  pick?: string;
  level?: number;
  num?: number;
  /** This one's side of an effect it has on others (Hex's extra damage). */
  mine?: boolean;
  /** Who it's on, for that ("Goblin 2"). */
  onto?: string;
  /** Conditions it gives here, if not the usual ones. */
  conds?: readonly string[];
  /** What it does here, for one somebody made up themselves. */
  own?: Fx;
  /** The save that ends it here, if the library has none for it: a ghast's poison, frightened by a dragon. */
  again?: Again;
  /** The effect's id, to end it when it's used up. */
  id?: string;
}
