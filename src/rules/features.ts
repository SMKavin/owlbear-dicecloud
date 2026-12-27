/** What class features, feats and races put on someone for a while. */
import type { EffectDef, Fx } from "./types";
import { BPS, CHA, CON, DAMAGE_TYPES, DEX, HOUR, INT, LASTS, MIN, NEXT_END, PLAIN, ROUND, STR, TEN, WIS, adv, advBy, byAction, cure, die, dis, eachEnd, feature, plus, say } from "./build";
import { SKILL_NAMES } from "./spells-more";

export const low = (s: string) => s.toLowerCase();
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** "d8" → 8 */
export const sides = (pick: string, otherwise = 6) => Number(pick.replace(/\D/g, "")) || otherwise;
export const RAGE: Fx = { check: adv(STR), save: adv(STR), cant: ["cast", "concentrate"] };
export const rageHit = (pick: string) => ({ bonus: sides(pick, 2), by: ["weapon", "melee", STR] as const });
/** The player adds a die to one roll of any kind. */
export const oneDie = (size: number, count = 1): Fx => ({ attack: { die: size, dice: count, offer: true, once: true }, check: { die: size, dice: count, offer: true, once: true }, save: { die: size, dice: count, offer: true, once: true } });
const oneAdvantage: Fx = { attack: { adv: 1, offer: true, once: true }, check: { adv: 1, offer: true, once: true }, save: { adv: 1, offer: true, once: true } };
/** "A minimum of +1". */
export const least1 = (n: number) => Math.max(1, n);
const TYPES = DAMAGE_TYPES.map(cap);

