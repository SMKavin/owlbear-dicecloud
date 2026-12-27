/**
 * More of what class features, feats and races put on someone: those from
 * later books and higher levels, and extra damage that's the player's to add
 * (Sneak Attack, a smite).
 */
import type { EffectDef, Fx } from "./types";
import { BPS, CHA, CON, DAY, DEX, HOUR, HOURS, INT, LASTS, MIN, NEXT_END, ROUND, STR, TEN, WIS, adv, blast, die, dodge, eachEnd, feature, plus, say } from "./build";
import { RAGE, least1, low, oneDie, rageHit, sides } from "./features";

type Rest = Omit<EffectDef, "name" | "kind" | "from" | "rounds" | "on">;

/** A rage with something more, from a totem. */
const rage = (name: string, more: Fx, note: string) =>
  feature(name, "Barbarian (Totem Warrior)", MIN, "self", {
    as: "Rage",
    marks: ["Raging"],
    picks: ["+2", "+3", "+4"],
    pickName: "Damage",
    pickAt: { of: "barbarian", levels: [1, 9, 16] },
    fx: (p) => ({ ...RAGE, damage: rageHit(p.pick), resist: BPS, ...more }),
    note: `${note ? `${note} ` : ""}Not in heavy armor. Ends as any rage does.`,
  });

/** Dice added to a hit, by choice: the sheet offers them after each one that fits. */
const extra = (name: string, from: string, dice: readonly string[], levels: readonly number[], of: string, damage: { type?: string; by?: ("weapon" | "spell" | "melee" | "ranged")[]; when: string }, rest: Rest = {}) =>
  feature(name, from, LASTS, "self", { picks: dice, pickName: "Extra damage", pickAt: { of, levels }, fx: (p) => ({ damage: { dice: p.pick || dice[0], offer: true, ...damage } }), ...rest });
/** The same number on a weapon's hit or a spell's. */
const either = (bonus: number, when: string, more: { type?: string; once?: boolean } = {}): Fx => ({ damage: [{ bonus, by: ["weapon"], offer: true, when, ...more }, { bonus, by: ["spell"], offer: true, when, ...more }] });
/** A slot's level: "3rd-level slot" → 3 */
const slot = (pick: string) => Number(/\d/.exec(pick)?.[0]) || 1;
const SUPERIORITY = { picks: ["d8", "d10", "d12"], pickName: "Die", pickAt: { of: "fighter", levels: [1, 10, 18] } };
const PSIONIC = (of: string) => ({ picks: ["d6", "d8", "d10", "d12"], pickName: "Die", pickAt: { of, levels: [1, 5, 11, 17] } });
const TEMP = (num: string, numFrom: string | undefined, numDefault: number, rest: Rest = {}): Rest => ({ num, numFrom, numDefault, fx: (p) => ({ temp: least1(p.num) }), ...rest });
const FIVE = ["Acid", "Cold", "Fire", "Lightning", "Poison"];
const oneAttack = "Only against the attack that set it off: end it after that.";

