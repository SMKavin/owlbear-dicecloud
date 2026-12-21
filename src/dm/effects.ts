/**
 * Ready-made effects for the turn order: common spells and features with
 * how long they last, whether they need concentration, the conditions they
 * give, and the Condition Markers picture that shows them on the map.
 * Durations are in rounds (1 minute = 10 rounds).
 */
import type { TurnPoint } from "./combat";

export interface EffectPreset {
  name: string;
  /** Rounds it lasts; undefined: until removed. */
  rounds?: number;
  concentration?: boolean;
  /** 5e conditions the targets have while it lasts. */
  conditions?: string[];
  /** Condition Markers pictures for the targets ("Blessed"). */
  markers?: string[];
  /** Whose turns count it down: the source's (default) or each target's own. */
  countOn?: "source" | "target";
  /** Counted at the start (default) or the end of those turns. */
  when?: TurnPoint;
  /** Remind the DM each time it's counted (a save to roll). */
  remind?: boolean;
  /** What it does, in a line. */
  note?: string;
  /** Usually cast on the caster alone. */
  self?: boolean;
  /** For search: other names ("Concentration", "Faerie"). */
  keywords?: string;
}

const MIN = 10;
const TEN_MIN = 100;
const HOUR = 600;
const EIGHT_HOURS = 4800;

