/** The conditions, and what goes on in a fight: cover, Dodge, being surprised. */
import type { EffectDef, Fx } from "./types";
import { CON, DEX, LASTS, ROUND, STR, adv, advBy, disBy, dis, fails, plus, say } from "./build";

const condition = (name: string, fx: Fx, note?: string, also?: string[]): EffectDef => ({ name, kind: "condition", rounds: LASTS, on: "any", conds: [name.toLowerCase()], fx, note, also });

const HELPLESS = fails(STR, DEX);

/** What each level of exhaustion adds to the ones before it. */
function exhaustion(level: number): Fx {
  return {
    check: dis(),
    ...(level >= 2 ? { speed: level >= 5 ? 0 : 0.5 } : {}),
    ...(level >= 3 ? { attack: dis(), save: dis() } : {}),
    ...(level >= 4 ? { maxHpTimes: 0.5 } : {}),
  };
}

export const CONDITION_DEFS: EffectDef[] = [
  condition("Blinded", { attack: dis(), check: say("a check that needs sight fails"), hitBy: { adv: 1 }, cant: ["see"] }, undefined, ["Blind"]),
  condition("Charmed", {}, "Can't attack the charmer or target them with harmful abilities or magic. The charmer has advantage on social checks with it."),
  condition("Deafened", { check: say("a check that needs hearing fails"), cant: ["hear"] }, undefined, ["Deaf"]),
  {
    name: "Exhaustion",
    kind: "condition",
    rounds: LASTS,
    on: "any",
    picks: ["1", "2", "3", "4", "5", "6"],
    pickName: "Level",
    conds: ["exhaustion"],
    fx: (p) => exhaustion(Number(p.pick) || 1),
    note: (p) => (Number(p.pick) >= 6 ? "Level 6: it dies." : "A long rest with food and drink takes away one level."),
    also: ["Exhausted"],
  },
  condition("Frightened", { attack: dis(), check: dis() }, "Counts while it can see what it's afraid of, and it can't willingly move closer to that.", ["Afraid", "Scared"]),
  condition("Grappled", { speed: 0 }, "Ends if the grappler is incapacitated, or something moves it out of the grappler's reach."),
  condition("Incapacitated", { cant: ["act", "react", "concentrate"] }),
  condition("Invisible", { attack: adv(), hitBy: { adv: -1 } }, "Can't be seen without magic or a special sense; it's heavily obscured for hiding."),
  condition(
    "Paralyzed",
    { save: HELPLESS, speed: 0, hitBy: { adv: 1 }, cant: ["act", "react", "move", "speak", "concentrate"] },
    "A hit from within 5 feet is a critical hit.",
  ),
  condition(
    "Petrified",
    { save: HELPLESS, speed: 0, hitBy: { adv: 1 }, resist: ["all"], cantBe: ["poisoned"], cant: ["act", "react", "move", "speak", "concentrate"] },
    "Turned to stone, unaware of its surroundings. Poison and disease in its system are suspended.",
  ),
  condition("Poisoned", { attack: dis(), check: dis() }),
  condition(
    "Prone",
    { attack: dis(), hitBy: [{ adv: 1, when: "from within 5 feet" }, { adv: -1, when: "from farther away" }] },
    "Can only crawl. Standing up takes half its speed.",
  ),
  condition("Restrained", { attack: dis(), save: dis(DEX), speed: 0, hitBy: { adv: 1 } }),
  condition("Stunned", { save: HELPLESS, speed: 0, hitBy: { adv: 1 }, cant: ["act", "react", "move", "concentrate"] }, "Can only speak falteringly."),
  condition(
    "Unconscious",
    { save: HELPLESS, speed: 0, hitBy: { adv: 1 }, cant: ["act", "react", "move", "speak", "concentrate"] },
    "Drops what it holds and falls prone. A hit from within 5 feet is a critical hit.",
    ["Asleep", "Sleeping", "Knocked Out"],
  ),
];

const situation = (name: string, from: string, rounds: number | undefined, on: EffectDef["on"], rest: Partial<EffectDef>): EffectDef => ({ name, kind: "situation", from, rounds, on, ...rest });

