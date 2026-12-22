/**
 * More magic items of the free rules: what they do to whoever wears or uses
 * them, and to whoever they're used on. (One that's worn on a DiceCloud
 * sheet and counted there isn't counted twice.)
 */
import type { EffectDef, Fx } from "./types";
import { CON, DEX, HOUR, LASTS, MIN, NEXT_END, ROUND, STR, TEN, WIS, adv, blast, byAction, dis, eachEnd, item, plus, say } from "./build";

type Rest = Omit<EffectDef, "name" | "kind" | "from" | "rounds" | "on">;

const number = (pick: string) => Number(pick.replace(/\D/g, "")) || 1;
const BONUS = { picks: ["+1", "+2", "+3"], pickName: "Bonus" };
const SPELLS = say("advantage against spells and other magic");
const NEAR_FROST = "Cold down to −50 °F does nothing to it.";
const BY_SIGHT = { adv: 1, offer: true, of: ["perception"], say: "if it relies on sight" } as const;

/** Worn, or in hand: until it's taken off. */
const worn = (name: string, from: string, fx: Fx | EffectDef["fx"], note?: string, rest: Rest = {}) => item(name, from, LASTS, "self", { fx, note, ...rest });
const wonder = (name: string, fx: Fx | EffectDef["fx"], note?: string, rest: Rest = {}) => worn(name, "Wondrous item", fx, note, rest);
/** Used on someone. */
const used = (name: string, from: string, rounds: EffectDef["rounds"], rest: Rest) => item(name, from, rounds, "foe", rest);
/** A weapon with a bonus of its own, and more against some. */
const weapon = (name: string, bonus: number, more: { dice: string; type?: string; when: string } | undefined, note?: string, rest: Rest = {}) =>
  worn(name, "Weapon", { ...(bonus ? { attack: { bonus, by: ["weapon"] } } : {}), damage: [...(bonus ? [{ bonus, by: ["weapon" as const] }] : []), ...(more ? [{ ...more, by: ["weapon" as const], offer: true }] : [])] }, note, rest);