export const FEATURE_DEFS: EffectDef[] = [
  // Barbarian
  feature("Rage", "Barbarian", MIN, "self", { also: ["Raging"], marks: ["Raging"], picks: ["+2", "+3", "+4"], pickName: "Damage", pickAt: { of: "barbarian", levels: [1, 9, 16] }, ends: ["down"], fx: (p) => ({ ...RAGE, damage: rageHit(p.pick), resist: BPS }), note: "Ends early if its turn ends and it hasn't attacked an enemy or taken damage since its last turn, or if it's knocked unconscious." }),
  feature("Bear Totem Rage", "Barbarian (Totem Warrior)", MIN, "self", { as: "Rage", marks: ["Raging"], picks: ["+2", "+3", "+4"], pickName: "Damage", pickAt: { of: "barbarian", levels: [1, 9, 16] }, ends: ["down"], fx: (p) => ({ ...RAGE, damage: rageHit(p.pick), resist: ["all but psychic"] }), note: "Ends early if its turn ends and it hasn't attacked an enemy or taken damage since its last turn, or if it's knocked unconscious." }),
  feature("Frenzy", "Barbarian (Berserker)", MIN, "self", { ends: ["down"], note: "A bonus action each turn makes one melee weapon attack. When the rage ends it gains a level of exhaustion.", after: "Exhaustion" }),
  feature("Reckless Attack", "Barbarian", ROUND, "self", { also: ["Reckless"], fx: { attack: advBy("weapon", "melee", STR), hitBy: { adv: 1 } }, note: "Its own advantage is for this turn; attackers have theirs until its next turn." }),
  feature("Wolf Totem Spirit", "Barbarian (Totem Warrior)", MIN, "ally", { fx: { attack: say("advantage on melee attacks against enemies within 5 feet of the barbarian") }, note: "While the barbarian rages." }),
  feature("Ancestral Protectors", "Barbarian (Ancestral Guardian)", ROUND, "foe", { most: 1, marks: ["Ancestral Protectors"], fx: { attack: say("disadvantage against anyone but the barbarian") }, note: "Anyone else it hits resists the damage." }),
  feature("Divine Fury", "Barbarian (Zealot)", MIN, "self", { num: "Half its barbarian level", numFrom: "barbarian / 2", numDefault: 3, picks: ["Radiant", "Necrotic"], pickName: "Damage", ends: ["down"], fx: (p) => ({ damage: { dice: "1d6", bonus: p.num, type: low(p.pick || "Radiant"), offer: true, when: "on the first weapon hit each turn" } }), note: "While raging." }),
  feature("Zealous Presence", "Barbarian (Zealot)", ROUND, "ally", { most: 10, fx: { attack: adv(), save: adv() } }),

  // Bard
  feature("Bardic Inspiration", "Bard", TEN, "ally", { most: 1, also: ["Inspired"], marks: ["Inspired"], picks: ["d6", "d8", "d10", "d12"], pickName: "Die", pickAt: { of: "bard", levels: [1, 5, 10, 15] }, fx: (p) => oneDie(sides(p.pick)), note: "After the roll, before it's known whether it succeeds." }),
  feature("Countercharm", "Bard", NEXT_END, "ally", { when: "end", fx: { save: say("advantage against being frightened or charmed") }, note: "Within 30 feet of the bard, if it can hear them." }),
  feature("Cutting Words", "Bard (Lore)", ROUND, "foe", { most: 1, picks: ["d6", "d8", "d10", "d12"], pickName: "Die", pickAt: { of: "bard", levels: [1, 5, 10, 15] }, fx: (p) => ({ attack: { die: -sides(p.pick), once: true }, check: { die: -sides(p.pick), once: true } }), note: "Or taken off a damage roll. Not if it can't hear the bard or can't be charmed." }),
  feature("Defensive Flourish", "Bard (Swords)", ROUND, "self", { num: "Rolled on the die", numFrom: "1d6", numDefault: 4, fx: (p) => ({ ac: p.num }) }),
  feature("Enthralling Performance", "Bard (Glamour)", HOUR, "foe", { save: WIS, conds: ["charmed"], ends: ["hurt"] }),
  feature("Mantle of Inspiration", "Bard (Glamour)", LASTS, "ally", { picks: ["5", "8", "11", "14"], pickName: "Temporary HP", pickAt: { of: "bard", levels: [1, 5, 10, 15] }, fx: (p) => ({ temp: Number(p.pick) || 5 }), note: "A reaction moves it up to its speed without provoking opportunity attacks." }),
  feature("Unsettling Words", "Bard (Eloquence)", ROUND, "foe", { most: 1, picks: ["d6", "d8", "d10", "d12"], pickName: "Die", pickAt: { of: "bard", levels: [1, 5, 10, 15] }, fx: (p) => ({ save: { die: -sides(p.pick), once: true } }) }),
  feature("Words of Terror", "Bard (Whispers)", HOUR, "foe", { most: 1, save: WIS, conds: ["frightened"], ends: ["hurt"] }),

  // Cleric
  feature("Turned", "Cleric", MIN, "foe", { also: ["Turn Undead", "Turn the Unholy", "Turn the Faithless", "Arcane Abjuration", "Abjure the Extraplanar"], save: WIS, ends: ["hurt"], fx: { cant: ["react"] }, note: "Must move as far away as it can, and can't willingly come within 30 feet. It can only Dash or try to escape something that keeps it from moving (or Dodge, if there's nowhere to go)." }),
  feature("Guided Strike", "Cleric (War)", ROUND, "self", { when: "end", fx: { attack: { bonus: 10, offer: true, once: true } }, note: "After the roll, before it's known whether it hits." }),
  feature("War God's Blessing", "Cleric (War)", ROUND, "ally", { most: 1, fx: { attack: { bonus: 10, offer: true, once: true } }, note: "A reaction, after the roll, before it's known whether it hits." }),
  feature("Warding Flare", "Cleric (Light)", ROUND, "foe", { most: 1, fx: { attack: { adv: -1, once: true } }, note: "A reaction to an attack. Not if it can't be blinded." }),
  feature("Blessing of the Trickster", "Cleric (Trickery)", HOUR, "ally", { most: 1, fx: { check: adv("stealth") } }),
  feature("Invoke Duplicity", "Cleric (Trickery)", MIN, "self", { conc: true, fx: { attack: { adv: 1, offer: true, say: "if it and its illusion are both within 5 feet of the target" } }, note: "A bonus action moves the illusion 30 feet. Spells can be cast from its space." }),
  feature("Cloak of Shadows", "Cleric (Trickery), Monk (Shadow)", NEXT_END, "self", { when: "end", conds: ["invisible"], ends: ["attack", "cast"] }),
  feature("Corona of Light", "Cleric (Light)", MIN, "foe", { fx: { save: say("disadvantage against spells that deal fire or radiant damage") }, note: "In the bright light within 60 feet of the cleric." }),
  feature("Charm Animals and Plants", "Cleric (Nature)", MIN, "foe", { save: WIS, conds: ["charmed"], ends: ["hurt"] }),
  feature("Knowledge of the Ages", "Cleric (Knowledge)", TEN, "self", { picks: SKILL_NAMES, pickName: "Skill", num: "Proficiency bonus", numFrom: "proficiency", numDefault: 3, fx: (p) => (p.pick ? { check: plus(p.num, low(p.pick)) } : {}), note: "Proficient in a skill or tool it wasn't proficient in." }),
  feature("Path to the Grave", "Cleric (Grave)", NEXT_END, "foe", { most: 1, when: "end", ends: ["hurt"], fx: { weak: ["all"] }, note: "To all the damage of the next hit against it." }),
  feature("Blessing of the Forge", "Cleric (Forge)", LASTS, "ally", { most: 1, picks: ["Armor", "Weapon"], fx: (p) => (p.pick === "Weapon" ? { attack: { bonus: 1, by: ["weapon"] }, damage: { bonus: 1 } } : { ac: 1 }), note: "Until the end of the cleric's next long rest." }),
  feature("Order's Demand", "Cleric (Order)", NEXT_END, "foe", { save: WIS, when: "end", conds: ["charmed"], ends: ["hurt"], note: "Can be made to drop what it holds." }),
  feature("Emboldening Bond", "Cleric (Peace)", TEN, "ally", { fx: { attack: { die: 4, offer: true }, check: { die: 4, offer: true }, save: { die: 4, offer: true } }, note: "Once a turn, while within 30 feet of another bonded creature." }),
  feature("Twilight Sanctuary", "Cleric (Twilight)", MIN, "ally", { num: "Cleric level", numFrom: "cleric", numDefault: 3, fx: (p) => ({ turn: { at: "end", temp: `1d6 + ${p.num}`, say: "or it stops being charmed or frightened instead" } }), note: "Within 30 feet of the cleric, in dim light." }),
  feature("Vigilant Blessing", "Cleric (Twilight)", LASTS, "ally", { most: 1, fx: { check: { adv: 1, once: true, of: ["initiative"] } } }),
  feature("Touch of Death", "Cleric (Death)", ROUND, "self", { when: "end", num: "5 + twice its cleric level", numFrom: "5 + 2 * cleric", numDefault: 11, fx: (p) => ({ damage: { bonus: p.num, type: "necrotic", by: ["weapon", "melee"], offer: true, once: true } }) }),

  // Druid
  feature("Wild Shape", "Druid", LASTS, "self", { also: ["Combat Wild Shape"], note: "In a beast's body, with its physical scores and hit points, keeping its own mind. Reverts at 0 hit points; damage left over carries on to its own. Can't cast, but keeps concentrating. Lasts up to half the druid's level in hours." }),
  feature("Symbiotic Entity", "Druid (Spores)", TEN, "self", { num: "Druid level", numFrom: "druid", numDefault: 3, fx: (p) => ({ temp: 4 * p.num, damage: { dice: "1d6", type: "necrotic", by: ["weapon", "melee"] } }), ends: ["temp"], note: "Halo of Spores rolls its damage dice twice." }),
  feature("Starry Form", "Druid (Stars)", TEN, "self", {
    picks: ["Archer", "Chalice", "Dragon"],
    pickName: "Constellation",
    fx: (p) => (p.pick === "Dragon" ? { check: { least: 10, of: [INT, WIS] }, save: { least: 10, of: ["concentration"] } } : {}),
    note: (p) => (p.pick === "Chalice" ? "A healing spell cast with a slot heals another creature within 30 feet 1d8 + its Wisdom modifier, too." : p.pick === "Dragon" ? "" : "A bonus action each turn makes a ranged spell attack for 1d8 + its Wisdom modifier radiant damage."),
  }),
  feature("Spirit Totem", "Druid (Shepherd)", MIN, "ally", {
    picks: ["Bear", "Hawk", "Unicorn"],
    pickName: "Spirit",
    num: "5 + druid level",
    numFrom: "5 + druid",
    numDefault: 8,
    fx: (p) => (p.pick === "Hawk" ? { check: adv("perception"), attack: say("advantage when an ally in the aura spends a reaction") } : p.pick === "Unicorn" ? { check: say("advantage to detect creatures in the aura") } : { temp: p.num, check: adv(STR), save: adv(STR) }),
    note: (p) => (p.pick === "Unicorn" ? "A healing spell cast with a slot heals creatures in the aura for the druid's level, too." : "Within 30 feet of the spirit."),
  }),

  // Fighter
  feature("Precision Attack", "Fighter (Battle Master)", ROUND, "self", { when: "end", picks: ["d8", "d10", "d12"], pickName: "Die", pickAt: { of: "fighter", levels: [1, 10, 18] }, fx: (p) => ({ attack: { die: sides(p.pick, 8), offer: true, once: true } }) }),
  feature("Menacing Attack", "Fighter (Battle Master)", NEXT_END, "foe", { most: 1, save: WIS, when: "end", conds: ["frightened"] }),
  feature("Goading Attack", "Fighter (Battle Master)", NEXT_END, "foe", { most: 1, save: WIS, when: "end", fx: { attack: say("disadvantage against anyone but the fighter") } }),
  feature("Distracting Strike", "Fighter (Battle Master)", ROUND, "foe", { most: 1, fx: { hitBy: { adv: 1, once: true, when: "by anyone but the fighter" } } }),
  feature("Feinting Attack", "Fighter (Battle Master)", ROUND, "self", { when: "end", picks: ["d8", "d10", "d12"], pickName: "Die", pickAt: { of: "fighter", levels: [1, 10, 18] }, fx: (p) => ({ attack: { adv: 1, once: true }, damage: { dice: `1${p.pick || "d8"}`, offer: true, once: true } }) }),
  feature("Evasive Footwork", "Fighter (Battle Master)", ROUND, "self", { also: ["Bait and Switch"], num: "Rolled on the die", numFrom: "1d8", numDefault: 5, fx: (p) => ({ ac: p.num }), note: "Evasive Footwork lasts until it stops moving, Bait and Switch until the start of its next turn." }),
  feature("Rally", "Fighter (Battle Master)", LASTS, "ally", { most: 1, num: "Die + Charisma modifier", numFrom: "1d8 + charisma", numDefault: 6, fx: (p) => ({ temp: p.num }) }),
  feature("Fighting Spirit", "Fighter (Samurai)", ROUND, "self", { when: "end", picks: ["5", "10", "15"], pickName: "Temporary HP", pickAt: { of: "fighter", levels: [1, 10, 15] }, fx: (p) => ({ temp: Number(p.pick) || 5, attack: advBy("weapon") }) }),
  feature("Unwavering Mark", "Fighter (Cavalier)", NEXT_END, "foe", { most: 1, when: "end", fx: { attack: say("disadvantage against anyone but the fighter, while within 5 feet of them") } }),
  feature("Eldritch Strike", "Fighter (Eldritch Knight)", NEXT_END, "foe", { most: 1, when: "end", fx: { save: { adv: -1, offer: true, once: true, say: "against the fighter's spell" } } }),
  feature("Banishing Arrow", "Fighter (Arcane Archer)", ROUND, "foe", { most: 1, save: CHA, countOn: "target", when: "end", conds: ["incapacitated"], fx: { speed: 0 }, note: "In the Feywild until the end of its next turn." }),
  feature("Beguiling Arrow", "Fighter (Arcane Archer)", ROUND, "foe", { most: 1, save: WIS, conds: ["charmed"], ends: ["hurt"] }),
  feature("Enfeebling Arrow", "Fighter (Arcane Archer)", ROUND, "foe", { most: 1, save: CON, fx: { damage: { half: true } } }),
  feature("Grasping Arrow", "Fighter (Arcane Archer)", MIN, "foe", { most: 1, again: byAction(STR), fx: { feet: -10 }, note: "2d6 slashing damage the first time each turn it moves 1 foot or more. A Strength (Athletics) check as an action tears it off." }),
  feature("Shadow Arrow", "Fighter (Arcane Archer)", ROUND, "foe", { most: 1, save: WIS, fx: { attack: say("disadvantage against anything farther than 5 feet: it can't see it") }, note: "Can't see farther than 5 feet." }),
  feature("Giant's Might", "Fighter (Rune Knight)", MIN, "self", { picks: ["d6", "d8", "d10"], pickName: "Extra damage", pickAt: { of: "fighter", levels: [1, 10, 18] }, fx: (p) => ({ check: adv(STR), save: adv(STR), damage: { dice: `1${p.pick || "d6"}`, offer: true, when: "once a turn" } }), note: "Large, if there's room." }),
  feature("Fire Rune", "Fighter (Rune Knight)", MIN, "foe", { most: 1, save: STR, conds: ["restrained"], again: eachEnd(STR), fx: { turn: { at: "start", damage: "2d6", type: "fire" } } }),
  feature("Frost Rune", "Fighter (Rune Knight)", TEN, "self", { fx: { check: plus(2, STR, CON), save: plus(2, STR, CON) } }),
  feature("Hill Rune", "Fighter (Rune Knight)", MIN, "self", { fx: { resist: BPS } }),
  feature("Stone Rune", "Fighter (Rune Knight)", MIN, "foe", { most: 1, save: WIS, conds: ["charmed", "incapacitated"], again: eachEnd(WIS), fx: { speed: 0 } }),
  feature("Storm Rune", "Fighter (Rune Knight)", MIN, "self", { note: "A reaction gives advantage or disadvantage to an attack roll, save or check of someone within 60 feet." }),
  feature("Bulwark of Force", "Fighter (Psi Warrior)", MIN, "ally", { group: "cover", fx: { ac: 2, save: plus(2, DEX) }, note: "Half cover." }),

  // Monk
  feature("Stunning Strike", "Monk", NEXT_END, "foe", { most: 1, save: CON, when: "end", conds: ["stunned"] }),
  feature("Step of the Wind", "Monk", ROUND, "self", { when: "end", note: "Dash or Disengage as a bonus action, and jumps twice as far this turn." }),
  feature("Empty Body", "Monk", MIN, "self", { conds: ["invisible"], fx: { resist: ["all but force"] } }),
  feature("Open Hand Technique", "Monk (Open Hand)", NEXT_END, "foe", { most: 1, when: "end", fx: { cant: ["react"] }, note: "Or prone (Dexterity save), or pushed 15 feet (Strength save)." }),
  feature("Agile Parry", "Monk (Kensei)", ROUND, "self", { fx: { ac: 2 } }),
  feature("Kensei's Shot", "Monk (Kensei)", ROUND, "self", { when: "end", fx: { damage: { dice: "1d4", by: ["weapon", "ranged"] } } }),
  feature("Sharpen the Blade", "Monk (Kensei)", MIN, "self", { picks: ["+1", "+2", "+3"], pickName: "Bonus", fx: (p) => ({ attack: { bonus: sides(p.pick, 1), by: ["weapon"] }, damage: { bonus: sides(p.pick, 1) } }) }),
  feature("Drunken Technique", "Monk (Drunken Master)", ROUND, "self", { when: "end", fx: { feet: 10 }, note: "Its movement provokes no opportunity attacks this turn." }),
  feature("Shadow Step", "Monk (Shadow)", ROUND, "self", { when: "end", fx: { attack: { adv: 1, once: true, by: ["melee"] } } }),
  feature("Hour of Reaping", "Monk (Long Death)", NEXT_END, "foe", { save: WIS, when: "end", conds: ["frightened"] }),
  feature("Hand of Harm", "Monk (Mercy)", NEXT_END, "foe", { most: 1, when: "end", conds: ["poisoned"], note: "From 6th level. The hit deals a Martial Arts die + Wisdom modifier more necrotic damage." }),
  feature("Astral Self", "Monk (Astral Self)", TEN, "self", { fx: { check: adv("insight", "intimidation"), senses: ["darkvision 120 feet"] }, note: "The arms use Wisdom instead of Strength or Dexterity, reach 5 feet farther and deal force damage." }),

  // Paladin
  feature("Aura of Protection", "Paladin", LASTS, "ally", { num: "Charisma modifier", numFrom: CHA, numDefault: 3, fx: (p) => ({ save: plus(least1(p.num)) }), note: "Within 10 feet of the paladin (30 feet from 18th level), while they're conscious." }),
  feature("Aura of Courage", "Paladin", LASTS, "ally", { fx: { cantBe: ["frightened"] }, note: "Within 10 feet of the paladin (30 feet from 18th level), while they're conscious." }),
  feature("Aura of Devotion", "Paladin (Devotion)", LASTS, "ally", { fx: { cantBe: ["charmed"] }, note: "Within 10 feet of the paladin (30 feet from 18th level), while they're conscious." }),
  feature("Aura of Warding", "Paladin (Ancients)", LASTS, "ally", { note: "Resists damage from spells, within 10 feet of the paladin (30 feet from 18th level)." }),
  feature("Aura of Conquest", "Paladin (Conquest)", LASTS, "foe", { fx: { speed: 0, turn: { at: "start", say: "psychic damage equal to half the paladin's level" } }, note: "While it's frightened of the paladin and within 10 feet of them (30 feet from 18th level)." }),
  feature("Aura of Hate", "Paladin (Oathbreaker)", LASTS, "ally", { num: "Charisma modifier", numFrom: CHA, numDefault: 3, fx: (p) => ({ damage: { bonus: least1(p.num), by: ["weapon", "melee"] } }), note: "The paladin, and fiends and undead within 10 feet." }),
  feature("Aura of Alacrity", "Paladin (Glory)", LASTS, "ally", { fx: { feet: 10 }, note: "For its turn, if it starts within 5 feet of the paladin (10 feet from 18th level)." }),
  feature("Aura of the Sentinel", "Paladin (Watchers)", LASTS, "ally", { num: "Proficiency bonus", numFrom: "proficiency", numDefault: 3, fx: (p) => ({ check: plus(p.num, "initiative") }) }),
  feature("Sacred Weapon", "Paladin (Devotion)", MIN, "self", { num: "Charisma modifier", numFrom: CHA, numDefault: 3, fx: (p) => ({ attack: { bonus: least1(p.num), by: ["weapon"] } }), note: "The weapon is magical and gives light." }),
  feature("Nature's Wrath", "Paladin (Ancients)", LASTS, "foe", { most: 1, save: STR, conds: ["restrained"], again: eachEnd(STR), note: "Strength or Dexterity saves, its choice." }),
  feature("Vow of Enmity", "Paladin (Vengeance)", MIN, "self", { fx: { attack: { adv: 1, offer: true, say: "against the one it's sworn against" } } }),
  feature("Abjure Enemy", "Paladin (Vengeance)", MIN, "foe", { most: 1, save: WIS, conds: ["frightened"], ends: ["hurt"], fx: { speed: 0 }, note: "On a successful save its speed is halved instead. Fiends and undead have disadvantage." }),
  feature("Conquering Presence", "Paladin (Conquest)", MIN, "foe", { save: WIS, conds: ["frightened"], again: eachEnd(WIS) }),
  feature("Emissary of Peace", "Paladin (Redemption)", TEN, "self", { fx: { check: plus(5, "persuasion") } }),
  feature("Champion Challenge", "Paladin (Crown)", LASTS, "foe", { save: WIS, note: "Can't willingly move more than 30 feet away from the paladin." }),
  feature("Peerless Athlete", "Paladin (Glory)", TEN, "self", { fx: { check: adv("athletics", "acrobatics") }, note: "Carries, pushes and lifts twice as much, and jumps 10 feet farther." }),
  feature("Watcher's Will", "Paladin (Watchers)", MIN, "ally", { fx: { save: adv(INT, WIS, CHA) } }),
  feature("Dreadful Aspect", "Paladin (Oathbreaker)", MIN, "foe", { save: WIS, conds: ["frightened"], again: eachEnd(WIS), note: "It only makes the save again if it ends its turn more than 30 feet from the paladin." }),
  feature("Holy Nimbus", "Paladin (Devotion)", MIN, "self", { fx: { save: say("advantage against spells cast by fiends and undead") }, note: "Enemies that start their turn in the bright light within 30 feet take 10 radiant damage." }),
  feature("Elder Champion", "Paladin (Ancients)", MIN, "self", { fx: { turn: { at: "start", heal: 10 } }, note: "Paladin spells that take an action can be cast as a bonus action. Enemies within 10 feet have disadvantage on saves against its paladin spells and Channel Divinity." }),
  feature("Avenging Angel", "Paladin (Vengeance)", HOUR, "self", { fx: { fly: 60 }, note: "The first time an enemy comes within 30 feet or starts its turn there: a Wisdom save or frightened for 1 minute or until it's hurt. Attacks against someone frightened like that have advantage." }),
  feature("Invincible Conqueror", "Paladin (Conquest)", MIN, "self", { fx: { resist: ["all"] }, note: "One more attack with the Attack action. Its melee weapon attacks are critical on a 19 or 20." }),
  feature("Exalted Champion", "Paladin (Crown)", HOUR, "self", { fx: { resist: PLAIN, save: adv(WIS, "death") }, note: "Allies within 30 feet have advantage on death saves and Wisdom saves." }),
  feature("Living Legend", "Paladin (Glory)", MIN, "self", { fx: { check: adv(CHA) }, note: "Once each turn, a weapon attack that misses can hit instead. A reaction rerolls a failed save." }),
  feature("Mortal Bulwark", "Paladin (Watchers)", MIN, "self", { fx: { senses: ["truesight 120 feet"] }, note: "Advantage on attacks against aberrations, celestials, elementals, fey and fiends. A hit can send them home (Charisma save)." }),

  // Ranger
  feature("Favored Foe", "Ranger", MIN, "foe", { conc: true, most: 1, picks: ["d4", "d6", "d8"], pickName: "Extra damage", pickAt: { of: "ranger", levels: [1, 6, 14] }, mine: (p) => ({ damage: { dice: `1${p.pick || "d4"}`, offer: true, when: "on the first hit against it each turn" } }) }),
  feature("Dread Ambusher", "Ranger (Gloom Stalker)", ROUND, "self", { when: "end", fx: { feet: 10, damage: { dice: "1d8", offer: true, once: true, when: "on the extra attack" } }, note: "Its first turn: one more weapon attack with the Attack action." }),
  feature("Planar Warrior", "Ranger (Horizon Walker)", ROUND, "self", { when: "end", picks: ["d8", "2d8"], pickName: "Extra damage", pickAt: { of: "ranger", levels: [1, 11] }, fx: (p) => ({ damage: { dice: p.pick === "2d8" ? "2d8" : "1d8", type: "force", offer: true, once: true } }), note: "On the next weapon hit this turn against the chosen target; all the damage becomes force." }),
  feature("Slayer's Prey", "Ranger (Monster Slayer)", LASTS, "foe", { most: 1, marks: ["Slayers Prey"], mine: { damage: { dice: "1d6", offer: true, when: "on the first weapon hit against it each turn" } }, note: "Until a rest, or until someone else is chosen." }),
  feature("Beguiling Twist", "Ranger (Fey Wanderer)", MIN, "foe", { most: 1, save: WIS, picks: ["Charmed", "Frightened"], conds: (p) => [p.pick === "Frightened" ? "frightened" : "charmed"], again: eachEnd(WIS) }),
  feature("Writhing Tide", "Ranger (Swarmkeeper)", MIN, "self", { fx: { fly: 10 }, note: "Can hover." }),
  feature("Hide in Plain Sight", "Ranger", LASTS, "self", { fx: { check: plus(10, "stealth") }, note: "While it stays still, pressed against something solid." }),
  feature("Nature's Veil", "Ranger", ROUND, "self", { conds: ["invisible"] }),

  // Rogue
  feature("Steady Aim", "Rogue", ROUND, "self", { when: "end", fx: { attack: { adv: 1, once: true }, speed: 0 }, note: "Its next attack this turn. Only if it hasn't moved." }),
  feature("Panache", "Rogue (Swashbuckler)", MIN, "foe", { most: 1, picks: ["Hostile", "Not hostile"], pickName: "It's", conds: (p) => (p.pick === "Not hostile" ? ["charmed"] : []), ends: (p) => (p.pick === "Not hostile" ? ["hurt"] : []), fx: (p) => (p.pick === "Not hostile" ? {} : { attack: say("disadvantage against anyone but the rogue") }), note: (p) => (p.pick === "Not hostile" ? "" : "Can't make opportunity attacks against anyone else. Ends if an ally of the rogue attacks it, or they're more than 60 feet apart.") }),
  feature("Insightful Fighting", "Rogue (Inquisitive)", MIN, "foe", { most: 1, marks: ["Insightful Fighting"], note: "The rogue can use Sneak Attack against it without advantage, if they don't have disadvantage." }),
  feature("Ghost Walk", "Rogue (Phantom)", TEN, "self", { fx: { fly: 10, hitBy: { adv: -1 } }, note: "Hovers, and moves through creatures and objects as if they were difficult terrain." }),
  feature("Psychic Veil", "Rogue (Soulknife)", HOUR, "self", { conds: ["invisible"], ends: ["attack"], note: "Ends when it deals damage or forces a save, too." }),
  feature("Rend Mind", "Rogue (Soulknife)", MIN, "foe", { most: 1, save: WIS, conds: ["stunned"], again: eachEnd(WIS) }),

  // Sorcerer
  feature("Tides of Chaos", "Sorcerer (Wild Magic)", LASTS, "self", { fx: oneAdvantage }),
  feature("Favored by the Gods", "Sorcerer (Divine Soul)", LASTS, "self", { fx: { attack: { die: 4, dice: 2, offer: true, once: true }, save: { die: 4, dice: 2, offer: true, once: true } }, note: "When an attack misses or a save fails." }),
  feature("Wild Magic Surge", "Sorcerer (Wild Magic)", (p) => (p.pick.startsWith("Potted") ? ROUND : p.pick.startsWith("Frightened") ? NEXT_END : MIN), "self", {
    picks: ["5 hit points a turn", "Third eye", "Potted plant", "Pink bubbles", "Spectral shield", "Frightened of the nearest creature", "Invisible", "Resists all damage", "One size larger", "Vulnerable to piercing"],
    pickName: "Surge",
    conds: (p) => (p.pick.startsWith("Potted") ? ["incapacitated"] : p.pick.startsWith("Frightened") ? ["frightened"] : p.pick === "Invisible" ? ["invisible"] : []),
    fx: (p): Fx => {
      switch (p.pick) {
        case "5 hit points a turn":
          return { turn: { at: "start", heal: 5 } };
        case "Third eye":
          return { check: adv("perception") };
        case "Potted plant":
          return { weak: ["all"] };
        case "Pink bubbles":
          return { cant: ["speak"] };
        case "Spectral shield":
          return { ac: 2 };
        case "Resists all damage":
          return { resist: ["all"] };
        case "Vulnerable to piercing":
          return { weak: ["piercing"] };
        default:
          return {};
      }
    },
    note: (p) => (p.pick === "Spectral shield" ? "No damage from Magic Missile." : p.pick === "Third eye" ? "On Perception that relies on sight." : p.pick === "Invisible" ? "Ends if it attacks or casts a spell. Others can't hear it, if the surge says so." : p.pick === "Potted plant" ? "At 0 hit points the pot breaks and it's itself again." : p.pick === "One size larger" ? "One size larger than it is." : p.pick === "Pink bubbles" ? "Bubbles float out of its mouth instead of words." : ""),
  }),
  feature("Draconic Presence", "Sorcerer (Draconic)", MIN, "foe", { conc: true, save: WIS, picks: ["Awe", "Fear"], conds: (p) => [p.pick === "Fear" ? "frightened" : "charmed"], note: "Each enemy that starts its turn within 60 feet makes the save. A success ends it, and makes it immune for a day." }),
  feature("Elemental Affinity", "Sorcerer (Draconic)", HOUR, "self", { picks: ["Acid", "Cold", "Fire", "Lightning", "Poison"], pickName: "Damage", fx: (p) => (p.pick ? { resist: [low(p.pick)] } : {}) }),
  feature("Dragon Wings", "Sorcerer (Draconic)", LASTS, "self", { fx: { fly: "speed" } }),
  feature("Umbral Form", "Sorcerer (Shadow)", MIN, "self", { fx: { resist: ["all but force and radiant"] }, note: "Moves through creatures and objects as if they were difficult terrain." }),
  feature("Revelation in Flesh", "Sorcerer (Aberrant Mind)", TEN, "self", {
    picks: ["Sees the invisible", "Flies", "Swims", "Squeezes through"],
    pickName: "Change",
    fx: (p): Fx => (p.pick === "Flies" ? { fly: "speed" } : p.pick === "Swims" ? { swim: "speed" } : p.pick === "Sees the invisible" ? { senses: ["sees invisible creatures within 60 feet"] } : {}),
    note: (p) => (p.pick === "Flies" ? "Can hover." : p.pick === "Swims" ? "Swims twice as fast as it walks, and breathes underwater." : p.pick === "Squeezes through" ? "Through a space 1 inch wide, and 5 feet of movement gets it out of restraints or a grapple." : ""),
  }),
  feature("Bastion of Law", "Sorcerer (Clockwork Soul)", LASTS, "ally", { most: 1, num: "Dice in the ward (d8)", numDefault: 2, note: (p) => `When it takes damage, it can roll any of the ward's ${p.num}d8 and take that much less. Until a long rest.` }),
  feature("Trance of Order", "Sorcerer (Clockwork Soul)", MIN, "self", { fx: { attack: { least: 10 }, check: { least: 10 }, save: { least: 10 } }, note: "Attacks against it can't have advantage." }),

  // Warlock
  feature("Hexblade's Curse", "Warlock (Hexblade)", MIN, "foe", { most: 1, marks: ["Hexblades Curse"], num: "Proficiency bonus", numFrom: "proficiency", numDefault: 3, mine: (p) => ({ damage: [{ bonus: p.num, by: ["weapon"], offer: true, when: "against the cursed target" }, { bonus: p.num, by: ["spell"], offer: true, when: "against the cursed target" }], attack: say("a 19 or 20 is a critical hit against the cursed target") }), note: "If it dies, the warlock regains their level + Charisma modifier in hit points." }),
  feature("Fey Presence", "Warlock (Archfey)", NEXT_END, "foe", { save: WIS, when: "end", picks: ["Charmed", "Frightened"], conds: (p) => [p.pick === "Frightened" ? "frightened" : "charmed"] }),
  feature("Misty Escape", "Warlock (Archfey)", ROUND, "self", { conds: ["invisible"], ends: ["attack", "cast"] }),
  feature("Dark Delirium", "Warlock (Archfey)", MIN, "foe", { conc: true, most: 1, save: WIS, picks: ["Charmed", "Frightened"], conds: (p) => [p.pick === "Frightened" ? "frightened" : "charmed"], ends: ["hurt"], note: "Lost in an illusory realm: it sees and hears only itself, the warlock and the illusion." }),
  feature("Dark One's Blessing", "Warlock (Fiend)", LASTS, "self", { num: "Charisma modifier + warlock level", numFrom: "charisma + warlock", numDefault: 6, fx: (p) => ({ temp: Math.max(1, p.num) }) }),
  feature("Dark One's Own Luck", "Warlock (Fiend)", LASTS, "self", { fx: { check: { die: 10, offer: true, once: true }, save: { die: 10, offer: true, once: true } } }),
  feature("Fiendish Resilience", "Warlock (Fiend)", LASTS, "self", { picks: TYPES, pickName: "Damage", fx: (p) => (p.pick ? { resist: [low(p.pick)] } : {}), note: "Until it chooses another after a rest. Magical and silvered weapons ignore it." }),
  feature("Entropic Ward", "Warlock (Great Old One)", NEXT_END, "self", { when: "end", fx: { attack: { adv: 1, offer: true, once: true, say: "against the attacker that missed" } } }),
  feature("Create Thrall", "Warlock (Great Old One)", LASTS, "foe", { most: 1, conds: ["charmed"], note: "Until Remove Curse, or until the warlock uses this on someone else. They can speak in its mind." }),
  feature("Form of Dread", "Warlock (Undead)", MIN, "self", { num: "1d10 + warlock level", numFrom: "1d10 + warlock", numDefault: 8, fx: (p) => ({ temp: p.num, cantBe: ["frightened"] }), note: "Once a turn, an attack that hits can frighten the target until the end of its next turn (Wisdom save)." }),
  feature("Tentacle of the Deeps", "Warlock (Fathomless)", ROUND, "foe", { most: 1, attack: "melee", hit: { dice: "1d8", type: "cold", attack: "melee" }, fx: { feet: -10 }, note: "2d8 from 10th level." }),
  feature("Elemental Gift", "Warlock (Genie)", TEN, "self", { fx: { fly: 30 }, note: "Can hover." }),
  feature("Lance of Lethargy", "Warlock", NEXT_END, "foe", { most: 1, when: "end", fx: { feet: -10 } }),
  feature("Tomb of Levistus", "Warlock", ROUND, "self", { countOn: "target", when: "end", num: "Ten times its warlock level", numFrom: "10 * warlock", numDefault: 50, conds: ["incapacitated"], fx: (p) => ({ temp: p.num, weak: ["fire"], speed: 0 }), note: "The temporary hit points go when the ice melts." }),
  feature("Cloak of Flies", "Warlock", LASTS, "self", { fx: { check: [adv("intimidation"), dis("deception", "performance", "persuasion")] }, note: "Whoever starts their turn within 5 feet takes poison damage equal to its Charisma modifier." }),

  // Wizard
  feature("Bladesong", "Wizard (Bladesinging)", MIN, "self", { num: "Intelligence modifier", numFrom: INT, numDefault: 3, ends: ["down"], fx: (p) => ({ ac: least1(p.num), feet: 10, check: adv("acrobatics"), save: plus(least1(p.num), "concentration") }), note: "Ends if it's incapacitated, puts on medium or heavy armor or a shield, or attacks with two hands on a weapon." }),
  feature("Arcane Ward", "Wizard (Abjuration)", LASTS, "self", { num: "The ward's hit points", numFrom: "2 * wizard + intelligence", numDefault: 9, note: (p) => `Takes damage before it does: up to ${p.num} hit points, then the rest goes through.` }),
  feature("Hypnotic Gaze", "Wizard (Enchantment)", NEXT_END, "foe", { most: 1, save: WIS, when: "end", conds: ["charmed", "incapacitated"], ends: ["hurt"], fx: { speed: 0 }, note: "An action on each later turn keeps it going." }),
  feature("Transmuter's Stone", "Wizard (Transmutation)", LASTS, "ally", {
    most: 1,
    picks: ["Darkvision", "Speed", "Constitution saves", "Acid", "Cold", "Fire", "Lightning", "Thunder"],
    pickName: "Benefit",
    num: "Proficiency bonus",
    numFrom: "proficiency",
    numDefault: 3,
    fx: (p): Fx => (p.pick === "Darkvision" ? { senses: ["darkvision 60 feet"] } : p.pick === "Speed" ? { feet: 10 } : p.pick === "Constitution saves" ? { save: plus(p.num, CON) } : { resist: [low(p.pick || "Fire")] }),
    note: (p) => (p.pick === "Constitution saves" ? "Only if it isn't proficient already." : p.pick === "Speed" ? "While it isn't encumbered." : ""),
  }),
  feature("Durable Magic", "Wizard (War Magic)", LASTS, "self", { fx: { ac: 2, save: plus(2) }, note: "While it concentrates on a spell." }),
  feature("Momentary Stasis", "Wizard (Chronurgy)", NEXT_END, "foe", { most: 1, save: CON, when: "end", conds: ["incapacitated"], ends: ["hurt"], fx: { speed: 0 } }),
  feature("Adjust Density", "Wizard (Graviturgy)", MIN, "any", { conc: true, most: 1, save: STR, picks: ["Halved", "Doubled"], pickName: "Weight", fx: (p) => (p.pick === "Doubled" ? { feet: -10, check: adv(STR), save: adv(STR) } : { feet: 10, check: dis(STR), save: dis(STR) }), note: (p) => (p.pick === "Doubled" ? "" : "Jumps twice as far.") }),

  // Artificer
  feature("Flash of Genius", "Artificer", ROUND, "ally", { most: 1, num: "Intelligence modifier", numFrom: INT, numDefault: 3, fx: (p) => ({ check: { bonus: p.num, offer: true, once: true }, save: { bonus: p.num, offer: true, once: true } }) }),
  feature("Enhanced Defense", "Artificer", LASTS, "ally", { most: 1, picks: ["+1", "+2"], pickName: "Bonus", pickAt: { of: "artificer", levels: [1, 10] }, fx: (p) => ({ ac: sides(p.pick, 1) }), note: "An infused suit of armor or shield." }),
  feature("Enhanced Weapon", "Artificer", LASTS, "ally", { most: 1, picks: ["+1", "+2"], pickName: "Bonus", pickAt: { of: "artificer", levels: [1, 10] }, fx: (p) => ({ attack: { bonus: sides(p.pick, 1), by: ["weapon"] }, damage: { bonus: sides(p.pick, 1) } }), note: "An infused weapon." }),
  feature("Resistant Armor", "Artificer", LASTS, "ally", { most: 1, picks: ["Acid", "Cold", "Fire", "Force", "Lightning", "Necrotic", "Poison", "Psychic", "Radiant", "Thunder"], pickName: "Damage", fx: (p) => (p.pick ? { resist: [low(p.pick)] } : {}) }),
  feature("Experimental Elixir", "Artificer (Alchemist)", (p) => (p.pick === "Swiftness" ? HOUR : p.pick === "Boldness" ? MIN : p.pick === "Healing" ? 0 : TEN), "ally", {
    most: 1,
    picks: ["Healing", "Swiftness", "Resilience", "Boldness", "Flight", "Transformation"],
    pickName: "Elixir",
    fx: (p): Fx => (p.pick === "Swiftness" ? { feet: 10 } : p.pick === "Resilience" ? { ac: 1 } : p.pick === "Boldness" ? { attack: die(4), save: die(4) } : p.pick === "Flight" ? { fly: 10 } : {}),
    hit: (p) => (p.pick === "Healing" ? cure("2d4 + num") : undefined),
    note: (p) => (p.pick === "Transformation" ? "The effect of Alter Self, without concentration." : ""),
  }),
  feature("Defensive Field", "Artificer (Armorer)", LASTS, "self", { num: "Artificer level", numFrom: "artificer", numDefault: 3, fx: (p) => ({ temp: p.num }) }),
  feature("Thunder Gauntlets", "Artificer (Armorer)", ROUND, "foe", { most: 1, fx: { attack: say("disadvantage against anyone but the artificer") } }),
  feature("Protector Cannon", "Artificer (Artillerist)", LASTS, "ally", { num: "1d8 + Intelligence modifier", numFrom: "1d8 + intelligence", numDefault: 7, fx: (p) => ({ temp: Math.max(1, p.num) }) }),

  // Races
  feature("Radiant Soul", "Race (Aasimar)", MIN, "self", { num: "Its level", numFrom: "level", numDefault: 3, fx: (p) => ({ fly: 30, damage: { bonus: p.num, type: "radiant", offer: true, when: "once a turn, on an attack or a spell" } }) }),
  feature("Radiant Consumption", "Race (Aasimar)", MIN, "self", { num: "Its level", numFrom: "level", numDefault: 3, fx: (p) => ({ damage: { bonus: p.num, type: "radiant", offer: true, when: "once a turn, on an attack or a spell" } }), note: "At the end of each of its turns, it and everyone within 10 feet take radiant damage equal to half its level (rounded up)." }),
  feature("Necrotic Shroud", "Race (Aasimar)", MIN, "self", { num: "Its level", numFrom: "level", numDefault: 3, fx: (p) => ({ damage: { bonus: p.num, type: "necrotic", offer: true, when: "once a turn, on an attack or a spell" } }), note: "As it starts, whoever sees it within 10 feet makes a Charisma save or is frightened until the end of its next turn." }),
  feature("Hidden Step", "Race (Firbolg)", ROUND, "self", { conds: ["invisible"], ends: ["attack", "cast"] }),
  feature("Shifting", "Race (Shifter)", MIN, "self", {
    picks: ["Beasthide", "Longtooth", "Swiftstride", "Wildhunt"],
    pickName: "Kind",
    num: "Temporary hit points",
    numFrom: "level + constitution",
    numDefault: 5,
    fx: (p): Fx => ({ temp: p.num, ...(p.pick === "Beasthide" ? { ac: 1 } : p.pick === "Swiftstride" ? { feet: 10 } : p.pick === "Wildhunt" ? { check: adv(WIS) } : {}) }),
    note: (p) => (p.pick === "Longtooth" ? "A bonus action makes an unarmed strike with its fangs: 1d6 + Strength modifier piercing." : p.pick === "Wildhunt" ? "Attacks against it from within 30 feet can't have advantage, unless it's incapacitated." : p.pick === "Swiftstride" ? "Can move 10 feet as a reaction when an enemy ends its turn within 5 feet." : ""),
  }),
  feature("Grovel, Cower, and Beg", "Race (Kobold)", NEXT_END, "foe", { when: "end", fx: { hitBy: { adv: 1, when: "by the kobold's allies" } }, note: "Enemies within 10 feet of the kobold that can see it." }),

  // Feats
  feature("Great Weapon Master", "Feat", LASTS, "self", { also: ["Power Attack"], fx: { attack: { bonus: -5, by: ["weapon", "melee"] }, damage: { bonus: 10, by: ["weapon", "melee"] } }, note: "With a heavy weapon it's proficient with. End it to attack as usual." }),
  feature("Sharpshooter", "Feat", LASTS, "self", { fx: { attack: { bonus: -5, by: ["weapon", "ranged"] }, damage: { bonus: 10, by: ["weapon", "ranged"] } }, note: "With a ranged weapon it's proficient with. End it to attack as usual." }),
  feature("Defensive Duelist", "Feat", ROUND, "self", { num: "Proficiency bonus", numFrom: "proficiency", numDefault: 3, fx: (p) => ({ ac: p.num }), note: "Only against the attack that set it off: end it after that." }),
  feature("Protection (fighting style)", "Fighting style", ROUND, "foe", { most: 1, fx: { attack: { adv: -1, once: true } }, note: "A reaction with a shield, when it attacks someone else within 5 feet." }),
  feature("Lucky", "Feat", LASTS, "self", { fx: { attack: { adv: 1, offer: true }, check: { adv: 1, offer: true }, save: { adv: 1, offer: true } }, note: "Rolls one more d20 and picks one, three times between long rests. It can do the same with an attack roll against it." }),
  feature("Inspiring Leader", "Feat", LASTS, "ally", { most: 6, num: "Level + Charisma modifier", numFrom: "level + charisma", numDefault: 6, fx: (p) => ({ temp: p.num }) }),
  feature("Sentinel", "Feat", ROUND, "foe", { most: 1, countOn: "target", when: "end", fx: { speed: 0 }, note: "Hit by an opportunity attack: for the rest of the turn." }),
  feature("Crusher", "Feat", ROUND, "foe", { most: 1, fx: { hitBy: { adv: 1 } }, note: "After a critical hit with bludgeoning damage." }),
  feature("Slasher", "Feat", ROUND, "foe", { most: 1, picks: ["Hit", "Critical hit"], fx: (p) => (p.pick === "Critical hit" ? { feet: -10, attack: dis() } : { feet: -10 }), note: "After slashing damage." }),
  feature("Dragon Fear", "Feat", MIN, "foe", { save: WIS, conds: ["frightened"], again: { save: WIS, at: "hurt" } }),
  feature("Chromatic Infusion", "Feat", MIN, "self", { picks: ["Acid", "Cold", "Fire", "Lightning", "Poison"], pickName: "Damage", fx: (p) => ({ damage: { dice: "1d4", type: low(p.pick || "Fire") } }), note: "From Gift of the Chromatic Dragon." }),
];