export const FEATURES_MORE: EffectDef[] = [
  // Barbarian
  rage("Eagle Totem Rage", { hitBy: { adv: -1, when: "from opportunity attacks" } }, "Can Dash as a bonus action."),
  rage("Elk Totem Rage", { feet: 15 }, ""),
  rage("Tiger Totem Rage", {}, "Jumps 10 feet farther and 3 feet higher."),
  feature("Bear Totem Attunement", "Barbarian (Totem Warrior)", LASTS, "foe", { fx: { attack: say("disadvantage against anyone but the barbarian") }, note: "While within 5 feet of them as they rage. Not if it can't see or hear them, or can't be frightened." }),
  feature("Eagle Totem Attunement", "Barbarian (Totem Warrior)", MIN, "self", { fx: { fly: "speed" }, note: "While it rages, in short bursts: it falls if it ends its turn in the air." }),
  feature("Intimidating Presence", "Barbarian (Berserker)", NEXT_END, "foe", { most: 1, save: WIS, when: "end", conds: ["frightened"], note: "An action on each later turn keeps it going. Ends if it ends its turn out of the barbarian's sight, or more than 60 feet away." }),
  feature("Storm Aura", "Barbarian (Storm Herald)", (p) => (p.pick === "Tundra" ? LASTS : 0), "any", {
    picks: ["Desert", "Sea", "Tundra"],
    pickName: "Environment",
    num: "Its number (2 to 6, by level)",
    numDefault: 2,
    fx: (p) => (p.pick === "Tundra" ? { temp: p.num } : {}),
    hit: (p) => (p.pick === "Desert" ? { dice: "num", type: "fire" } : p.pick === "Sea" ? blast("1d6", "lightning", DEX) : undefined),
    note: (p) => (p.pick === "Desert" ? "Everyone else within 10 feet, as the rage starts and as a bonus action each turn." : p.pick === "Sea" ? "One other creature within 10 feet, as the rage starts and as a bonus action each turn. 2d6 from 10th level, one more at 15th and 20th." : "Those it chooses within 10 feet, as the rage starts and as a bonus action each turn."),
  }),
  feature("Shielding Storm", "Barbarian (Storm Herald)", LASTS, "ally", { picks: ["Desert", "Sea", "Tundra"], pickName: "Environment", fx: (p) => ({ resist: [p.pick === "Sea" ? "lightning" : p.pick === "Tundra" ? "cold" : "fire"] }), note: "While in the raging barbarian's aura." }),
  feature("Raging Storm", "Barbarian (Storm Herald)", (p) => (p.pick === "Tundra" ? ROUND : LASTS), "foe", { most: 1, save: STR, picks: ["Sea", "Tundra"], pickName: "Environment", conds: (p) => (p.pick === "Tundra" ? [] : ["prone"]), fx: (p) => (p.pick === "Tundra" ? { speed: 0 } : {}) }),
  feature("Rage Beyond Death", "Barbarian (Zealot)", MIN, "self", { note: "0 hit points don't knock it out while it rages. It still makes death saves, but dies of them only when the rage ends." }),
  feature("Form of the Beast", "Barbarian (Beast)", MIN, "self", {
    picks: ["Bite", "Claws", "Tail"],
    pickName: "Weapon",
    note: (p) => (p.pick === "Tail" ? "1d8 piercing, reaching 10 feet. A reaction adds 1d8 to its AC against one attack." : p.pick === "Claws" ? "1d6 slashing each, and one more claw attack with the Attack action." : "1d8 piercing. Once a turn a hit with it gives back its proficiency bonus in hit points, while it has fewer than half."),
  }),
  feature("Call the Hunt", "Barbarian (Beast)", MIN, "ally", { fx: { damage: [{ dice: "1d6", by: ["weapon"], offer: true, when: "once a turn" }, { dice: "1d6", by: ["spell"], offer: true, when: "once a turn" }] }, note: "Until the rage ends. The barbarian has 5 temporary hit points for each one who joins." }),
  feature("Bolstering Magic", "Barbarian (Wild Magic)", TEN, "ally", { most: 1, fx: { attack: die(3), check: die(3) } }),
  feature("Wild Surge", "Barbarian (Wild Magic)", MIN, "self", {
    picks: ["1 Tendrils", "2 Teleport", "3 Spirit", "4 Weapon", "5 Retribution", "6 Lights", "7 Vines", "8 Bolt of light"],
    pickName: "Surge (d8)",
    fx: (p): Fx => (p.pick.startsWith("1") ? { temp: "1d12" } : p.pick.startsWith("6") ? { ac: 1 } : {}),
    note: (p) =>
      ({
        "1": "Those it chooses within 30 feet make a Constitution save or take 1d12 necrotic damage.",
        "2": "A bonus action each turn teleports it up to 30 feet while it rages.",
        "3": "A spirit appears next to someone within 30 feet and bursts at the end of the turn: 1d6 force damage within 5 feet of it (Dexterity save). Again as a bonus action each turn.",
        "4": "One weapon deals force damage, is light, can be thrown (20/60 feet) and comes back at the end of the turn.",
        "5": "Whoever hits it takes 1d6 force damage.",
        "6": "Allies within 10 feet get it, too.",
        "7": "The ground within 15 feet is difficult terrain for its enemies.",
        "8": "Someone within 30 feet makes a Constitution save, or takes 1d6 radiant damage and is blinded until its next turn. Again as a bonus action each turn.",
      })[p.pick.charAt(0) || "1"] ?? "",
  }),
  feature("Reckless Abandon", "Barbarian (Battlerager)", MIN, "self", TEMP("Constitution modifier", CON, 3, { note: "They go when the rage ends." })),

  // Bard
  feature("Combat Inspiration", "Bard (Valor)", TEN, "ally", { most: 1, as: "Bardic Inspiration", marks: ["Inspired"], picks: ["d6", "d8", "d10", "d12"], pickName: "Die", pickAt: { of: "bard", levels: [1, 5, 10, 15] }, fx: (p) => ({ ...oneDie(sides(p.pick)), damage: { dice: `1${p.pick || "d6"}`, offer: true, once: true } }), note: "Or as a reaction to its AC, against one attack." }),
  feature("Blade Flourish", "Bard (Swords)", ROUND, "self", { when: "end", fx: { feet: 10 }, note: "When it takes the Attack action. Once a turn a hit can add a flourish." }),
  extra("Psychic Blades", "Bard (Whispers)", ["2d6", "3d6", "5d6", "8d6"], [1, 5, 10, 15], "bard", { type: "psychic", when: "once a turn, for a use of Bardic Inspiration" }),
  feature("Mantle of Whispers", "Bard (Whispers)", HOUR, "self", { fx: { check: plus(5, "deception") }, note: "Looks like someone it saw die, and knows what they'd tell a casual acquaintance. The bonus is for keeping up the disguise." }),
  feature("Shadow Lore", "Bard (Whispers)", HOURS(8), "foe", { most: 1, save: WIS, conds: ["charmed"], ends: ["hurt"], note: "Obeys, for fear that its secret gets out, but won't risk its life or fight for the bard." }),
  feature("Mantle of Majesty", "Bard (Glamour)", MIN, "self", { conc: true, note: "Can cast Command as a bonus action each turn, without a slot. Whoever it has charmed fails the save." }),
  feature("Unbreakable Majesty", "Bard (Glamour)", MIN, "self", { ends: ["down"], note: "Whoever attacks it for the first time in a turn makes a Charisma save, or must choose someone else. Whoever makes it has disadvantage on saves against its spells on its next turn. Ends if it's incapacitated." }),
  feature("Universal Speech", "Bard (Eloquence)", HOUR, "ally", { note: "Understands the bard, whatever languages it knows." }),
  feature("Spirit Tale", "Bard (Spirits)", (p) => (p.pick === "Clever Animal" ? TEN : p.pick === "Avenger" ? MIN : ["Beguiler", "Phantom", "Mind-Bender"].includes(p.pick) ? ROUND : LASTS), "any", {
    most: 1,
    countOn: "target",
    when: "end",
    picks: ["Clever Animal", "Beloved Friends", "Avenger", "Traveler", "Beguiler", "Phantom", "Mind-Bender"],
    pickName: "Tale",
    num: "Rolled on the die, with what's added",
    numDefault: 4,
    save: (p) => (p.pick === "Beguiler" ? WIS : p.pick === "Mind-Bender" ? INT : undefined),
    conds: (p) => (p.pick === "Beguiler" ? ["incapacitated"] : p.pick === "Phantom" ? ["invisible"] : p.pick === "Mind-Bender" ? ["stunned"] : []),
    ends: (p) => (p.pick === "Traveler" ? ["temp"] : p.pick === "Phantom" ? ["attack"] : []),
    fx: (p): Fx => (p.pick === "Clever Animal" ? { check: say("can add a Bardic Inspiration die to Intelligence, Wisdom and Charisma checks", INT, WIS, CHA) } : p.pick === "Beloved Friends" ? { temp: p.num } : p.pick === "Traveler" ? { temp: p.num, feet: 10, ac: 1 } : {}),
    note: (p) =>
      ({
        "Clever Animal": "",
        "Beloved Friends": "It and one more creature: the die + the bard's Charisma modifier.",
        Avenger: `Whoever hits it with a melee attack takes ${p.num} force damage.`,
        Traveler: "The die + the bard's level, and the rest for as long as it has them.",
        Beguiler: "And two rolls of the die in psychic damage.",
        Phantom: "Whoever it hits takes the die in necrotic damage, and is frightened of it until the end of their next turn.",
        "Mind-Bender": "And three rolls of the die in psychic damage.",
      })[p.pick] ?? "",
  }),

  // Cleric
  feature("Steps of Night", "Cleric (Twilight)", MIN, "self", { fx: { fly: "speed" }, note: "Started in dim light or darkness." }),
  feature("Eyes of Night", "Cleric (Twilight)", HOUR, "ally", { fx: { senses: ["darkvision 300 feet"] }, note: "As many creatures as the cleric's Wisdom modifier." }),
  feature("Dampen Elements", "Cleric (Nature)", ROUND, "ally", { most: 1, picks: ["Acid", "Cold", "Fire", "Lightning", "Thunder"], pickName: "Damage", fx: (p) => ({ resist: [low(p.pick || "Fire")] }), note: "Only the damage that set off the reaction: end it after that." }),
  feature("Order's Wrath", "Cleric (Order)", ROUND, "foe", { most: 1, note: "The next hit against it by one of the cleric's allies deals 2d8 more psychic damage, and ends this." }),
  feature("Read Thoughts", "Cleric (Knowledge)", MIN, "foe", { most: 1, save: WIS, note: "The cleric can read its surface thoughts within 60 feet. An action ends that to cast Suggestion on it without a slot, and it fails the save." }),
  extra("Divine Strike", "Cleric", ["1d8", "2d8"], [1, 14], "cleric", { by: ["weapon"], when: "once a turn" }, { also: ["Blessed Strikes"], note: "Of the kind of damage its domain gives." }),
  feature("Protective Bond", "Cleric (Peace)", TEN, "ally", { note: "With Emboldening Bond, a reaction teleports it next to a bonded creature within 30 feet that's about to take damage, to take it instead." }),

  // Druid
  feature("Cosmic Omen", "Druid (Stars)", ROUND, "any", { most: 1, picks: ["Weal", "Woe"], pickName: "Omen", fx: (p): Fx => (p.pick === "Woe" ? { attack: { die: -6, once: true }, check: { die: -6, once: true }, save: { die: -6, once: true } } : oneDie(6)), note: "A reaction to a roll within 30 feet of the druid." }),
  feature("Hearth of Moonlight and Shadow", "Druid (Dreams)", LASTS, "ally", { fx: { check: plus(5, "stealth", "perception") }, note: "Within 30 feet of the middle of the camp, during a rest. Its fires can't be seen from outside." }),
  feature("Nature's Sanctuary", "Druid (Land)", LASTS, "self", { note: "Beasts and plants make a Wisdom save before they attack it, or must choose someone else." }),
  feature("Guardian Spirit", "Druid (Shepherd)", LASTS, "ally", { num: "Half the druid's level", numFrom: "druid / 2", numDefault: 5, fx: (p) => ({ turn: { at: "end", heal: Math.max(1, p.num) } }), note: "Beasts and fey the druid summoned, in the aura of the Spirit Totem." }),

  // Fighter
  feature("Action Surge", "Fighter", ROUND, "self", { when: "end", note: "One more action this turn." }),
  feature("Superiority Die (damage)", "Fighter (Battle Master)", ROUND, "self", { when: "end", also: ["Brace", "Disarming Attack", "Lunging Attack", "Maneuvering Attack", "Pushing Attack", "Quick Toss", "Riposte"], ...SUPERIORITY, fx: (p) => ({ damage: { dice: `1${p.pick || "d8"}`, offer: true, once: true } }) }),
  feature("Ambush", "Fighter (Battle Master)", ROUND, "self", { when: "end", ...SUPERIORITY, fx: (p) => ({ check: { die: sides(p.pick, 8), offer: true, once: true, of: ["stealth", "initiative"] } }) }),
  feature("Commanding Presence", "Fighter (Battle Master)", ROUND, "self", { when: "end", ...SUPERIORITY, fx: (p) => ({ check: { die: sides(p.pick, 8), offer: true, once: true, of: ["intimidation", "performance", "persuasion"] } }) }),
  feature("Tactical Assessment", "Fighter (Battle Master)", ROUND, "self", { when: "end", ...SUPERIORITY, fx: (p) => ({ check: { die: sides(p.pick, 8), offer: true, once: true, of: ["history", "insight", "investigation"] } }) }),
  feature("Trip Attack", "Fighter (Battle Master)", LASTS, "foe", { most: 1, save: STR, conds: ["prone"], note: "Large or smaller. The die is added to the damage." }),
  feature("Survivor", "Fighter (Champion)", LASTS, "self", { num: "5 + Constitution modifier", numFrom: "5 + constitution", numDefault: 8, fx: (p) => ({ turn: { at: "start", heal: Math.max(1, p.num), say: "only with half its hit points or fewer, and not at 0" } }) }),
  feature("Warding Maneuver", "Fighter (Cavalier)", ROUND, "ally", { most: 1, num: "Rolled on the die", numFrom: "1d8", numDefault: 5, fx: (p) => ({ ac: p.num }), note: `${oneAttack} If it hits anyway, its damage is halved.` }),
  extra("Psionic Strike", "Fighter (Psi Warrior)", ["1d6", "1d8", "1d10", "1d12"], [1, 5, 11, 17], "fighter", { type: "force", by: ["weapon"], when: "once a turn, for a Psionic Energy die" }, { num: "Intelligence modifier", numFrom: INT, numDefault: 2, fx: (p) => ({ damage: { dice: p.pick || "1d6", bonus: p.num, type: "force", offer: true, when: "once a turn, for a Psionic Energy die" } }) }),
  feature("Telekinetic Thrust", "Fighter (Psi Warrior)", LASTS, "foe", { most: 1, save: STR, conds: ["prone"], note: "Or moved up to 10 feet instead." }),
  feature("Psi-Powered Leap", "Fighter (Psi Warrior)", ROUND, "self", { when: "end", note: "Flies twice as fast as it walks until the end of the turn." }),
  feature("Manifest Echo", "Fighter (Echo Knight)", LASTS, "self", { note: "Its echo has 1 hit point and AC 14 + its proficiency bonus, and moves 30 feet on its turn. Attacks can come from the echo's space, and 15 feet of movement as a bonus action swaps places with it." }),
  feature("Echo Avatar", "Fighter (Echo Knight)", TEN, "self", { conds: ["blinded", "deafened"], note: "Sees and hears from its echo's space instead, up to 1,000 feet away." }),

  // Monk
  feature("Focused Aim", "Monk", ROUND, "self", { when: "end", picks: ["+2", "+4", "+6"], pickName: "Bonus (1 to 3 ki)", fx: (p) => ({ attack: { bonus: sides(p.pick, 2), offer: true, once: true } }), note: "When an attack misses." }),
  feature("Tranquility", "Monk (Open Hand)", LASTS, "self", { marks: ["Sanctuary"], ends: ["attack", "harm", "rest"], note: "As Sanctuary: whoever targets it with an attack or a harmful spell makes a Wisdom save first, or must choose someone else. Until its next long rest starts." }),
  feature("Quivering Palm", "Monk (Open Hand)", (p) => Math.max(1, p.num) * DAY, "foe", { most: 1, num: "Monk level", numFrom: "monk", numDefault: 17, note: "An action of the monk's ends it: a Constitution save, or it drops to 0 hit points. If it makes the save it takes 10d10 necrotic damage." }),
  feature("Touch of Death (monk)", "Monk (Long Death)", LASTS, "self", TEMP("Wisdom modifier + monk level", "wisdom + monk", 6, { note: "When it drops someone within 5 feet to 0 hit points." })),
  feature("Sun Shield", "Monk (Sun Soul)", LASTS, "self", { num: "5 + Wisdom modifier", numFrom: "5 + wisdom", numDefault: 9, note: (p) => `Bright light for 30 feet. A reaction to a melee hit deals ${p.num} radiant damage to the attacker.` }),
  feature("Wings Unfurled", "Monk (Ascendant Dragon)", ROUND, "self", { when: "end", fx: { fly: "speed" }, note: "With Step of the Wind, until the end of the turn." }),
  feature("Aspect of the Wyrm", "Monk (Ascendant Dragon)", MIN, "ally", { picks: FIVE, pickName: "Damage", fx: (p) => ({ resist: [low(p.pick || "Fire")] }), note: "The monk and allies within 10 feet. (Or its frightful presence: use that.)" }),
  feature("Awakened Astral Self", "Monk (Astral Self)", TEN, "self", { as: "Astral Self", fx: { ac: 2, check: adv("insight", "intimidation"), senses: ["darkvision 120 feet"] }, note: "Three attacks with the Attack action, if all are with the astral arms." }),

  // Paladin
  feature("Divine Smite", "Paladin", LASTS, "self", {
    picks: ["1st-level slot", "2nd-level slot", "3rd-level slot", "4th-level slot"],
    pickName: "Spell slot",
    fx: (p) => ({ damage: { dice: `${slot(p.pick) + 1}d8`, type: "radiant", by: ["weapon", "melee"], offer: true } }),
    note: "1d8 more against fiends and undead. Mark the slot as used on the sheet.",
  }),
  feature("Inspiring Smite", "Paladin (Glory)", LASTS, "ally", TEMP("Its share of 2d8 + paladin level", "2d8 + paladin", 6, { note: "Shared out among those the paladin chooses within 30 feet." })),
  feature("Glorious Defense", "Paladin (Glory)", ROUND, "ally", { most: 1, num: "Charisma modifier", numFrom: CHA, numDefault: 3, fx: (p) => ({ ac: least1(p.num) }), note: `${oneAttack} If it misses, the paladin can attack the attacker.` }),
  feature("Control Undead", "Paladin (Oathbreaker)", DAY, "foe", { most: 1, save: WIS, note: "An undead obeys the paladin. No effect on one whose challenge rating is at least the paladin's level." }),
  feature("Dread Lord", "Paladin (Oathbreaker)", MIN, "ally", { fx: { hitBy: { adv: -1, when: "by creatures that rely on sight" } }, note: "Those the paladin chooses, in the gloom within 30 feet. An enemy frightened of the paladin that starts its turn there takes 4d10 psychic damage. A bonus action strikes someone there for 3d10 + Charisma modifier necrotic." }),
  feature("Emissary of Redemption", "Paladin (Redemption)", LASTS, "self", { fx: { resist: ["all"] }, note: "Whoever hits it takes half that damage as radiant. Neither works against a creature it has attacked, harmed or cast on, until it takes a long rest." }),

  // Ranger
  extra("Colossus Slayer", "Ranger (Hunter)", ["1d8"], [1], "ranger", { by: ["weapon"], when: "once a turn, against someone below their hit point maximum" }),
  feature("Multiattack Defense", "Ranger (Hunter)", ROUND, "self", { fx: { ac: 4 }, note: "Only against the creature that just hit it, for the rest of that turn." }),
  feature("Foe Slayer", "Ranger", LASTS, "self", { num: "Wisdom modifier", numFrom: WIS, numDefault: 3, fx: (p) => ({ attack: { bonus: p.num, by: ["weapon"], offer: true, say: "once a turn, against its favored enemy" }, damage: { bonus: p.num, offer: true, when: "instead of on the attack roll" } }) }),
  feature("Tireless", "Ranger", LASTS, "self", TEMP("1d8 + Wisdom modifier", "1d8 + wisdom", 7)),
  extra("Gathered Swarm", "Ranger (Swarmkeeper)", ["1d6", "1d8"], [1, 11], "ranger", { type: "piercing", by: ["weapon"], when: "once a turn" }, { note: "Or it moves the target 15 feet (Strength save), or itself 5 feet." }),
  extra("Dreadful Strikes", "Ranger (Fey Wanderer)", ["1d4", "1d6"], [1, 11], "ranger", { type: "psychic", by: ["weapon"], when: "once a turn on each creature" }),
  feature("Supernatural Defense", "Ranger (Monster Slayer)", LASTS, "self", { fx: { save: { die: 6, offer: true, say: "against the target of Slayer's Prey" } }, note: "And on checks to escape its grapple." }),
  feature("Spectral Defense", "Ranger (Horizon Walker)", ROUND, "self", { fx: { resist: ["all"] }, note: "Only the damage of the attack that set off the reaction: end it after that." }),
  feature("Shadowy Dodge", "Ranger (Gloom Stalker)", ROUND, "foe", { most: 1, fx: { attack: { adv: -1, once: true } }, note: "A reaction to an attack that doesn't have advantage." }),

  // Rogue
  extra("Sneak Attack", "Rogue", Array.from({ length: 10 }, (_, i) => `${i + 1}d6`), Array.from({ length: 10 }, (_, i) => 2 * i + 1), "rogue", { by: ["weapon"], when: "once a turn, with advantage or an ally next to the target" }, { note: "With a finesse or ranged weapon, and not with disadvantage." }),
  feature("Supreme Sneak", "Rogue (Thief)", ROUND, "self", { when: "end", fx: { check: adv("stealth") }, note: "If it moves no more than half its speed this turn." }),
  feature("Assassinate", "Rogue (Assassin)", ROUND, "self", { when: "end", fx: { attack: { adv: 1, offer: true, say: "against someone who hasn't had a turn yet" } }, note: "A hit on a surprised creature is a critical hit." }),
  feature("Magical Ambush", "Rogue (Arcane Trickster)", ROUND, "foe", { most: 1, fx: { save: { adv: -1, offer: true, once: true, say: "against the spell cast from hiding" } } }),
  feature("Versatile Trickster", "Rogue (Arcane Trickster)", ROUND, "foe", { most: 1, when: "end", fx: { hitBy: { adv: 1, when: "by the rogue" } }, note: "The mage hand distracts it for this turn." }),
  feature("Ambush Master", "Rogue (Scout)", ROUND, "foe", { most: 1, fx: { hitBy: { adv: 1 } }, note: "The first one the rogue hits in the first round." }),
  feature("Elegant Maneuver", "Rogue (Swashbuckler)", ROUND, "self", { when: "end", fx: { check: { adv: 1, once: true, of: ["acrobatics", "athletics"] } } }),
  feature("Psi-Bolstered Knack", "Rogue (Soulknife)", LASTS, "self", { ...PSIONIC("rogue"), fx: (p) => ({ check: { die: sides(p.pick), offer: true } }), note: "When it fails a check it's proficient with. The die is only spent if it then succeeds." }),
  feature("Homing Strikes", "Rogue (Soulknife)", LASTS, "self", { ...PSIONIC("rogue"), fx: (p) => ({ attack: { die: sides(p.pick), offer: true } }), note: "When an attack with its Psychic Blades misses. The die is only spent if it then hits." }),

  // Sorcerer
  feature("Bend Luck", "Sorcerer (Wild Magic)", ROUND, "any", { most: 1, picks: ["Bonus", "Penalty"], fx: (p): Fx => (p.pick === "Penalty" ? { attack: { die: -4, once: true }, check: { die: -4, once: true }, save: { die: -4, once: true } } : oneDie(4)), note: "A reaction for 2 sorcery points." }),
  feature("Heightened Spell", "Sorcerer", ROUND, "foe", { most: 1, fx: { save: { adv: -1, offer: true, once: true, say: "against the spell" } }, note: "For 3 sorcery points." }),
  feature("Hound of Ill Omen", "Sorcerer (Shadow)", 5 * MIN, "foe", { most: 1, fx: { save: say("disadvantage against the sorcerer's spells, while the hound is within 5 feet") }, note: "The hound always knows where it is." }),
  feature("Otherworldly Wings", "Sorcerer (Divine Soul)", LASTS, "self", { fx: { fly: 30 } }),
  feature("Wind Soul", "Sorcerer (Storm)", HOUR, "ally", { fx: { fly: 30 }, note: "Up to 3 + the sorcerer's Charisma modifier creatures, while its own flying speed is 30 feet." }),

  // Warlock
  extra("Eldritch Smite", "Warlock", ["2d8", "3d8", "4d8", "5d8", "6d8"], [1, 3, 5, 7, 9], "warlock", { type: "force", by: ["weapon"], when: "once a turn, with the pact weapon" }, { note: "A Huge or smaller target can be knocked prone, too. Mark the slot as used on the sheet." }),
  feature("One with Shadows", "Warlock", LASTS, "self", { conds: ["invisible"], ends: ["attack", "cast"], note: "In dim light or darkness. Ends when it moves, or takes an action or a reaction." }),
  feature("Ghostly Gaze", "Warlock", MIN, "self", { conc: true, fx: { senses: ["sees through solid things within 30 feet"] }, note: "With darkvision there, if it hasn't any." }),
  feature("Celestial Resilience", "Warlock (Celestial)", LASTS, "ally", TEMP("Warlock level + Charisma modifier", "warlock + charisma", 8, { note: "The warlock. Up to five others get half its level + its Charisma modifier." })),
  feature("Searing Vengeance", "Warlock (Celestial)", ROUND, "foe", { when: "end", conds: ["blinded"], hit: { dice: "2d8+num", type: "radiant" }, note: "Those the warlock chooses within 30 feet, as it springs up again with half its hit points in place of a death save." }),
  feature("Hurl Through Hell", "Warlock (Fiend)", NEXT_END, "foe", { most: 1, when: "end", conds: ["incapacitated"], hit: { dice: "10d10", type: "psychic" }, note: "Gone until then. The damage comes as it returns, and not for fiends." }),
  feature("Genie's Wrath", "Warlock (Genie)", LASTS, "self", { num: "Proficiency bonus", numFrom: "proficiency", numDefault: 3, fx: (p) => either(p.num, "once a turn"), note: "Bludgeoning, thunder, fire or cold damage, by the kind of genie." }),

  // Wizard
  feature("Arcane Deflection", "Wizard (War Magic)", NEXT_END, "self", { when: "end", picks: ["AC", "Saving throw"], fx: (p): Fx => (p.pick === "Saving throw" ? { save: { bonus: 4, offer: true, once: true } } : {}), note: (p) => `${p.pick === "Saving throw" ? "A reaction to a failed save." : "+2 AC against the attack that set off the reaction."} Until then it can cast nothing but cantrips.` }),
  feature("Power Surge", "Wizard (War Magic)", LASTS, "self", { num: "Half its wizard level", numFrom: "wizard / 2", numDefault: 3, fx: (p) => ({ damage: { bonus: Math.max(1, p.num), type: "force", by: ["spell"], offer: true, when: "once a turn, for a power surge" } }) }),
  feature("Song of Victory", "Wizard (Bladesinging)", MIN, "self", { num: "Intelligence modifier", numFrom: INT, numDefault: 5, fx: (p) => ({ damage: { bonus: least1(p.num), by: ["weapon", "melee"] } }), note: "While the Bladesong lasts." }),
  feature("Portent", "Wizard (Divination)", LASTS, "self", { num: "The foretold number", numDefault: 10, note: (p) => `Before an attack roll, a save or a check that it can see, it can put this ${p.num} in the d20's place. Once a turn, and each number once.` }),
  feature("The Third Eye", "Wizard (Divination)", LASTS, "self", {
    picks: ["Darkvision", "Ethereal Sight", "Greater Comprehension", "See Invisibility"],
    pickName: "Power",
    ends: ["rest"],
    fx: (p): Fx => (p.pick === "Greater Comprehension" ? {} : { senses: [p.pick === "Ethereal Sight" ? "sees into the Ethereal Plane within 60 feet" : p.pick === "See Invisibility" ? "sees invisible things within 10 feet" : "darkvision 60 feet"] }),
    note: (p) => `${p.pick === "Greater Comprehension" ? "Can read any language. " : ""}Until it's incapacitated or takes a rest.`,
  }),
  feature("Command Undead", "Wizard (Necromancy)", LASTS, "foe", { most: 1, save: CHA, note: "An undead is friendly to the wizard and obeys, until this is used on another. With Intelligence 8 or more it has advantage on the save, and with 12 or more it tries again every hour." }),
  feature("Event Horizon", "Wizard (Graviturgy)", MIN, "foe", { conc: true, fx: { turn: { at: "start", damage: "2d10", type: "force", save: STR, half: true } }, note: "Enemies that start their turn within 30 feet of the wizard. Those who fail can't move until their next turn, and for the others each foot costs 2 more." }),

  // Artificer
  extra("Arcane Jolt", "Artificer (Battle Smith)", ["2d6", "4d6"], [1, 15], "artificer", { type: "force", by: ["weapon"], when: "once a turn, with a magic weapon" }, { note: "Or it heals someone within 30 feet of the target as much instead." }),
  feature("Perfected Armor", "Artificer (Armorer)", ROUND, "foe", { most: 1, fx: { attack: say("disadvantage against the artificer"), hitBy: { adv: 1, once: true } }, note: "Lit up by the Lightning Launcher. The hit that uses the advantage deals 1d6 more lightning damage." }),
  feature("Restorative Reagents", "Artificer (Alchemist)", LASTS, "ally", TEMP("2d6 + Intelligence modifier", "2d6 + intelligence", 10, { most: 1, note: "For drinking one of its elixirs." })),

  // Races
  feature("Shell Defense", "Race (Tortle)", LASTS, "self", { marks: ["Shell Defense"], conds: ["prone"], fx: { ac: 4, save: [adv(STR, CON), { adv: -1, of: [DEX] }], speed: 0, cant: ["act", "react"] }, note: "Only a bonus action to come out." }),
  feature("Fey Step", "Race (Eladrin)", (p) => (p.pick === "Winter" ? NEXT_END : MIN), "foe", { save: WIS, picks: ["Autumn", "Winter"], pickName: "Season", when: "end", conds: (p) => [p.pick === "Winter" ? "frightened" : "charmed"], ends: (p) => (p.pick === "Winter" ? [] : ["hurt"]), note: (p) => (p.pick === "Winter" ? "One creature within 5 feet of where it leaves." : "Up to two creatures within 10 feet of where it arrives.") }),
  feature("Blessing of the Raven Queen", "Race (Shadar-kai)", ROUND, "self", { fx: { resist: ["all"] }, note: "After teleporting up to 30 feet." }),
  feature("Chromatic Warding", "Race (Dragonborn)", MIN, "self", { picks: FIVE, pickName: "Damage", fx: (p) => ({ immune: [low(p.pick || "Fire")] }) }),
  feature("Gem Flight", "Race (Dragonborn)", MIN, "self", { fx: { fly: "speed" }, note: "Can hover." }),
  feature("Enervating Breath", "Race (Dragonborn)", ROUND, "foe", { save: CON, conds: ["incapacitated"] }),
  feature("Repulsion Breath", "Race (Dragonborn)", LASTS, "foe", { save: STR, conds: ["prone"], note: "And pushed 20 feet away." }),
  feature("Adrenaline Rush", "Race (Orc)", LASTS, "self", TEMP("Proficiency bonus", "proficiency", 3, { note: "With a Dash as a bonus action." })),
  feature("Hungry Jaws", "Race (Lizardfolk)", LASTS, "self", TEMP("Constitution modifier", CON, 2, { note: "With a bite as a bonus action." })),
  feature("Fury of the Small", "Race (Goblin)", LASTS, "self", { num: "Its level", numFrom: "level", numDefault: 3, fx: (p) => either(p.num, "against someone larger than it", { once: true }) }),
  feature("Surprise Attack", "Race (Bugbear)", ROUND, "self", { when: "end", fx: { damage: { dice: "2d6", offer: true, once: true, when: "against someone surprised, in the first round" } } }),
  feature("Saving Face", "Race (Hobgoblin)", LASTS, "self", { num: "Allies in sight within 30 feet (up to 5)", numDefault: 3, fx: (p) => ({ attack: { bonus: p.num, offer: true, once: true }, check: { bonus: p.num, offer: true, once: true }, save: { bonus: p.num, offer: true, once: true } }), note: "When it misses or fails." }),
  feature("Built for Success", "Race (Autognome)", LASTS, "self", { fx: { attack: { die: 4, offer: true }, check: { die: 4, offer: true }, save: { die: 4, offer: true } }, note: "After the roll. As often as its proficiency bonus between long rests." }),
  feature("Lucky Footwork", "Race (Harengon)", LASTS, "self", { fx: { save: { die: 4, offer: true, of: [DEX] } }, note: "A reaction to a failed save, unless it's prone or can't move." }),
  feature("Knowledge from a Past Life", "Race (Reborn)", LASTS, "self", { fx: { check: { die: 6, offer: true, say: "with a skill" } }, note: "As often as its proficiency bonus between long rests." }),
  feature("Vampiric Bite", "Race (Dhampir)", LASTS, "self", { num: "The bite's damage", numDefault: 4, fx: (p) => ({ attack: { bonus: p.num, offer: true, once: true }, check: { bonus: p.num, offer: true, once: true } }), note: "Or it regained that many hit points instead." }),
  feature("Draconic Cry", "Race (Kobold)", ROUND, "foe", { fx: { hitBy: { adv: 1, when: "by the kobold and its allies" } }, note: "Enemies within 10 feet that could hear it." }),
  feature("Poisonous Skin", "Race (Grung)", MIN, "foe", { most: 1, save: CON, dc: 12, conds: ["poisoned"], again: eachEnd(CON), note: "For touching or grappling it." }),

  // Feats
  feature("War Caster", "Feat", LASTS, "self", { fx: { save: adv("concentration") }, note: "Only if the sheet doesn't count it already." }),
  feature("Shield Master", "Feat", LASTS, "self", { fx: { save: { bonus: 2, of: [DEX], offer: true, say: "against something that targets only it" } }, note: "With a plain shield in hand; more with a magic one. If it makes a save for half damage, a reaction avoids all of it." }),
  feature("Mounted Combatant", "Feat", LASTS, "self", { fx: { attack: { adv: 1, by: ["melee"], offer: true, say: "against someone on foot who's smaller than the mount" } }, note: "Attacks on the mount can be turned on its rider. A save for half damage leaves the mount unhurt, and a failed one takes half." }),
  feature("Grappler", "Feat", LASTS, "self", { fx: { attack: { adv: 1, offer: true, say: "against someone it's grappling" } } }),
  feature("Mage Slayer", "Feat", LASTS, "self", { fx: { save: say("advantage against spells cast from within 5 feet") }, note: "Whoever it damages has disadvantage on the save to keep concentrating." }),
  feature("Charger", "Feat", ROUND, "self", { when: "end", fx: { damage: { bonus: 5, by: ["weapon", "melee"], offer: true, once: true, when: "after 10 feet straight at the target" } }, note: "On the attack it makes as a bonus action after a Dash." }),
  feature("Poisoner", "Feat", NEXT_END, "foe", { most: 1, when: "end", save: CON, dc: 14, conds: ["poisoned"], hit: dodge("2d8", "poison", CON) }),
  feature("Flames of Phlegethos", "Feat", NEXT_END, "self", { when: "end", note: "Wreathed in flames that don't burn it, bright for 30 feet. Whoever hits it with a melee attack from within 5 feet takes 1d4 fire damage." }),
  feature("Reactive Resistance", "Feat", ROUND, "self", { picks: FIVE, pickName: "Damage", fx: (p) => ({ resist: [low(p.pick || "Fire")] }), note: "Only the damage that set off the reaction: end it after that." }),
  feature("Protective Wings", "Feat", ROUND, "ally", { most: 1, num: "Proficiency bonus", numFrom: "proficiency", numDefault: 3, fx: (p) => ({ ac: p.num }), note: oneAttack }),
  feature("Chef's Treat", "Feat", LASTS, "ally", TEMP("Proficiency bonus", "proficiency", 3, { most: 1 })),
];