export const EFFECT_PRESETS: EffectPreset[] = [
  { name: "Bless", rounds: MIN, concentration: true, markers: ["Blessed"], note: "Adds 1d4 to attack rolls and saving throws." },
  { name: "Bane", rounds: MIN, concentration: true, markers: ["Baned"], note: "Subtracts 1d4 from attack rolls and saving throws." },
  { name: "Banishment", rounds: MIN, concentration: true, conditions: ["incapacitated"], note: "Banished to another plane while it lasts." },
  { name: "Bardic Inspiration", rounds: TEN_MIN, markers: ["Inspired"], note: "One Bardic Inspiration die to add to a check, attack or save." },
  { name: "Blindness/Deafness", rounds: MIN, conditions: ["blinded"], countOn: "target", when: "end", remind: true, note: "Constitution save at the end of each of its turns ends it." },
  { name: "Blink", rounds: MIN, markers: ["Blink"], self: true, note: "Roll a d20 at the end of each turn: 11+ vanishes to the Ethereal Plane." },
  { name: "Blur", rounds: MIN, concentration: true, markers: ["Blur"], self: true, note: "Attacks against it have disadvantage." },
  { name: "Command", rounds: 1, countOn: "target", when: "end", note: "Follows a one-word command on its next turn." },
  { name: "Compelled Duel", rounds: MIN, concentration: true, markers: ["Compelled Duel"], note: "Disadvantage on attacks against anyone but the caster." },
  { name: "Confusion", rounds: MIN, concentration: true, markers: ["Confused"], countOn: "target", when: "end", remind: true, note: "Rolls a d10 for what it does; Wisdom save at the end of each of its turns." },
  { name: "Darkness", rounds: TEN_MIN, concentration: true, note: "Magical darkness in a 15-foot sphere." },
  { name: "Divine Favor", rounds: MIN, concentration: true, markers: ["Divine Favor"], self: true, note: "Weapon hits deal an extra 1d4 radiant damage." },
  { name: "Dodge", rounds: 1, markers: ["Dodge"], self: true, note: "Attacks against it have disadvantage; advantage on Dexterity saves." },
  { name: "Enlarge/Reduce", rounds: MIN, concentration: true, note: "Size, Strength checks and weapon damage change." },
  { name: "Entangle", rounds: MIN, concentration: true, conditions: ["restrained"], note: "A Strength check as an action breaks free." },
  { name: "Faerie Fire", rounds: MIN, concentration: true, markers: ["Highlighted"], note: "Attacks against it have advantage; it can't be invisible.", keywords: "outlined" },
  { name: "Fear", rounds: MIN, concentration: true, conditions: ["frightened"], countOn: "target", when: "end", remind: true, note: "Wisdom save at the end of each of its turns, if it can't see the caster." },
  { name: "Fly", rounds: TEN_MIN, concentration: true, markers: ["Flying"], note: "Flying speed of 60 feet." },
  { name: "Greater Invisibility", rounds: MIN, concentration: true, conditions: ["invisible"], note: "Stays invisible when it attacks or casts." },
  { name: "Guidance", rounds: MIN, concentration: true, note: "Adds 1d4 to one ability check." },
  { name: "Haste", rounds: MIN, concentration: true, markers: ["Hastened"], note: "+2 AC, advantage on Dexterity saves, doubled speed, an extra action. Can't move or act for a turn when it ends." },
  { name: "Heroism", rounds: MIN, concentration: true, note: "Immune to being frightened; temporary HP at the start of each of its turns." },
  { name: "Hex", rounds: HOUR, concentration: true, markers: ["Hexed"], note: "The caster's hits deal an extra 1d6 necrotic; disadvantage on checks with one ability." },
  { name: "Hold Monster", rounds: MIN, concentration: true, conditions: ["paralyzed"], countOn: "target", when: "end", remind: true, note: "Wisdom save at the end of each of its turns ends it." },
  { name: "Hold Person", rounds: MIN, concentration: true, conditions: ["paralyzed"], countOn: "target", when: "end", remind: true, note: "Wisdom save at the end of each of its turns ends it." },
  { name: "Hunter's Mark", rounds: HOUR, concentration: true, markers: ["Hunters Mark"], note: "The caster's weapon hits deal an extra 1d6 damage." },
  { name: "Hypnotic Pattern", rounds: MIN, concentration: true, conditions: ["charmed", "incapacitated"], note: "Speed 0. Ends if it takes damage or someone shakes it awake." },
  { name: "Invisibility", rounds: HOUR, concentration: true, conditions: ["invisible"], note: "Ends when it attacks or casts a spell." },
  { name: "Mage Armor", rounds: EIGHT_HOURS, markers: ["Mage Armor"], note: "Base AC 13 + Dexterity modifier." },
  { name: "Mirror Image", rounds: MIN, markers: ["Mirror Image"], self: true, note: "Three illusory duplicates." },
  { name: "Polymorph", rounds: HOUR, concentration: true, note: "Turned into a beast; reverts at 0 HP." },
  { name: "Protection from Evil and Good", rounds: TEN_MIN, concentration: true, note: "Aberrations, celestials, elementals, fey, fiends and undead have disadvantage to attack it." },
  { name: "Rage", rounds: MIN, markers: ["Raging"], self: true, note: "Advantage on Strength checks and saves, extra damage, resistance to bludgeoning, piercing and slashing." },
  { name: "Ready an action", markers: ["Holding Action"], self: true, note: "Acts when its trigger happens.", keywords: "holding readied" },
  { name: "Sanctuary", rounds: MIN, markers: ["Sanctuary"], note: "Attackers must make a Wisdom save or choose another target." },
  { name: "Shield", rounds: 1, self: true, note: "+5 AC until the start of its next turn." },
  { name: "Shield of Faith", rounds: TEN_MIN, concentration: true, markers: ["Shield of Faith"], note: "+2 AC." },
  { name: "Silence", rounds: TEN_MIN, concentration: true, note: "No sound in a 20-foot sphere; no verbal spells there." },
  { name: "Sleep", rounds: MIN, conditions: ["unconscious"], note: "Wakes if it takes damage or someone wakes it." },
  { name: "Slow", rounds: MIN, concentration: true, countOn: "target", when: "end", remind: true, note: "−2 AC and Dexterity saves, half speed, no reactions. Wisdom save at the end of each of its turns." },
  { name: "Spirit Guardians", rounds: TEN_MIN, concentration: true, markers: ["Spirit Guardians"], self: true, note: "Enemies that start their turn within 15 feet take damage (Wisdom save for half)." },
  { name: "Spiritual Weapon", rounds: MIN, self: true, note: "A bonus action moves it and attacks again." },
  { name: "Stunned until the end of its next turn", rounds: 1, conditions: ["stunned"], countOn: "target", when: "end", note: "From Stunning Strike or similar.", keywords: "stunning strike" },
  { name: "Tasha's Hideous Laughter", rounds: MIN, concentration: true, conditions: ["prone", "incapacitated"], countOn: "target", when: "end", remind: true, note: "Wisdom save at the end of each of its turns ends it." },
  { name: "Warding Bond", rounds: HOUR, markers: ["Warding Bond"], note: "+1 AC and saves, resistance to all damage; the caster takes the same damage." },
  { name: "Web", rounds: HOUR, concentration: true, conditions: ["restrained"], note: "A Strength check as an action breaks free." },
];

function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Presets matching a search, best first (name starts with it, then contains it, then keywords). */
export function searchPresets(query: string, list: readonly EffectPreset[] = EFFECT_PRESETS): EffectPreset[] {
  const q = norm(query);
  if (!q) return [...list];
  const scored: { p: EffectPreset; score: number }[] = [];
  for (const p of list) {
    const name = norm(p.name);
    const keys = norm(`${p.keywords ?? ""} ${(p.conditions ?? []).join(" ")} ${(p.markers ?? []).join(" ")}`);
    let score = -1;
    if (name === q) score = 0;
    else if (name.startsWith(q)) score = 1;
    else if (name.split(" ").some((w) => w.startsWith(q))) score = 2;
    else if (name.includes(q)) score = 3;
    else if (keys.includes(q)) score = 4;
    if (score >= 0) scored.push({ p, score });
  }
  return scored.sort((a, b) => a.score - b.score || a.p.name.localeCompare(b.p.name)).map((x) => x.p);
}

export function findPreset(name: string | undefined): EffectPreset | undefined {
  if (!name) return undefined;
  const n = norm(name);
  return EFFECT_PRESETS.find((p) => norm(p.name) === n);
}