export const ITEMS_MORE: EffectDef[] = [
  // Armor and shields
  worn("Adamantine Armor", "Armor", {}, "A critical hit against it is a normal hit."),
  item("Animated Shield", "Armor", MIN, "self", { fx: { ac: 2 }, note: "It hovers and protects like a shield in hand, with both hands free. End it early with a bonus action." }),
  worn("Armor of Invulnerability", "Armor", { resist: ["all*"] }, "Once a day an action makes it immune to nonmagical damage for 10 minutes."),
  worn("Arrow-Catching Shield", "Armor", {}, "2 more AC against ranged attacks. With a reaction, a ranged attack on someone within 5 feet is on it instead."),
  worn("Demon Armor", "Armor", { ac: 1, attack: say("disadvantage against demons"), save: say("disadvantage against demons' spells and abilities") }, "Its claws deal 1d8 slashing damage, with 1 more to hit. Cursed: it can't be taken off without Remove Curse."),
  worn("Dragon Scale Mail", "Armor", (p) => ({ ac: 1, resist: [(p.pick || "Fire").toLowerCase()], save: say("advantage against dragons' Frightful Presence and breath") }), undefined, { picks: ["Acid", "Cold", "Fire", "Lightning", "Poison"], pickName: "Dragon" }),
  worn("Efreeti Chain", "Armor", { ac: 3, immune: ["fire"] }, "Walks on molten rock as if it were solid ground."),
  worn("Shield of Missile Attraction", "Armor", {}, "Resists damage from ranged weapon attacks. Cursed: a ranged weapon attack on anyone within 10 feet is on it instead."),
  worn("Spellguard Shield", "Armor", { save: SPELLS, hitBy: { adv: -1, when: "with spells" } }),

  // Weapons
  weapon("Berserker Axe", 1, undefined, "Cursed: hurt by an enemy, it goes berserk on a failed DC 15 Wisdom save and attacks the nearest creature, until nobody is left within 60 feet.", { num: "Its level", numFrom: "level", numDefault: 3, fx: (p) => ({ attack: { bonus: 1, by: ["weapon"] }, damage: { bonus: 1 }, maxHp: p.num }) }),
  item("Defender", "Weapon", ROUND, "self", { ...BONUS, pickName: "Moved to AC", fx: (p) => ({ ac: number(p.pick), attack: { bonus: -number(p.pick), by: ["weapon"] }, damage: { bonus: -number(p.pick) } }), note: "Part of the sword's +3, or all of it, until the start of its next turn." }),
  weapon("Dragon Slayer", 1, { dice: "3d6", when: "against a dragon" }),
  weapon("Dwarven Thrower", 3, { dice: "1d8", when: "when thrown" }, "2d8 when it's thrown at a giant. It flies back to the dwarf's hand."),
  weapon("Giant Slayer", 1, { dice: "2d6", when: "against a giant" }, "And the giant makes a DC 15 Strength save or falls prone."),
  weapon("Holy Avenger", 3, { dice: "2d10", type: "radiant", when: "against a fiend or undead" }, "It and friends within 10 feet have advantage on saves against spells and other magic (30 feet for a paladin of 17th level).", {
    fx: { attack: { bonus: 3, by: ["weapon"] }, damage: [{ bonus: 3, by: ["weapon"] }, { dice: "2d10", type: "radiant", by: ["weapon"], offer: true, when: "against a fiend or undead" }], save: SPELLS },
  }),
  worn("Luck Blade", "Weapon", { attack: { bonus: 1, by: ["weapon"] }, damage: { bonus: 1 }, save: plus(1) }, "Once a day it can roll one attack, check or save again."),
  weapon("Mace of Disruption", 0, { dice: "2d6", type: "radiant", when: "against a fiend or undead" }, "If that leaves it with 25 hit points or fewer, it makes a DC 15 Wisdom save: destroyed on a failure, frightened until the end of the wielder's next turn on a success."),
  worn("Oathbow", "Weapon", { attack: { adv: 1, by: ["ranged"], offer: true, say: "against its sworn enemy" }, damage: { dice: "3d6", type: "piercing", by: ["ranged"], offer: true, when: "against its sworn enemy" } }, "Only total cover helps the sworn enemy. While it lives, attacks with other weapons have disadvantage."),
  weapon("Sword of Life Stealing", 0, { dice: "3d6", type: "necrotic", when: "when the d20 shows a 20" }, "Not against constructs and undead. It has as many temporary hit points as that deals."),
  weapon("Sword of Sharpness", 0, { dice: "4d6", type: "slashing", when: "when the d20 shows a 20" }, "Then another d20: a 20 cuts off a limb. Against an object its dice deal the most they can."),
  worn("Vicious Weapon", "Weapon", { damage: { bonus: 7, by: ["weapon"], offer: true, when: "when the d20 shows a 20" } }),
  worn("Weapon of Warning", "Weapon", { check: adv("initiative") }, "It and its companions within 30 feet can't be surprised, and wake up when a fight begins."),
  used("Dagger of Venom", "Weapon", MIN, { most: 1, save: CON, dc: 15, conds: ["poisoned"], hit: { dice: "2d10", type: "poison", save: CON }, note: "Once a day an action coats the blade, for a minute or until it hits." }),
  used("Hammer of Thunderbolts", "Weapon", NEXT_END, { when: "end", save: CON, dc: 17, conds: ["stunned"], note: "Thrown with a charge, it hits: everyone within 30 feet of the target, and the target." }),
  used("Mace of Terror", "Weapon", MIN, { save: WIS, dc: 15, conds: ["frightened"], again: eachEnd(WIS), fx: { cant: ["react"] }, note: "Must move as far away from the mace as it can, and can only Dash (or Dodge, if there's nowhere to go)." }),
  used("Sword of Wounding", "Weapon", LASTS, { most: 1, dc: 15, num: "Wounds", numDefault: 1, fx: (p) => ({ turn: { at: "start", damage: `${Math.max(1, p.num)}d4`, type: "necrotic" } }), again: { save: CON, at: "start" }, note: "Someone within 5 feet can stanch all its wounds with an action and a DC 15 Medicine check. What the sword takes only comes back by resting." }),

  // Rods, staffs and wands
  item("Rod of Alertness", "Rod", TEN, "ally", { fx: { ac: 1, save: plus(1) }, note: "Its bearer and friends in the bright light within 60 feet of the planted rod. They sense where invisible enemies are there." }),
  worn("Staff of Power", "Staff", { ac: 2, save: plus(2), attack: [{ bonus: 2, by: ["weapon", "melee"] }, { bonus: 2, by: ["spell"] }], damage: { bonus: 2, by: ["weapon", "melee"] } }, "The attack bonus is for the staff itself, and for spells."),
  worn("Staff of the Magi", "Staff", { attack: [{ bonus: 2, by: ["weapon", "melee"] }, { bonus: 2, by: ["spell"] }], damage: { bonus: 2, by: ["weapon", "melee"] }, save: SPELLS }, "The attack bonus is for the staff itself, and for spells."),
  used("Staff of Thunder and Lightning", "Staff", NEXT_END, { most: 1, when: "end", save: CON, dc: 17, conds: ["stunned"], note: "Its thunder, once a day, with a hit." }),
  used("Staff of Withering", "Staff", HOUR, { most: 1, save: CON, dc: 15, fx: { check: dis(STR, CON), save: dis(STR, CON) }, hit: { dice: "2d10", type: "necrotic" }, note: "With a hit, for a charge. The save doesn't lessen the damage." }),
  used("Wand of Paralysis", "Wand", MIN, { most: 1, save: CON, dc: 15, conds: ["paralyzed"], again: eachEnd(CON) }),
  worn("Wand of the War Mage", "Wand", (p) => ({ attack: { bonus: number(p.pick), by: ["spell"] } }), "Half cover doesn't help against its spell attacks.", BONUS),

  // Rings
  worn("Ring of Evasion", "Ring", { save: say("a reaction and a charge turn a failed Dexterity save into a success", DEX) }),
  worn("Ring of Free Action", "Ring", { free: true, cantBe: ["paralyzed", "restrained"] }, "Only magic is kept from paralyzing or restraining it, or slowing it."),
  worn("Ring of Mind Shielding", "Ring", {}, "Magic can't read its thoughts, or tell if it lies, its alignment or its kind. Nobody speaks in its mind unless it lets them."),
  worn("Ring of Regeneration", "Ring", {}, "Gets back 1d6 hit points every 10 minutes, while it has at least 1. A lost limb grows again in 1d6 + 1 days."),
  worn("Ring of Spell Turning", "Ring", { save: say("advantage against spells that target only it") }, "With a 20 on the save, a spell of 7th level or lower turns on its caster."),
  worn("Ring of Swimming", "Ring", { swim: 40 }),
  worn("Ring of Warmth", "Ring", { resist: ["cold"] }, NEAR_FROST),
  item("Ring of X-ray Vision", "Ring", MIN, "self", { fx: { senses: ["sees through solid things within 30 feet"] }, note: "Through a foot of stone, an inch of metal, 3 feet of wood or earth, but not lead. Again before a long rest: a DC 15 Constitution save, or a level of exhaustion." }),

  // Other things that are worn
  wonder("Belt of Dwarvenkind", { scoreAdd: { constitution: 2 }, check: say("advantage on Persuasion with dwarves", "persuasion"), save: say("advantage against poison"), resist: ["poison"], senses: ["darkvision 60 feet"] }, "Constitution goes up to 20 at most. A dwarf has the last three already."),
  wonder("Boots of Elvenkind", { check: { adv: 1, offer: true, of: ["stealth"], say: "to move silently" } }, "Its steps make no sound."),
  wonder("Boots of Striding and Springing", {}, "Walks at least 30 feet, whatever it carries or wears, and jumps three times as far."),
  wonder("Boots of the Winterlands", { resist: ["cold"] }, `Snow and ice don't slow it down. ${NEAR_FROST}`),
  wonder("Brooch of Shielding", { resist: ["force"] }, "Magic Missile does nothing to it."),
  wonder("Cloak of Arachnida", { resist: ["poison"], climb: "speed" }, "Climbs walls and ceilings with its hands free. Webs can't hold it."),
  wonder("Cloak of Elvenkind", { check: adv("stealth") }, "With the hood up. Whoever tries to see it has disadvantage on Perception."),
  wonder("Cloak of the Bat", { check: adv("stealth") }, "In dim light or darkness it can fly 40 feet, holding the cloak with both hands."),
  wonder("Cloak of the Manta Ray", { swim: 60 }, "With the hood up. Breathes underwater."),
  wonder("Eyes of the Eagle", { check: BY_SIGHT }),
  wonder("Gloves of Swimming and Climbing", { check: { bonus: 5, offer: true, of: ["athletics"], say: "to climb or swim" } }, "Climbing and swimming cost it no extra movement."),
  wonder("Gloves of Thievery", { check: plus(5, "sleight of hand") }, "The same for picking locks."),
  wonder("Goggles of Night", { senses: ["darkvision 60 feet"] }, "Or 60 feet more than it had."),
  wonder("Helm of Brilliance", { resist: ["fire"], damage: { dice: "1d6", type: "fire", by: ["weapon"], offer: true, when: "with a weapon the helm set ablaze" } }, "While it has a fire opal left. With a diamond left, undead that start their turn within 30 feet take 1d6 radiant damage."),
  wonder("Mantle of Spell Resistance", { save: say("advantage against spells") }),
  wonder("Necklace of Adaptation", { save: say("advantage against harmful gases and vapors") }, "Breathes anywhere."),
  wonder("Periapt of Proof against Poison", { immune: ["poison"], cantBe: ["poisoned"] }),
  wonder("Periapt of Wound Closure", {}, "Stable whenever it's dying at the start of its turn, and hit dice heal twice as much."),
  wonder("Robe of Eyes", { check: BY_SIGHT, senses: ["darkvision 120 feet", "sees invisible things and into the Ethereal Plane within 120 feet"] }, "Sees all around it. Light cast on the robe, or Daylight within 5 feet of it, blinds it for a minute (a save at the end of each turn, DC 11 or 15)."),
  wonder("Robe of Stars", { save: plus(1) }),
  wonder("Robe of the Archmagi", { acFrom: 15, save: SPELLS, attack: { bonus: 2, by: ["spell"] } }, "The DC of its spells is 2 higher, too."),
  wonder("Scarab of Protection", { save: say("advantage against spells") }, "Twelve times, a reaction turns a failed save against necromancy or the harm of an undead into a success."),
  wonder("Slippers of Spider Climbing", { climb: "speed" }, "Walls and ceilings too, with its hands free. Not where it's slippery."),
  wonder("Stone of Good Luck", { check: plus(1), save: plus(1) }, undefined, { also: ["Luckstone"] }),

  // Used on others
  used("Gem of Brightness", "Wondrous item", MIN, { save: CON, dc: 15, conds: ["blinded"], again: eachEnd(CON), note: "Someone within 60 feet for a charge, or everyone in a 30-foot cone for five." }),
  used("Horn of Blasting", "Wondrous item", MIN, { save: CON, dc: 15, conds: ["deafened"], hit: blast("5d6", "thunder", CON), note: "A 30-foot cone. One time in five the horn explodes: 10d6 fire damage to whoever blew it." }),
  used("Iron Bands of Binding", "Wondrous item", LASTS, { also: ["Iron Bands of Bilarro"], most: 1, attack: "ranged", dc: 20, conds: ["restrained"], again: byAction(STR), note: "Huge or smaller. A success breaks the bands. After a failure, that creature can't try again for 24 hours." }),
  used("Necklace of Fireballs", "Wondrous item", 0, { dc: 15, hit: blast("8d6", "fire", DEX), note: "1d6 more for each other bead thrown with it." }),
  used("Pipes of Haunting", "Wondrous item", MIN, { save: WIS, dc: 15, conds: ["frightened"], again: eachEnd(WIS), note: "Everyone within 30 feet who hears them. A success makes it immune for 24 hours." }),
];