export const SITUATION_DEFS: EffectDef[] = [
  // Actions
  situation("Dodge", "Actions", ROUND, "self", {
    also: ["Dodging", "Patient Defense"],
    marks: ["Dodge"],
    needsFeet: true,
    fx: { save: adv(DEX), hitBy: { adv: -1, when: "if it can see the attacker" } },
    note: "Lost if it's incapacitated or its speed drops to 0.",
  }),
  situation("Dash", "Actions", ROUND, "self", { also: ["Dashing"], when: "end", fx: { speed: 2 } }),
  situation("Disengage", "Actions", ROUND, "self", { also: ["Disengaged"], when: "end", note: "Its movement provokes no opportunity attacks for the rest of the turn." }),
  situation("Helped", "Actions", ROUND, "ally", {
    also: ["Help"],
    picks: ["Attack", "Ability check"],
    pickName: "With",
    fx: (p) => (p.pick === "Ability check" ? { check: { adv: 1, once: true } } : { attack: { adv: 1, once: true } }),
    note: "Before the start of the helper's next turn.",
  }),
  situation("Hidden", "Actions", LASTS, "self", { also: ["Hide", "Unseen"], ends: ["attack"], fx: { attack: { adv: 1, once: true }, hitBy: { adv: -1, when: "if the attacker can't see it" } }, note: "An attack gives its position away." }),
  situation("Ready an action", "Actions", ROUND, "self", { also: ["Readied Action", "Holding Action", "Ready"], marks: ["Holding Action"], note: "Acts with its reaction when the trigger happens. A readied spell needs concentration." }),
  situation("Reaction used", "Actions", ROUND, "self", { marks: ["Reaction Used"], fx: { cant: ["react"] } }),
  situation("Inspiration", "Actions", LASTS, "self", { fx: { attack: { adv: 1, offer: true, once: true }, check: { adv: 1, offer: true, once: true }, save: { adv: 1, offer: true, once: true } } }),
  // Where they are
  situation("Half cover", "Position", LASTS, "any", { group: "cover", fx: { ac: 2, save: plus(2, DEX) }, note: "Behind a low wall, a creature, a tree trunk." }),
  situation("Three-quarters cover", "Position", LASTS, "any", { group: "cover", also: ["3/4 cover"], fx: { ac: 5, save: plus(5, DEX) }, note: "Behind an arrow slit, a thick tree." }),
  situation("Total cover", "Position", LASTS, "any", { group: "cover", also: ["Full Cover"], note: "Can't be targeted directly by an attack or a spell." }),
  situation("Flanking", "Position", LASTS, "any", { fx: { attack: advBy("melee") }, note: "Optional rule: an ally stands on the opposite side of the target." }),
  situation("Enemy within 5 feet", "Position", LASTS, "any", { also: ["Threatened"], fx: { attack: disBy("ranged") }, note: "A hostile creature that can see it and isn't incapacitated." }),
  situation("Long range", "Position", LASTS, "self", { fx: { attack: disBy("ranged") }, note: "The target is beyond the weapon's normal range." }),
  situation("Target can't be seen", "Position", LASTS, "self", { also: ["Unseen Target"], fx: { attack: dis() }, note: "Guessing where the target is." }),
  situation("Lightly obscured", "Position", LASTS, "any", { also: ["Dim Light"], fx: { check: say("disadvantage on Perception that relies on sight", "perception") }, note: "Dim light, patchy fog, moderate foliage." }),
  situation("Heavily obscured", "Position", LASTS, "any", { also: ["In Darkness", "In Fog"], note: "Darkness, dense fog, thick foliage: anyone looking into it is as good as blinded. Attackers who can't see each other cancel out." }),
  situation("Difficult terrain", "Position", LASTS, "any", { fx: { speed: 0.5 }, note: "Every foot of movement costs 1 extra foot." }),
  situation("Squeezing", "Position", LASTS, "any", { fx: { speed: 0.5, attack: dis(), save: dis(DEX), hitBy: { adv: 1 } }, note: "In a space one size too small for it." }),
  situation("Underwater", "Position", LASTS, "any", {
    fx: { attack: { say: "disadvantage with a melee weapon without a swimming speed (not with a dagger, javelin, shortsword, spear or trident) and with ranged weapons (not with a crossbow, net or thrown javelin)" }, resist: ["fire"] },
    note: "Ranged weapons miss beyond their normal range.",
  }),
  situation("In sunlight", "Position", LASTS, "any", { also: ["Sunlight Sensitivity"], fx: { attack: dis(), check: say("disadvantage on Perception that relies on sight", "perception") }, note: "For creatures with Sunlight Sensitivity: itself or its target is in direct sunlight." }),
  situation("Averting its eyes", "Position", ROUND, "any", { fx: { attack: say("disadvantage against the creature it won't look at") }, note: "From a gaze. The creature it won't look at has advantage on attacks against it." }),
  situation("Grappling someone", "Position", LASTS, "self", { also: ["Grappling"], fx: { speed: 0.5 }, note: "Dragging or carrying the grappled creature, unless it's two or more sizes smaller." }),
  situation("Mounted", "Position", LASTS, "self", { note: "Moves with its mount. If the mount is knocked prone, a reaction dismounts it safely; if it's moved against its will, a DC 10 Dexterity save keeps the saddle." }),
  // What happens to them
  situation("Surprised", "What happens", ROUND, "any", { countOn: "target", when: "end", fx: { speed: 0, cant: ["act", "react", "move"] }, note: "On its first turn of the fight. It can react once that turn ends." }),
  situation("Dying", "What happens", LASTS, "any", { conds: ["unconscious"], note: "At 0 hit points: a death save at the start of each turn." }),
  situation("Stable", "What happens", LASTS, "any", { conds: ["unconscious"], note: "At 0 hit points without death saves. Regains 1 hit point after 1d4 hours." }),
  situation("Suffocating", "What happens", LASTS, "any", { also: ["Choking", "Drowning"], note: "Out of breath: it survives a number of rounds equal to its Constitution modifier (at least 1), then drops to 0 hit points." }),
  situation("On fire", "What happens", LASTS, "any", { also: ["Burning", "Ablaze"], marks: ["On Fire"], again: { at: "action" }, fx: { turn: { at: "start", damage: "1d10", type: "fire" } }, note: "Burns until someone uses an action to put it out. (Alchemist's fire has its own entry.)" }),
  situation("Bleeding out", "What happens", LASTS, "any", { marks: ["Bleeding Out"], note: "Losing blood, as your table plays it." }),
  situation("Encumbered", "What happens", LASTS, "any", { fx: { feet: -10 }, note: "Variant rule: carries more than 5 times its Strength score." }),
  situation("Heavily encumbered", "What happens", LASTS, "any", {
    fx: { feet: -20, attack: [disBy(STR), disBy(DEX)], check: dis(STR, DEX, CON), save: dis(STR, DEX, CON) },
    note: "Variant rule: carries more than 10 times its Strength score.",
  }),
  situation("Armor without proficiency", "What happens", LASTS, "self", { fx: { attack: [disBy(STR), disBy(DEX)], check: dis(STR, DEX), save: dis(STR, DEX), cant: ["cast"] } }),
  situation("Strong wind", "What happens", LASTS, "any", { fx: { attack: disBy("ranged", "weapon"), check: say("disadvantage on Perception that relies on hearing", "perception") }, note: "Puts out open flames, disperses fog, and grounds whoever flies without hovering at the end of the turn." }),
  situation("Heavy rain or snow", "What happens", LASTS, "any", { also: ["Heavy Precipitation"], fx: { check: say("disadvantage on Perception that relies on sight", "perception") }, note: "Everything is lightly obscured. Rain puts out open flames." }),
  situation("Extreme heat", "What happens", LASTS, "any", { note: "Without water, a Constitution save each hour (DC 5, 1 higher for each hour) or a level of exhaustion. Disadvantage in medium or heavy armor, or heavy clothing." }),
  situation("Extreme cold", "What happens", LASTS, "any", { note: "A DC 10 Constitution save each hour or a level of exhaustion. Whoever resists cold damage, or is dressed for it, succeeds." }),
  situation("High altitude", "What happens", LASTS, "any", { note: "Each hour of travel counts as two, unless it's used to it." }),
  situation("Lingering injury", "What happens", LASTS, "any", {
    also: ["Injury", "Injured"],
    picks: ["Lost an eye", "Lost an arm or a hand", "Lost a foot or a leg", "Limp", "Internal injury", "Broken ribs", "Horrible scar", "Festering wound", "Minor scar"],
    pickName: "Injury",
    fx: (p) => {
      switch (p.pick) {
        case "Lost an eye":
          return { attack: disBy("ranged"), check: say("disadvantage on Perception that relies on sight", "perception") };
        case "Lost a foot or a leg":
          return { speed: 0.5, save: say("disadvantage to keep its balance", DEX), check: say("disadvantage to keep its balance", DEX) };
        case "Limp":
          return { feet: -5 };
        case "Horrible scar":
          return { check: [dis("persuasion"), adv("intimidation")] };
        default:
          return {};
      }
    },
    note: (p) =>
      ({
        "Lost an eye": "Optional rule. Regenerate and the like bring it back.",
        "Lost an arm or a hand": "Optional rule. Can hold one thing at a time, and nothing with two hands.",
        "Lost a foot or a leg": "Optional rule. Needs a cane or crutch to move, and falls prone after a Dash.",
        Limp: "Optional rule. A DC 10 Dexterity save after a Dash, or fall prone. Magical healing ends it.",
        "Internal injury": "Optional rule. An action in combat takes a DC 15 Constitution save, or it's lost, and so are reactions until its next turn. Magical healing ends it, or ten days of rest.",
        "Broken ribs": "Optional rule. As an internal injury, with a DC 10 save.",
        "Horrible scar": "Optional rule. Healing of 6th level or higher takes it away.",
        "Festering wound": "Optional rule. Its hit point maximum drops by 1 every 24 hours: use “Maximum hit points lowered”. Magical healing ends it, or a DC 15 Medicine check once a day, ten times.",
        "Minor scar": "Optional rule. No effect. Magical healing of 6th level or higher takes it away.",
      })[p.pick] ?? "",
  }),
  situation("Back from the dead", "What happens", LASTS, "any", {
    also: ["Resurrection Penalty", "Raise Dead Penalty"],
    picks: ["−4", "−3", "−2", "−1"],
    pickName: "Penalty",
    fx: (p) => {
      const n = -(Number(p.pick.replace(/\D/g, "")) || 4);
      return { attack: plus(n), check: plus(n), save: plus(n) };
    },
    note: "After Raise Dead or Resurrection. Every long rest takes 1 off the penalty.",
  }),
  situation("Diseased", "What happens", LASTS, "any", {
    picks: ["Cackle Fever", "Sewer Plague", "Sight Rot"],
    pickName: "Disease",
    fx: (p) =>
      p.pick === "Sewer Plague"
        ? { cant: [] , check: say("counts as exhausted: add Exhaustion for its level") }
        : p.pick === "Sight Rot"
          ? { attack: say("−1 for each day it has had it, if it relies on sight"), check: say("−1 for each day it has had it, if it relies on sight") }
          : {},
    note: (p) =>
      p.pick === "Sewer Plague"
        ? "Hit dice heal half, and a long rest heals nothing. DC 11 Constitution save after each long rest."
        : p.pick === "Sight Rot"
          ? "At −5 it's blinded. Eyebright ointment cures it."
          : "Stress sets off a DC 13 Constitution save: on a failure, 1d10 psychic damage and 1 minute of mad laughter (incapacitated).",
  }),
  situation("Madness", "What happens", LASTS, "any", {
    also: ["Insane"],
    picks: ["Short-term", "Long-term", "Indefinite"],
    pickName: "Kind",
    note: (p) => (p.pick === "Short-term" ? "1d10 minutes. Calm Emotions suppresses it; Lesser Restoration ends it." : p.pick === "Long-term" ? "1d10 × 10 hours. Lesser Restoration ends it." : "Until cured, by Greater Restoration or stronger magic."),
  }),
];

