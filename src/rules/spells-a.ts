/** The Player's Handbook's spells, A to G. The free rules' names for some are in `also`. */
import type { EffectDef } from "./types";
import { BPS, CHA, CON, DAY, DEX, HOUR, HOURS, INT, LASTS, MIN, NEXT_END, ROUND, STR, TEN, WIS, adv, blast, byAction, conc, cure, die, dis, disBy, dodge, eachEnd, instant, ray, say, spell, upTo } from "./build";

const ELEMENTS = ["Acid", "Cold", "Fire", "Lightning", "Thunder"];
const SIX = ["Strength", "Dexterity", "Constitution", "Intelligence", "Wisdom", "Charisma"];
const low = (s: string) => s.toLowerCase();

export const SPELLS_A: EffectDef[] = [
  instant("Acid Splash", 0, { hit: dodge("1d6", "acid", DEX, undefined, { cantrip: true }) }),
  spell("Aid", 2, HOURS(8), "ally", { most: 3, scales: true, fx: (p) => ({ maxHp: 5 * Math.max(1, p.level - 1), heals: 5 * Math.max(1, p.level - 1) }), note: "Current hit points go up by the same amount." }),
  spell("Alarm", 1, HOURS(8), "none", { note: "Wards a door, window or area: an alarm when something Tiny or larger touches or enters it." }),
  conc("Alter Self", 2, HOUR, "self", {
    picks: ["Aquatic Adaptation", "Change Appearance", "Natural Weapons"],
    fx: (p) => (p.pick === "Aquatic Adaptation" ? { swim: "speed" } : p.pick === "Natural Weapons" ? { attack: { say: "+1 with an unarmed strike, which deals 1d6 + 1 magical damage" } } : {}),
    note: (p) => (p.pick === "Aquatic Adaptation" ? "Breathes underwater. An action swaps to another option." : p.pick === "Natural Weapons" ? "Claws, fangs, spines or horns. An action swaps to another option." : "Looks like someone else, of the same size and basic shape. An action swaps to another option."),
  }),
  spell("Animal Friendship", 1, DAY, "foe", { most: upTo(1), scales: true, save: WIS, conds: ["charmed"], note: "A beast with Intelligence 3 or less. Ends if the caster or their companions harm it." }),
  spell("Animal Messenger", 2, DAY, "none", { scales: true, note: "A Tiny beast carries a message of up to 25 words to a place it can reach. 48 more hours for each slot level above 2nd." }),
  conc("Animal Shapes", 8, DAY, "ally", { note: "Turned into a Large or smaller beast of challenge rating 4 or lower, with its statistics and hit points. Reverts at 0 hit points; damage left over carries on to its own." }),
  instant("Animate Dead", 3, "Raises a skeleton or zombie, which obeys for 24 hours. Two more for each slot level above 3rd."),
  conc("Animate Objects", 5, MIN, "none", { note: "Up to ten nonmagical objects come to life and obey. Two more for each slot level above 5th." }),
  conc("Antilife Shell", 5, HOUR, "self", { note: "Living creatures (not undead or constructs) can't pass or reach through the barrier 10 feet around the caster." }),
  conc("Antimagic Field", 8, HOUR, "self", { note: "Magic doesn't work within 10 feet of the caster: spells and magic items are suppressed there." }),
  spell("Antipathy/Sympathy", 8, 10 * DAY, "any", {
    pickIsName: true,
    picks: ["Antipathy", "Sympathy"],
    save: WIS,
    conds: (p) => (p.pick === "Sympathy" ? [] : ["frightened"]),
    note: (p) => (p.pick === "Sympathy" ? "Must move to the target by the safest route and won't willingly leave it." : "Must move away from the target by the safest route. Frightened within 60 feet of it or in sight of it."),
  }),
  conc("Arcane Eye", 4, HOUR, "none", { note: "An invisible eye with darkvision that the caster sees through." }),
  conc("Arcane Gate", 6, TEN, "none", { note: "Two linked portals up to 500 feet apart." }),
  spell("Arcane Lock", 2, LASTS, "none", { note: "A door, gate or chest is locked by magic: +10 to the DC to break or pick it." }),
  spell("Armor of Agathys", 1, HOUR, "self", { scales: true, marks: ["Armor of Agathys"], ends: ["temp"], fx: (p) => ({ temp: 5 * p.level }), note: (p) => `Whoever hits it with a melee attack takes ${5 * p.level} cold damage.` }),
  spell("Arms of Hadar", 1, ROUND, "foe", { scales: true, save: STR, countOn: "target", fx: { cant: ["react"] }, hit: blast("2d6", "necrotic", STR, "1d6") }),
  spell("Astral Projection", 9, LASTS, "ally", { most: 9, note: "Its spirit travels the Astral Plane while its body lies unconscious, in suspended animation." }),
  instant("Augury", 2, "An omen about the next 30 minutes: weal, woe, both or nothing."),
  conc("Aura of Life", 4, TEN, "ally", { fx: { resist: ["necrotic"], turn: { at: "start", say: "at 0 hit points it regains 1" } }, note: "Within 30 feet of the caster. Its hit point maximum can't be reduced." }),
  conc("Aura of Purity", 4, TEN, "ally", { fx: { resist: ["poison"], save: say("advantage against being blinded, charmed, deafened, frightened, paralyzed, poisoned or stunned") }, note: "Within 30 feet of the caster. It can't become diseased." }),
  conc("Aura of Vitality", 3, MIN, "self", { hit: cure("2d6"), note: "A bonus action each turn heals one creature within 30 feet 2d6 hit points." }),
  instant("Awaken", 5, "A beast or plant gains Intelligence 10 and speech, and is charmed by the caster for 30 days."),

  conc("Bane", 1, MIN, "foe", { most: upTo(3), scales: true, save: CHA, marks: ["Baned"], also: ["Baned"], fx: { attack: die(-4), save: die(-4) } }),
  conc("Banishing Smite", 5, MIN, "self", { fx: { damage: { dice: "5d10", type: "force", offer: true, once: true } }, note: "If that leaves the target with 50 hit points or fewer, it's banished while the spell lasts." }),
  conc("Banishment", 4, MIN, "foe", { most: upTo(1, 1, 4), scales: true, save: CHA, conds: ["incapacitated"], note: "In a harmless demiplane. A creature from another plane goes home instead, for good if the spell lasts the full minute." }),
  conc("Barkskin", 2, HOUR, "ally", { most: 1, fx: { acLeast: 16 } }),
  conc("Beacon of Hope", 3, MIN, "ally", { fx: { save: adv(WIS, "death") }, note: "Healing gives it the most hit points it can." }),
  conc("Beast Sense", 2, HOUR, "ally", { most: 1, note: "The caster can see and hear through a willing beast's senses, blind and deaf to their own surroundings meanwhile." }),
  spell("Bestow Curse", 3, (p) => (p.level >= 9 ? LASTS : p.level >= 7 ? DAY : p.level >= 5 ? HOURS(8) : p.level >= 4 ? TEN : MIN), "foe", {
    most: 1,
    scales: true,
    conc: (p) => p.level < 5,
    save: WIS,
    picks: [...SIX.map((a) => `${a} disadvantage`), "Attacks against the caster", "Loses its action", "Extra damage"],
    pickName: "Curse",
    fx: (p) => {
      const ability = SIX.find((a) => p.pick.startsWith(a));
      if (ability) return { check: dis(low(ability)), save: dis(low(ability)) };
      if (p.pick === "Attacks against the caster") return { attack: say("disadvantage against the caster") };
      if (p.pick === "Loses its action") return { turn: { at: "start", save: WIS, say: "on a failure it wastes its action doing nothing" } };
      return {};
    },
    mine: (p) => (p.pick === "Extra damage" ? { damage: [{ dice: "1d8", type: "necrotic", by: ["weapon"], offer: true, when: "against the cursed target" }, { dice: "1d8", type: "necrotic", by: ["spell"], offer: true, when: "against the cursed target" }] } : {}),
    note: "Remove Curse ends it.",
  }),
  conc("Bigby's Hand", 5, MIN, "none", { also: ["Arcane Hand"], scales: true, hit: ray("4d8", "force", "melee", "2d8"), note: "A Large hand of force: clenched fist (4d8 force), forceful hand, grasping hand (2d6 + modifier bludgeoning) or interposing hand (half cover)." }),
  conc("Black Tentacles", 4, MIN, "foe", { also: ["Evard's Black Tentacles"], save: DEX, conds: ["restrained"], again: byAction(STR), hit: dodge("3d6", "bludgeoning", DEX), fx: { turn: { at: "start", damage: "3d6", type: "bludgeoning" } }, note: "A Strength or Dexterity check (its choice) as an action frees it. The area is difficult terrain." }),
  conc("Blade Barrier", 6, TEN, "none", { hit: blast("6d10", "slashing", DEX), fx: { turn: { at: "start", damage: "6d10", type: "slashing", save: DEX, half: true } }, note: "A wall of blades: three-quarters cover, and difficult terrain." }),
  spell("Blade Ward", 0, NEXT_END, "self", { when: "end", fx: { resist: BPS }, note: "Against weapon attacks." }),
  conc("Bless", 1, MIN, "ally", { most: upTo(3), scales: true, marks: ["Blessed"], also: ["Blessed"], fx: { attack: die(4), save: die(4) } }),
  instant("Blight", 4, { hit: blast("8d8", "necrotic", CON, "1d8"), note: "No effect on undead and constructs. A plant has disadvantage and takes the most it can." }),
  conc("Blinding Smite", 3, MIN, "self", { then: "Blinded by a smite", fx: { damage: { dice: "3d8", type: "radiant", by: ["weapon", "melee"], offer: true, once: true } }, note: "The target makes a Constitution save or is blinded." }),
  conc("Blinded by a smite", 3, MIN, "foe", { most: 1, save: CON, conds: ["blinded"], again: eachEnd(CON), note: "From Blinding Smite." }),
  spell("Blindness/Deafness", 2, MIN, "foe", { most: upTo(1, 1, 2), scales: true, save: CON, picks: ["Blindness", "Deafness"], pickIsName: true, conds: (p) => [p.pick === "Deafness" ? "deafened" : "blinded"], again: eachEnd(CON) }),
  spell("Blink", 3, MIN, "self", { marks: ["Blink"], fx: { turn: { at: "end", say: "roll a d20: on 11 or higher it vanishes to the Ethereal Plane until the start of its next turn" } } }),
  conc("Blur", 2, MIN, "self", { also: ["Blurred"], marks: ["Blur"], fx: { hitBy: { adv: -1, when: "unless the attacker doesn't rely on sight" } } }),
  conc("Branding Smite", 2, MIN, "self", { scales: true, fx: (p) => ({ damage: { dice: `${p.level}d6`, type: "radiant", offer: true, once: true } }), note: "The target sheds dim light and can't be invisible while the spell lasts." }),
  instant("Burning Hands", 1, { hit: blast("3d6", "fire", DEX, "1d6") }),

  conc("Call Lightning", 3, TEN, "self", { scales: true, hit: blast("3d10", "lightning", DEX, "1d10"), note: "An action each turn calls another bolt. 1d10 more in a storm that's already there." }),
  conc("Calm Emotions", 2, MIN, "any", { save: CHA, picks: ["No charm or fear", "Indifferent"], fx: (p) => (p.pick === "Indifferent" ? {} : { cantBe: ["charmed", "frightened"] }), note: (p) => (p.pick === "Indifferent" ? "Indifferent to creatures it's hostile to, until it's attacked or sees its friends harmed." : "Being charmed or frightened is suppressed, and comes back when the spell ends.") }),
  instant("Chain Lightning", 6, { hit: blast("10d8", "lightning", DEX), note: "Up to three more targets, and one more for each slot level above 6th." }),
  spell("Charm Person", 1, HOUR, "foe", { most: upTo(1), scales: true, save: WIS, conds: ["charmed"], note: "Advantage on the save if it's fighting the caster's side. Ends if they harm it, and it then knows it was charmed." }),
  spell("Chill Touch", 0, ROUND, "foe", { most: 1, attack: "ranged", hit: ray("1d8", "necrotic", "ranged", undefined, { cantrip: true }), fx: { cant: ["heal"] }, note: "An undead has disadvantage on attacks against the caster, too." }),
  instant("Chromatic Orb", 1, { picks: ["Acid", "Cold", "Fire", "Lightning", "Poison", "Thunder"], pickName: "Damage", scales: true, hit: (p) => ray("3d8", low(p.pick || "Acid"), "ranged", "1d8") }),
  instant("Circle of Death", 6, { hit: blast("8d6", "necrotic", CON, "2d6") }),
  conc("Circle of Power", 5, TEN, "ally", { fx: { save: say("advantage against spells and other magic, and no damage instead of half on a success") }, note: "Within 30 feet of the caster." }),
  conc("Clairvoyance", 3, TEN, "none", { note: "An invisible sensor the caster sees or hears through." }),
  instant("Clone", 8, "Grows a duplicate that the original's soul moves into when it dies."),
  conc("Cloud of Daggers", 2, MIN, "none", { scales: true, hit: { dice: "4d4", type: "slashing", up: "2d4" }, fx: (p) => ({ turn: { at: "start", damage: `${2 * p.level}d4`, type: "slashing" } }), note: "Whoever enters it for the first time on a turn or starts its turn there. No save." }),
  conc("Cloudkill", 5, TEN, "none", { scales: true, hit: blast("5d8", "poison", CON, "1d8"), fx: (p) => ({ turn: { at: "start", damage: `${p.level}d8`, type: "poison", save: CON, half: true } }), note: "Heavily obscured. The fog moves 10 feet away from the caster each turn." }),
  spell("Color Spray", 1, NEXT_END, "foe", { when: "end", scales: true, conds: ["blinded"], hit: { dice: "6d10", up: "2d10", what: "hit points of creatures" }, note: "The creatures with the lowest hit points first." }),
  spell("Command", 1, ROUND, "foe", {
    most: upTo(1),
    scales: true,
    save: WIS,
    countOn: "target",
    when: "end",
    picks: ["Approach", "Drop", "Flee", "Grovel", "Halt"],
    pickName: "Word",
    conds: (p) => (p.pick === "Grovel" ? ["prone"] : []),
    fx: (p) => (p.pick === "Halt" ? { speed: 0, cant: ["act", "move"] } : {}),
    note: (p) =>
      p.pick === "Approach" ? "Moves to the caster by the shortest route, ending its turn within 5 feet." : p.pick === "Drop" ? "Drops what it holds, then ends its turn." : p.pick === "Flee" ? "Spends its turn moving away by the fastest means." : p.pick === "Grovel" ? "Falls prone, then ends its turn." : "",
  }),
  spell("Commune", 5, MIN, "self", { note: "Up to three questions, answered yes or no." }),
  instant("Commune with Nature", 5, "Knowledge of the land within 3 miles."),
  conc("Compelled Duel", 1, MIN, "foe", { most: 1, save: WIS, marks: ["Compelled Duel"], fx: { attack: say("disadvantage against anyone but the caster") }, note: "A Wisdom save each time it tries to move more than 30 feet from the caster. Ends if the caster attacks someone else, or an ally harms it." }),
  spell("Comprehend Languages", 1, HOUR, "self", { note: "Understands any spoken language, and written ones it touches." }),
  conc("Compulsion", 4, MIN, "foe", { save: WIS, again: eachEnd(WIS), note: "Must move the way the caster chooses, if they spend a bonus action. It can act before it moves." }),
  instant("Cone of Cold", 5, { hit: blast("8d8", "cold", CON, "1d8") }),
  conc("Confusion", 4, MIN, "foe", { save: WIS, marks: ["Confused"], also: ["Confused"], again: eachEnd(WIS), fx: { cant: ["react"], turn: { at: "start", say: "1d10: on 1 it moves at random and doesn't act, 2–6 it does nothing, 7–8 it attacks someone at random within reach, 9–10 it acts normally" } } }),
  conc("Conjure Animals", 3, HOUR, "none", { note: "Fey spirits as beasts that obey: one of challenge rating 2, two of 1, four of 1/2 or eight of 1/4. Twice as many with a 5th-level slot, three times with 7th, four with 9th." }),
  instant("Conjure Barrage", 3, { hit: { dice: "3d8", save: DEX, half: true }, note: "The damage is the weapon's or ammunition's type." }),
  conc("Conjure Celestial", 7, HOUR, "none", { note: "A celestial of challenge rating 4 or lower (5 with a 9th-level slot) that obeys." }),
  conc("Conjure Elemental", 5, HOUR, "none", { note: "An elemental of challenge rating 5 or lower that obeys. If concentration breaks it turns on the caster." }),
  conc("Conjure Fey", 6, HOUR, "none", { note: "A fey creature (or a spirit as a beast) of challenge rating 6 or lower. If concentration breaks it turns on the caster." }),
  conc("Conjure Minor Elementals", 4, HOUR, "none", { note: "Elementals that obey: one of challenge rating 2, two of 1, four of 1/2 or eight of 1/4. Twice as many with a 6th-level slot, three times with 8th." }),
  instant("Conjure Volley", 5, { hit: { dice: "8d8", save: DEX, half: true }, note: "The damage is the weapon's or ammunition's type." }),
  conc("Conjure Woodland Beings", 4, HOUR, "none", { note: "Fey creatures that obey: one of challenge rating 2, two of 1, four of 1/2 or eight of 1/4. Twice as many with a 6th-level slot, three times with 8th." }),
  spell("Contact Other Plane", 5, (p) => (p.pick === "Failed the save" ? LASTS : MIN), "self", {
    save: INT,
    picks: ["Made the save", "Failed the save"],
    pickName: "Intelligence save, DC 15",
    fx: (p) => (p.pick === "Failed the save" ? { cant: ["act"] } : {}),
    ends: (p) => (p.pick === "Failed the save" ? ["rest"] : []),
    note: (p) => (p.pick === "Failed the save" ? "6d6 psychic damage, and insane until a long rest: can't act, read or understand anyone, and speaks gibberish. Greater Restoration ends it." : "Five questions, answered in a word."),
  }),
  spell("Contagion", 5, 7 * DAY, "foe", {
    most: 1,
    attack: "melee",
    picks: ["Blinding Sickness", "Filth Fever", "Flesh Rot", "Mindfire", "Seizure", "Slimy Doom"],
    pickName: "Disease",
    again: { save: CON, at: "end", times: 3, fails: 3 },
    conds: (p) => (p.pick === "Blinding Sickness" ? ["blinded"] : []),
    fx: (p) => {
      switch (p.pick) {
        case "Blinding Sickness":
          return { check: dis(WIS), save: dis(WIS) };
        case "Filth Fever":
          return { check: dis(STR), save: dis(STR), attack: disBy(STR) };
        case "Flesh Rot":
          return { check: dis(CHA), weak: ["all"] };
        case "Mindfire":
          return { check: dis(INT), save: dis(INT) };
        case "Seizure":
          return { check: dis(DEX), save: dis(DEX), attack: disBy(DEX) };
        default:
          return { check: dis(CON), save: dis(CON) };
      }
    },
    note: (p) => `${p.pick === "Mindfire" ? "Acts as if confused in a fight. " : p.pick === "Slimy Doom" ? "Stunned until the end of its next turn whenever it takes damage. " : ""}Three failed saves and the disease stays for 7 days; three successes and it's over.`,
  }),
  spell("Contingency", 6, 10 * DAY, "self", { note: "A spell of 5th level or lower on the caster goes off by itself when something chosen happens." }),
  spell("Continual Flame", 2, LASTS, "none", { note: "A flame without heat, as bright as a torch." }),
  conc("Control Water", 4, TEN, "none", { note: "Flood, part, redirect or whirl a body of water." }),
  conc("Control Weather", 8, HOURS(8), "none", { note: "Changes the weather within 5 miles." }),
  spell("Cordon of Arrows", 2, HOURS(8), "none", { hit: dodge("1d6", "piercing", DEX), note: "Four pieces of ammunition (two more for each slot level above 2nd) fly at whoever comes within 30 feet." }),
  instant("Counterspell", 3, "Stops a spell of 3rd level or lower (or of the slot's level). A higher one takes an ability check with the caster's spellcasting ability, DC 10 + the spell's level."),
  instant("Create Food and Water", 3, "Food and water for up to fifteen people or five steeds for a day."),
  instant("Create or Destroy Water", 1, "Up to 10 gallons of water, or fog in a 30-foot cube. More with a higher slot."),
  instant("Create Undead", 6, "Up to three ghouls that obey for 24 hours. Stronger undead with a higher slot."),
  spell("Creation", 5, LASTS, "none", { note: "An object of plant matter, stone or metal. How long it lasts depends on the material." }),
  conc("Crown of Madness", 2, MIN, "foe", { most: 1, save: WIS, conds: ["charmed"], again: eachEnd(WIS), note: "Must use its action before moving to attack whoever the caster chooses in reach. The caster spends an action each turn to keep it up." }),
  conc("Crusader's Mantle", 3, MIN, "ally", { fx: { damage: { dice: "1d4", type: "radiant" } }, note: "The caster and allies within 30 feet." }),
  instant("Cure Wounds", 1, { hit: cure("1d8+num", "1d8"), note: "No effect on undead and constructs." }),

  conc("Dancing Lights", 0, MIN, "none", { note: "Up to four torch-sized lights." }),
  conc("Darkness", 2, TEN, "none", { note: "Magical darkness in a 15-foot radius that darkvision doesn't see through: whoever looks into it is as good as blinded." }),
  spell("Darkvision", 2, HOURS(8), "ally", { most: 1, fx: { senses: ["darkvision 60 feet"] } }),
  spell("Daylight", 3, HOUR, "none", { note: "Bright light in a 60-foot radius, and dim light 60 feet beyond." }),
  spell("Death Ward", 4, HOURS(8), "ally", { most: 1, note: "The first time it would drop to 0 hit points, it drops to 1 instead and the spell ends. An effect that would kill it outright does nothing to it, and the spell ends." }),
  conc("Delayed Blast Fireball", 7, MIN, "none", { hit: blast("12d6", "fire", DEX, "1d6"), note: "1d6 more at the end of each of the caster's turns until it goes off." }),
  spell("Demiplane", 8, HOUR, "none", { note: "A shadowy door to a demiplane of its own." }),
  spell("Destructive Wave", 5, LASTS, "foe", { save: CON, conds: ["prone"], picks: ["Radiant", "Necrotic"], pickName: "Second damage", hit: (p) => ({ ...blast("5d6", "thunder", CON), and: blast("5d6", low(p.pick || "Radiant"), CON) }) }),
  conc("Detect Evil and Good", 1, TEN, "self", { note: "Knows if there's an aberration, celestial, elemental, fey, fiend or undead within 30 feet, and where." }),
  conc("Detect Magic", 1, TEN, "self", { note: "Senses magic within 30 feet; an action shows its aura and school." }),
  conc("Detect Poison and Disease", 1, TEN, "self", { note: "Senses poisons, poisonous creatures and diseases within 30 feet." }),
  conc("Detect Thoughts", 2, MIN, "self", { note: "Reads surface thoughts within 30 feet. Probing deeper takes a Wisdom save, and the target knows." }),
  instant("Dimension Door", 4, "Teleports up to 500 feet, with one willing creature. Into an occupied space: 4d6 force damage and nobody goes anywhere."),
  spell("Disguise Self", 1, HOUR, "self", { note: "Looks different. An action to inspect it: Intelligence (Investigation) check against the spell's DC." }),
  instant("Disintegrate", 6, { hit: dodge("10d6 + 40", "force", DEX, "3d6"), note: "At 0 hit points it turns to dust." }),
  conc("Dispel Evil and Good", 5, MIN, "self", { fx: { hitBy: { adv: -1, when: "by celestials, elementals, fey, fiends and undead" } }, note: "Ends when it's used to break an enchantment, or to send such a creature home (melee spell attack, Charisma save)." }),
  instant("Dispel Magic", 3, "Ends spells of 3rd level or lower on a target (or of the slot's level). A higher one takes an ability check with the caster's spellcasting ability, DC 10 + the spell's level."),
  instant("Dissonant Whispers", 1, { hit: blast("3d6", "psychic", WIS, "1d6"), note: "On a failed save it uses its reaction to move as far away as it can." }),
  instant("Divination", 4, "A truthful answer about a goal or event within 7 days."),
  conc("Divine Favor", 1, MIN, "self", { marks: ["Divine Favor"], fx: { damage: { dice: "1d4", type: "radiant" } } }),
  spell("Divine Word", 7, (p) => (p.pick.startsWith("50") ? MIN : p.pick.startsWith("40") ? TEN : HOUR), "foe", {
    save: CHA,
    picks: ["50 or fewer", "40 or fewer", "30 or fewer"],
    pickName: "Its hit points",
    conds: (p) => (p.pick.startsWith("50") ? ["deafened"] : p.pick.startsWith("40") ? ["deafened", "blinded"] : ["blinded", "deafened", "stunned"]),
    note: "At 20 hit points or fewer it dies. A celestial, elemental, fey or fiend is sent home, whatever its hit points.",
  }),
  spell("Dominate Beast", 4, (p) => (p.level >= 7 ? HOURS(8) : p.level === 6 ? HOUR : p.level === 5 ? TEN : MIN), "foe", { conc: true, most: 1, scales: true, save: WIS, conds: ["charmed"], again: { save: WIS, at: "hurt" }, note: "Obeys the caster's commands. Advantage on the first save if it's fighting the caster's side." }),
  spell("Dominate Monster", 8, (p) => (p.level >= 9 ? HOURS(8) : HOUR), "foe", { conc: true, most: 1, scales: true, save: WIS, conds: ["charmed"], again: { save: WIS, at: "hurt" }, note: "Obeys the caster's commands. Advantage on the first save if it's fighting the caster's side." }),
  spell("Dominate Person", 5, (p) => (p.level >= 8 ? HOURS(8) : p.level === 7 ? HOUR : p.level === 6 ? TEN : MIN), "foe", { conc: true, most: 1, scales: true, save: WIS, conds: ["charmed"], again: { save: WIS, at: "hurt" }, note: "Obeys the caster's commands. Advantage on the first save if it's fighting the caster's side." }),
  spell("Dream", 5, HOURS(8), "foe", { most: 1, save: WIS, hit: { dice: "3d6", type: "psychic", save: WIS }, note: "The caster or a messenger enters its dreams. As a nightmare: no benefit from that rest, and 3d6 psychic damage on waking." }),
  instant("Druidcraft", 0, "A small sign of nature: tomorrow's weather, a flower in bloom, a harmless effect."),

  conc("Earthquake", 8, MIN, "foe", { save: DEX, conds: ["prone"], note: "Difficult terrain in a 100-foot radius. A Dexterity save each turn or fall prone, and a Constitution save to keep concentrating." }),
  instant("Eldritch Blast", 0, { hit: ray("1d10", "force", "ranged", undefined, { times: 1, cantrip: true }), note: "Two beams at 5th level, three at 11th, four at 17th, each with its own attack roll." }),
  conc("Elemental Weapon", 3, HOUR, "ally", {
    most: 1,
    scales: true,
    picks: ELEMENTS,
    pickName: "Damage",
    fx: (p) => {
      const n = p.level >= 7 ? 3 : p.level >= 5 ? 2 : 1;
      return { attack: { bonus: n, by: ["weapon"] }, damage: { dice: `${n}d4`, type: low(p.pick || "Fire") } };
    },
    note: "One nonmagical weapon.",
  }),
  conc("Enhance Ability", 2, HOUR, "ally", {
    most: upTo(1, 1, 2),
    scales: true,
    picks: ["Bear's Endurance", "Bull's Strength", "Cat's Grace", "Eagle's Splendor", "Fox's Cunning", "Owl's Wisdom"],
    pickIsName: true,
    marks: (p) => (p.pick ? [p.pick.replace("'", "")] : []),
    fx: (p) => {
      switch (p.pick) {
        case "Bull's Strength":
          return { check: adv(STR) };
        case "Cat's Grace":
          return { check: adv(DEX) };
        case "Eagle's Splendor":
          return { check: adv(CHA) };
        case "Fox's Cunning":
          return { check: adv(INT) };
        case "Owl's Wisdom":
          return { check: adv(WIS) };
        default:
          return { check: adv(CON), temp: "2d6" };
      }
    },
    note: (p) => (p.pick === "Bull's Strength" ? "Carries twice as much." : p.pick === "Cat's Grace" ? "No damage from falling 20 feet or less, if it isn't incapacitated." : ""),
  }),
  conc("Enlarge/Reduce", 2, MIN, "any", {
    also: ["Enlarged", "Reduced"],
    most: 1,
    picks: ["Enlarge", "Reduce"],
    pickIsName: true,
    save: CON,
    fx: (p) => (p.pick === "Reduce" ? { check: dis(STR), save: dis(STR), damage: { dice: "-1d4" } } : { check: adv(STR), save: adv(STR), damage: { dice: "1d4" } }),
    note: (p) => (p.pick === "Reduce" ? "One size smaller, an eighth of the weight. Weapon damage is at least 1. Only an unwilling creature makes the save." : "One size larger, eight times the weight. Only an unwilling creature makes the save."),
  }),
  conc("Ensnaring Strike", 1, MIN, "self", { then: "Ensnared", note: "On the next weapon hit the target makes a Strength save (with advantage if it's Large or larger) or is caught." }),
  conc("Ensnared", 1, MIN, "foe", { most: 1, scales: true, save: STR, conds: ["restrained"], again: byAction(STR), fx: (p) => ({ turn: { at: "start", damage: `${p.level}d6`, type: "piercing" } }), note: "Thorny vines, from Ensnaring Strike. Anyone who can reach it can try to free it." }),
  conc("Entangle", 1, MIN, "foe", { save: STR, conds: ["restrained"], again: byAction(STR), note: "The area is difficult terrain." }),
  spell("Enthrall", 2, MIN, "foe", { save: WIS, fx: { check: say("disadvantage on Perception to notice anyone but the caster", "perception") }, note: "Ends if the caster can't speak or is incapacitated. Advantage on the save if it's fighting them." }),
  spell("Etherealness", 7, HOURS(8), "self", { scales: true, note: "On the Border Ethereal: only what's there affects it, and it moves through solid things. Up to three willing creatures with an 8th-level slot, ten with a 9th." }),
  conc("Expeditious Retreat", 1, TEN, "self", { note: "Can Dash as a bonus action." }),
  conc("Eyebite", 6, MIN, "foe", {
    most: 1,
    save: WIS,
    picks: ["Asleep", "Panicked", "Sickened"],
    again: (p) => (p.pick === "Sickened" ? eachEnd(WIS) : undefined),
    conds: (p) => (p.pick === "Asleep" ? ["unconscious"] : p.pick === "Panicked" ? ["frightened"] : []),
    fx: (p) => (p.pick === "Sickened" ? { attack: dis(), check: dis() } : {}),
    ends: (p) => (p.pick === "Asleep" ? ["hurt"] : []),
    note: (p) => (p.pick === "Asleep" ? "Someone can shake it awake with an action." : p.pick === "Panicked" ? "Must Dash away from the caster. Ends when it's 60 feet away and can't see them." : "The caster can use an action each turn to target another creature."),
  }),
  instant("Fabricate", 4, "Turns raw materials into finished things of the same material."),
  conc("Faerie Fire", 1, MIN, "foe", { save: DEX, also: ["Highlighted", "Outlined"], marks: ["Highlighted"], fx: { hitBy: { adv: 1, when: "if the attacker can see it" }, cantBe: ["invisible"] } }),
  spell("False Life", 1, HOUR, "self", { scales: true, fx: (p) => ({ temp: `1d4 + ${4 + 5 * (p.level - 1)}` }) }),
  conc("Fear", 3, MIN, "foe", { save: WIS, conds: ["frightened"], again: eachEnd(WIS), note: "Drops what it holds and must Dash away from the caster. It only makes the save when it ends its turn out of the caster's sight." }),
  spell("Feather Fall", 1, MIN, "ally", { most: 5, note: "Falls 60 feet a round and lands on its feet without damage." }),
  spell("Feeblemind", 8, LASTS, "foe", { most: 1, save: INT, hit: { dice: "4d6", type: "psychic" }, fx: { scoreTo: { intelligence: 1, charisma: 1 }, cant: ["cast"] }, note: "Can't use magic items, understand language or make itself understood. An Intelligence save every 30 days ends it, as do Greater Restoration, Heal and Wish." }),
  spell("Feign Death", 3, HOUR, "ally", { most: 1, conds: ["blinded", "incapacitated"], fx: { speed: 0, resist: ["all but psychic"] }, note: "Looks dead to every inspection. Diseases and poisons in it are suspended." }),
  instant("Find Familiar", 1, "A spirit in the form of a small animal that obeys. The caster can see and hear through it, and cast touch spells from it."),
  instant("Find Steed", 2, "A spirit in the form of a loyal mount. Spells that target only the caster can target it too."),
  conc("Find the Path", 6, DAY, "self", { note: "Knows how far and in which direction a place it's familiar with is, and the most direct route." }),
  instant("Find Traps", 2, "Senses whether there's a trap within 120 feet and in sight, not where."),
  instant("Finger of Death", 7, { hit: blast("7d8 + 30", "necrotic", CON), note: "A humanoid it kills rises as a zombie under the caster's command." }),
  instant("Fire Bolt", 0, { hit: ray("1d10", "fire", "ranged", undefined, { cantrip: true }) }),
  spell("Fire Shield", 4, TEN, "self", { picks: ["Warm shield", "Chill shield"], fx: (p) => ({ resist: [p.pick === "Chill shield" ? "fire" : "cold"] }), note: (p) => `Whoever hits it with a melee attack from within 5 feet takes 2d8 ${p.pick === "Chill shield" ? "cold" : "fire"} damage.` }),
  instant("Fire Storm", 7, { hit: blast("7d10", "fire", DEX) }),
  instant("Fireball", 3, { hit: blast("8d6", "fire", DEX, "1d6") }),
  conc("Flame Blade", 2, TEN, "self", { scales: true, hit: ray("3d6", "fire", "melee", "1d6", { every: 2 }), note: "A fiery blade in hand: an action makes a melee spell attack." }),
  instant("Flame Strike", 5, { scales: true, hit: { ...blast("4d6", "fire", DEX, "1d6"), and: blast("4d6", "radiant", DEX) }, note: "One more die for each slot level above 5th, fire or radiant." }),
  conc("Flaming Sphere", 2, MIN, "none", { scales: true, hit: blast("2d6", "fire", DEX, "1d6"), fx: (p) => ({ turn: { at: "end", damage: `${p.level}d6`, type: "fire", save: DEX, half: true } }), note: "Whoever ends its turn within 5 feet of it." }),
  conc("Flesh to Stone", 6, MIN, "foe", { most: 1, save: CON, conds: ["restrained"], again: { save: CON, at: "end", times: 3, fails: 3, worse: "petrified" }, note: "If the caster concentrates for the whole minute, it stays stone." }),
  conc("Fly", 3, TEN, "ally", { most: upTo(1, 1, 3), scales: true, also: ["Flying"], marks: ["Flying"], fx: { fly: 60 }, note: "Falls when it ends, if it's still in the air." }),
  conc("Fog Cloud", 1, HOUR, "none", { note: "Heavily obscured in a 20-foot radius (20 feet more for each slot level above 1st)." }),
  spell("Forbiddance", 6, DAY, "none", { hit: { dice: "5d10", type: "radiant" }, note: "No teleporting or planar travel into the area. Chosen kinds of creatures take 5d10 radiant or necrotic damage there." }),
  spell("Forcecage", 7, HOUR, "foe", { note: "Can't leave by nonmagical means. Teleporting out takes a Charisma save." }),
  spell("Foresight", 9, HOURS(8), "ally", { most: 1, fx: { attack: adv(), check: adv(), save: adv(), hitBy: { adv: -1 } }, note: "Can't be surprised." }),
  spell("Freedom of Movement", 4, HOUR, "ally", { most: 1, fx: { free: true, cantBe: ["paralyzed", "restrained"] }, note: "5 feet of movement gets it out of a grapple or manacles. No penalties underwater." }),
  conc("Friends", 0, MIN, "self", { fx: { check: say("advantage with the one creature it was cast at", CHA) }, note: "When it ends, that creature knows and turns hostile." }),

  conc("Gaseous Form", 3, HOUR, "ally", { most: 1, fx: { speed: 0, fly: 10, resist: ["all*"], save: adv(STR, DEX, CON), cantBe: ["prone"], cant: ["speak", "cast", "attack"] }, note: "A misty cloud that hovers and passes through small gaps. Ends at 0 hit points." }),
  conc("Gate", 9, MIN, "none", { note: "A portal to a place on another plane. Speaking a creature's name pulls it through." }),
  spell("Geas", 5, (p) => (p.level >= 9 ? LASTS : p.level >= 7 ? 365 * DAY : 30 * DAY), "foe", { most: 1, scales: true, save: WIS, conds: ["charmed"], hit: { dice: "5d10", type: "psychic" }, note: "5d10 psychic damage, at most once a day, when it acts against the command. Remove Curse, Greater Restoration or Wish ends it." }),
  spell("Gentle Repose", 2, 10 * DAY, "none", { note: "A corpse doesn't decay and can't become undead. Its time to be raised doesn't run." }),
  conc("Giant Insect", 4, TEN, "none", { note: "Turns ten centipedes, three spiders, five wasps or one scorpion into giant ones that obey." }),
  spell("Glibness", 8, HOUR, "self", { fx: { check: { least: 15, of: [CHA] } }, note: "Magic that tells lies from truth says it's truthful." }),
  conc("Globe of Invulnerability", 6, MIN, "self", { note: "Spells of 5th level or lower cast from outside can't affect anything within 10 feet of the caster. One level more for each slot level above 6th." }),
  spell("Glyph of Warding", 3, LASTS, "none", { hit: blast("5d8", "fire", DEX, "1d8"), note: "Explosive runes (5d8 acid, cold, fire, lightning or thunder) or a stored spell, set off by a trigger." }),
  instant("Goodberry", 1, "Ten berries: each heals 1 hit point and feeds a creature for a day. They keep for 24 hours."),
  conc("Grasping Vine", 4, MIN, "none", { note: "A vine pulls a creature within 30 feet of it 20 feet towards it (Dexterity save). A bonus action each turn does it again." }),
  spell("Grease", 1, MIN, "foe", { save: DEX, conds: ["prone"], note: "Difficult terrain. A save as it appears, and when a creature enters it or ends its turn there." }),
  conc("Greater Invisibility", 4, MIN, "ally", { most: 1, conds: ["invisible"] }),
  instant("Greater Restoration", 5, "Ends a charm, petrification, a curse or attunement to a cursed item, a reduced ability score or hit point maximum, or takes away one level of exhaustion."),
  spell("Guardian of Faith", 4, HOURS(8), "none", { hit: { dice: "20", type: "radiant", save: DEX, half: true }, note: "Whoever moves within 10 feet of it or starts its turn there. It vanishes after dealing 60 damage." }),
  spell("Guards and Wards", 6, DAY, "none", { note: "Fog, webs, locked doors and more ward up to 2,500 square feet." }),
  conc("Guidance", 0, MIN, "ally", { most: 1, also: ["Guided"], fx: { check: { die: 4, offer: true, once: true } }, note: "Before or after the roll. Then it ends." }),
  spell("Guiding Bolt", 1, NEXT_END, "foe", { most: 1, attack: "ranged", when: "end", hit: ray("4d6", "radiant", "ranged", "1d6"), fx: { hitBy: { adv: 1, once: true } } }),
  conc("Gust of Wind", 2, MIN, "none", { note: "A line 60 feet long and 10 feet wide: a Strength save or be pushed 15 feet, for whoever starts its turn there. Moving closer costs double." }),
];
