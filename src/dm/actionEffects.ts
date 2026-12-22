/**
 * What an action of a stat block does to people, read from its words: "must
 * succeed on a DC 14 Constitution saving throw or be poisoned for 1 minute.
 * The target can repeat the saving throw at the end of each of its turns".
 * The effect window starts with it, so the DM only says who, and sees what
 * was understood before it's on anyone. Actions the library knows better
 * (Swallow, Weakening Breath) use its entry, with the stat block's DC.
 */
import { type Ability, type Again, type EffectDef, type Fx, type Hit, type RollMod, againOf, findDef, paramsOf } from "../rules";
import { DAMAGE_TYPES, DAY, HOUR, MIN, NEXT_END, ROUND } from "../rules/build";
import { conditionLabel } from "./conditionNames";

/** One way it can go for whoever fails. */
export interface ActionOutcome {
  conds: string[];
  fx: Fx;
  /** Undefined: until it's removed. */
  rounds?: number;
  countOn?: "source" | "target";
  when?: "start" | "end";
  again?: Again;
  /** Only for those who fail by 5 or more. */
  badly?: boolean;
}

export interface ActionRead {
  save?: Ability;
  dc?: number;
  /** The DC to get out of a grapple, when that's another. */
  escape?: number;
  /** The damage that goes with the save (not the attack's own). */
  hit?: Hit;
  /** Damage wakes it, or ends it. */
  wakes?: boolean;
  outcomes: ActionOutcome[];
}

/** One thing to use on somebody, for a button of the stat block. */
export interface ActionUse {
  /** "Poisoned", "Weakening Breath"; for damage alone: "12d10 fire". */
  label: string;
  /** It only deals damage. */
  damageOnly?: boolean;
  /** One of the library's, with what the stat block says about it... */
  name?: string;
  pick?: string;
  rounds?: number;
  countOn?: "source" | "target";
  when?: "start" | "end";
  dc?: number;
  /** Its save, if the library's entry has none (being swallowed). */
  save?: Ability;
  /** It comes with an attack, which has a button of its own. */
  landed?: boolean;
  /** ...or one made from its words. */
  def?: EffectDef;
}

const COND = "blinded|charmed|deafened|frightened|grappled|incapacitated|paralyzed|petrified|poisoned|prone|restrained|stunned|unconscious";
const FULL: Record<string, Ability> = { str: "strength", dex: "dexterity", con: "constitution", int: "intelligence", wis: "wisdom", cha: "charisma" };
const abilityOf = (word: string): Ability => FULL[word.slice(0, 3).toLowerCase()];
const ABILITY = "strength|dexterity|constitution|intelligence|wisdom|charisma|str|dex|con|int|wis|cha";
const DICE = "\\d+d\\d+(?:\\s*[+\\-−]\\s*\\d+)?";
/** "be poisoned", "becomes magically charmed", "falls unconscious", "is deafened and frightened", "be knocked prone" */
const GIVES = new RegExp(`\\b(?:be|become|becomes|is|are|falls?|falling|knocked)\\s+(?:(?:[a-z]+ly|also|instead|then|knocked)\\s+)*(${COND})\\b((?:,?\\s*(?:and|,)\\s+(?:is\\s+|be\\s+|also\\s+|falls?\\s+|knocked\\s+)*(?:${COND})\\b)*)`, "gi");
/** The newer rules: "has the Frightened condition", "has the Blinded and Restrained conditions" */
const HAS = new RegExp(`\\bha(?:s|ve) the ((?:${COND})(?:(?:,| and|, and) (?:${COND}))*) conditions?\\b`, "gi");
const SAVE = new RegExp(`\\bDC\\s*(\\d+)\\s+(${ABILITY})\\.?(?:\\s+or\\s+(?:${ABILITY}))?\\s+(?:saving throw|save)\\b|\\b(${ABILITY}) Saving Throw: DC\\s*(\\d+)`, "i");
const NUMBER: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, ten: 10 };
const UNIT: Record<string, number> = { round: ROUND, minute: MIN, hour: HOUR, day: DAY };
/** The monster saves itself, or only what was in it goes free. */
const NOT_THEIRS = /regurgitat|from (?:a|the swallowed) creature|creature inside/i;

const clean = (text: string) =>
  text
    .replace(/[*_]+/g, "")
    .replace(/[’]/g, "'")
    .replace(/\b(ft|hp)\.(?=\s+[a-z])/g, "$1")
    // (Some books lost their commas: two spaces)
    .replace(/([a-z)])\s{2,}(?=[a-z])/g, "$1, ")
    .replace(/\s+/g, " ")
    .trim();

const sentences = (text: string) => text.split(/(?<=[.!?])\s+(?=[A-Z])/);

/** How long, from the words after what it does. */
function lastsFor(text: string): Pick<ActionOutcome, "rounds" | "countOn" | "when"> {
  const turn = /\buntil (?:the )?(start|end) of (its|their|his|her|his or her|the target's|the creature's|that creature's|each creature's|the [a-z' -]+?s'?|[A-Z][a-z' -]+?'s) (next )?turn/i.exec(text);
  const time = /\b(?:for|after) (?:the next )?(\d+|an?|one|two|three|ten)(?: \(\d+d\d+\))? (round|minute|hour|day)s?\b/i.exec(text);
  if (turn && (!time || turn.index < time.index)) {
    const when = turn[1].toLowerCase() as "start" | "end";
    const theirs = /^(its|their|his|her|his or her|(the|that|each) (target|creature)'?s)$/i.test(turn[2]);
    // (Of a turn that's already going: the end of a monster's own next turn takes one more)
    return theirs ? { rounds: ROUND, countOn: "target", when } : { rounds: when === "end" && turn[3] ? NEXT_END : ROUND, countOn: "source", when };
  }
  return time ? { rounds: (Number(time[1]) || NUMBER[time[1].toLowerCase()]) * UNIT[time[2].toLowerCase()] } : {};
}

/** The conditions these words give, each with what comes after it. */
function condsIn(text: string): { conds: string[]; after: string }[] {
  const out: { conds: string[]; after: string }[] = [];
  const all = new RegExp(COND, "gi");
  for (const re of [GIVES, HAS]) {
    for (const m of text.matchAll(re)) {
      // "unless it is blinded", "if it isn't frightened already"
      const before = text.slice(0, m.index);
      if (/\b(?:unless|while|if|that|who|whether)\b[^,.;]*$/i.test(before)) continue;
      out.push({ conds: [...new Set(m[0].toLowerCase().match(all))], after: text.slice(m.index! + m[0].length) });
    }
  }
  return out;
}

const listed = (text: string) => text.split(/,\s*(?:and\s+|or\s+)?|\s+and\s+|\s+or\s+/).map((x) => x.trim()).filter(Boolean);

/** What these words do beyond conditions: speed, reactions, healing, disadvantage, damage each turn. */
function fxIn(text: string): Fx {
  const fx: Fx = {};
  const cant = new Set<"react" | "heal" | "speak" | "move">();
  if (/can(?:'t|not) (?:take|use) (?:any )?reactions/i.test(text)) cant.add("react");
  if (/can(?:'t|not) regain (?:hit points|hp)(?! except)/i.test(text)) cant.add("heal");
  if (cant.size) fx.cant = [...cant];
  if (/\bspeed (?:is |also )*halved\b|\bspeed (?:is )?reduced by half\b/i.test(text)) fx.speed = 0.5;
  else if (/\bspeed (?:(?:is )?reduced to|becomes|drops to|is) 0\b/i.test(text)) fx.speed = 0;
  const slower = /\bspeed (?:is )?reduced by (\d+) (?:feet|ft)/i.exec(text);
  if (slower) fx.feet = -Number(slower[1]);
  const attack: RollMod[] = [];
  const check: RollMod[] = [];
  const save: RollMod[] = [];
  const add = (into: RollMod[], ability: string | undefined) => {
    const of = ability && new RegExp(`^(?:${ABILITY})$`, "i").test(ability) ? abilityOf(ability) : undefined;
    if (into === attack) into.push(of ? { adv: -1, by: [of] } : { adv: -1 });
    else {
      const had = into.find((m) => !!m.of === !!of);
      if (!had) into.push(of ? { adv: -1, of: [of] } : { adv: -1 });
      else if (of && had.of && !had.of.includes(of)) had.of = [...had.of, of];
    }
  };
  for (const m of text.matchAll(/\bdisadvantage on ((?:(?!\buntil\b|\bfor\b|\bagainst\b|\bthat\b|\bwhile\b|\bmade\b|\bto\b)[^.;(])+)(against|that|to |made)?/gi)) {
    // "...attack rolls against the hag", "saving throws against being frightened": only those, which nobody can count
    if (m[2]) continue;
    let ability: string | undefined;
    for (const part of listed(m[1].toLowerCase())) {
      const own = new RegExp(`^(?:all |any |its |their )?(${ABILITY})(?:-based)?(?: |$)`, "i").exec(part)?.[1];
      if (own) ability = own;
      // "Dexterity checks and saving throws" are both Dexterity's
      const all = /^(?:all|any|ability) /.test(part);
      if (/\battacks?(?: rolls?)?$/.test(part)) add(attack, own);
      else if (/\bchecks?$/.test(part) && !/\(|perception|stealth/.test(part)) add(check, own ?? (all ? undefined : ability));
      else if (/\b(?:saving throws?|saves?)$/.test(part)) add(save, own ?? (all ? undefined : ability));
    }
  }
  if (attack.length) fx.attack = attack;
  if (check.length) fx.check = check;
  if (save.length) fx.save = save;
  const turn = turnIn(text);
  if (turn) fx.turn = turn;
  return fx;
}

/** "takes 21 (6d6) acid damage at the start of each of its turns"; of the monster's turns, too: once a round either way. */
function turnIn(text: string): { at: "start" | "end"; damage: string; type?: string } | undefined {
  const m = new RegExp(`\\b(?:takes?|taking|loses?|losing)\\s+(?:\\d+\\s*\\()?(${DICE})\\)?\\s+(?:([a-z]+) damage|hit points|hp)[^.;]*? at the (start|end) of each of`, "i").exec(text);
  if (!m) return undefined;
  const type = m[2]?.toLowerCase();
  return { at: m[3].toLowerCase() as "start" | "end", damage: m[1].replace(/\s+/g, "").replace("−", "-"), ...(type && (DAMAGE_TYPES as readonly string[]).includes(type) ? { type } : {}) };
}

/** The damage these words deal at once, the second kind with the first. */
function hitIn(text: string): Hit | undefined {
  const all: Hit[] = [];
  for (const m of text.matchAll(new RegExp(`(?:\\d+\\s*\\()?(${DICE})\\)?\\s+(?:([a-z]+)\\s+damage|damage)([^.;]*)`, "gi"))) {
    const type = m[2]?.toLowerCase();
    if (/^[^.;]*?at the (?:start|end) of each/i.test(m[3].split(new RegExp(DICE))[0])) continue;
    // "...for every 10 feet it was thrown", "...instead if the swarm has half its hit points"
    if (/^\s*(?:for (?:every|each)|per )/i.test(m[3])) continue;
    all.push({ dice: m[1].replace(/\s+/g, "").replace("−", "-"), ...(type && (DAMAGE_TYPES as readonly string[]).includes(type) ? { type } : {}) });
    if (all.length === 2) break;
  }
  if (!all.length) return undefined;
  return all[1] ? { ...all[0], and: all[1] } : all[0];
}

/** What happens to whoever fails, from this sentence on; undefined: it's about something else. */
function onFailure(s: string, saving: boolean): string | undefined {
  const save = SAVE.exec(s);
  if (save) {
    const rest = s.slice(save.index + save[0].length);
    // The newer rules say who it's for first, and what happens in sentences of its own
    if (save[4]) return "";
    return rest.replace(/^\s*(?:against [^,.]*?)(?=,|\bor\b|\.|$)/i, "");
  }
  if (!saving) return undefined;
  const failed = /\b(?:on a (?:failed save|failed saving throw|failure)|(?:a|any|each|the) (?:creature|target)s? (?:that|who) fails?(?: (?:this|the|its) (?:save|saving throw))?|if the (?:save|saving throw) fails|(?:First |Second |Subsequent )?Failures?(?: or Success)?:?)(?=[ ,])/i.exec(s);
  if (!failed || / or Success/i.test(failed[0])) return undefined;
  return s.slice(failed.index + failed[0].length);
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));
const empty = (fx: Fx) => !Object.keys(fx).length;

export function readAction(desc: string): ActionRead {
  const out: ActionRead = { outcomes: [] };
  const text = clean(desc);
  /** The one the next sentences may say more about. */
  let last: ActionOutcome | undefined;
  let saving = false;
  let second = false;
  const put = (o: ActionOutcome) => {
    if (same(o.conds, ["prone"]) && empty(o.fx)) o.rounds = o.when = o.countOn = undefined;
    const twin = out.outcomes.find((e) => !!e.badly === !!o.badly && same(e.conds, o.conds));
    if (twin) {
      twin.fx = { ...o.fx, ...twin.fx };
      last = twin;
      return;
    }
    out.outcomes.push(o);
    last = o;
  };
  /** Everything these words do to somebody at once. */
  const read = (words: string, badly?: boolean) => {
    const found = condsIn(words);
    const fx = fxIn(words);
    if (!found.length && empty(fx)) return;
    const first = lastsFor(found[0]?.after ?? words);
    const length = first.rounds !== undefined ? first : lastsFor(words);
    const conds = [...new Set(found.flatMap((f) => f.conds))];
    // "poisoned for 5 (1d10) minutes and unconscious while poisoned in this way"
    const too = new RegExp(`\\band (?:also )?(${COND}) while (?:${COND}) in this way`, "i").exec(words)?.[1]?.toLowerCase();
    if (too && !conds.includes(too)) conds.push(too);
    put({ conds, fx, ...length, badly });
  };
  for (const raw of sentences(text)) {
    let s = raw;
    if (NOT_THEIRS.test(s) && !/^While swallowed|swallowed (?:creature|target) is/i.test(s)) continue;
    const saved = SAVE.exec(s);
    if (saved) {
      // One save each: the first counts (the next is another way it can be used)
      if (saving && out.save) break;
      saving = true;
      out.dc = Number(saved[1] ?? saved[4]);
      out.save = abilityOf(saved[2] ?? saved[3]);
    }
    const again = /\brepeats? (?:the|this|its|their) sav(?:e|ing throw)s? at the (start|end) of (?:each of )?(?:its|their|the \w+'s)/i.exec(s);
    const hurt = /\brepeats? (?:the|this|its) sav(?:e|ing throw)[^.]*(?:takes? (?:any )?damage)|(?:takes? (?:any )?damage|harmful to|suffers any harm)[^.]*repeats? (?:the|this|its) sav(?:e|ing throw)/i.test(s);
    if ((again || hurt) && last && out.save) {
      if (!last.again) last.again = again ? { save: out.save, at: again[1].toLowerCase() as "start" | "end" } : { save: out.save, at: "hurt" };
      else if (hurt && last.again.at !== "hurt") last.again = { ...last.again, hurt: true };
      else if (again && last.again.at === "hurt") last.again = { ...last.again, at: again[1].toLowerCase() as "start" | "end", hurt: true };
      if (again && !condsIn(s.slice(0, again.index)).length) continue;
    }
    const auto = /^After (\d+|an?|one) (minute|hour)s?, it succeeds automatically/i.exec(s);
    if (auto && last) {
      last.rounds ??= (Number(auto[1]) || 1) * UNIT[auto[2].toLowerCase()];
      continue;
    }
    // Held, until it gets away
    const held = /\b(?:(?:is|be|are) (?:also )?grappled(?:\s+by [^(.]*)?|can grapple (?:the|a) (?:target|creature))\s*\(escape DC (\d+)\)|Grappled condition \(escape DC (\d+)\)/i.exec(s);
    if (held) {
      const dc = Number(held[1] ?? held[2]);
      out.escape ??= dc;
      const also = /\brestrained\b/i.test(s.slice(held.index)) ? ["restrained"] : [];
      if (!out.outcomes.some((e) => e.conds[0] === "grappled")) {
        const o: ActionOutcome = { conds: ["grappled", ...also], fx: {}, again: { check: "strength", at: "action" } };
        out.outcomes.push(o);
        last = o;
        out.dc ??= dc;
      }
      if (!saved) continue;
    }
    // More about the one before: "While poisoned in this way, the target can't regain hit points"
    const more = /^(?:While (?:it is |it's )?[a-z]+(?:,| (?:in this way|by [^,.]*|from [^,.]*),?)|Until (?:this|the|that|its) [a-z' ]+? ends,|(?:The|An?) (?:cursed|charmed|poisoned|frightened|grappled|restrained|paralyzed|stunned|blinded|swallowed|engulfed|infected|diseased|wounded|affected)(?: or \w+)? (?:target|creature) (?!can repeat|repeats))/i.exec(s);
    if (more && last && !saved) {
      const swallowed = /swallowed|engulfed/i.test(more[0]);
      const words = `is ${s.slice(more[0].length)}`;
      if (!swallowed || last.conds.length === 0) {
        for (const c of [...condsIn(s.slice(more[0].length)), ...condsIn(words)].flatMap((f) => f.conds)) if (!last.conds.includes(c) && c !== "prone") last.conds.push(c);
        last.fx = { ...fxIn(s.slice(more[0].length)), ...last.fx };
        continue;
      }
    }
    const effects = /^(?:These|This|The) effects? lasts? /i.test(s);
    if (effects && last && last.rounds === undefined) {
      Object.assign(last, lastsFor(s));
      continue;
    }
    const badly = /\bfails (?:(?:the|its|this) (?:save|saving throw) |it )?by (?:5|five) or more\b/i.exec(s);
    if (badly) {
      const before = last;
      const words = s.slice(badly.index + badly[0].length);
      const had = out.outcomes.length;
      read(words, true);
      const mine = out.outcomes[had];
      if (mine && before) {
        // "...is also unconscious while poisoned in this way", "...for the same duration"
        if (/\balso\b|while (?:poisoned|frightened|charmed) in this way|same duration/i.test(words)) {
          if (mine.rounds === undefined || /same duration|while /i.test(words)) Object.assign(mine, { rounds: mine.rounds ?? before.rounds, countOn: mine.countOn ?? before.countOn, when: mine.when ?? before.when });
          if (/\balso\b|in this way|\bfalls\b/i.test(words)) for (const c of [...before.conds].reverse()) if (!mine.conds.includes(c)) mine.conds.unshift(c);
        }
        last = before;
      }
      continue;
    }
    second ||= /^Second Failure/i.test(s);
    const rest = onFailure(s, saving);
    if (rest !== undefined) {
      if (second && last) {
        // The first failure was only a warning
        const words = rest;
        const had = out.outcomes.length;
        read(words);
        if (out.outcomes.length > had) out.outcomes[had].badly = undefined;
        continue;
      }
      if (/^(?:On a success|A successful)/i.test(s)) continue;
      // (Not "a save at the start of each of its turns or take": that comes with the effect)
      if (saving && !out.hit && !/^\s*at the (?:start|end) of each/i.test(rest)) out.hit = hitIn(rest);
      const had = out.outcomes.length;
      read(rest);
      // (The newer rules: "The target has the Poisoned condition and repeats the save...")
      const mine = out.outcomes[had];
      if (mine && again && out.save && !mine.again) mine.again = { save: out.save, at: again[1].toLowerCase() as "start" | "end" };
      continue;
    }
    // A hit that needs no save: a web, a sting
    const hit = /^(?:Hit: )(.*)$/i.exec(s);
    s = hit ? hit[1] : s;
    if (hit && !saving && !held) {
      const own = condsIn(s);
      const fx = fxIn(s);
      if (own.length || !empty(fx)) put({ conds: [...new Set(own.flatMap((f) => f.conds))], fx, ...lastsFor(own[0]?.after ?? s) });
      continue;
    }
    const free = new RegExp(`(?:make|with|succeeding on|by making) a (?:successful )?DC (\\d+) (strength|dexterity)(?: \\([a-z]+\\))? check`, "i").exec(s);
    if (free && last && !last.again && (last.conds.includes("restrained") || last.conds.includes("grappled"))) {
      last.again = { check: abilityOf(free[2]), at: "action" };
      out.dc ??= Number(free[1]);
    }
  }
  if (out.hit) out.hit = { ...out.hit, ...(out.save ? { save: out.save } : {}), ...(/\bhalf (?:as much|of (?:the|that|this)|the|that|this)?\s*(?:[a-z]+ )?damage|\bhalf damage/i.test(text) ? { half: true } : {}) };
  out.outcomes = out.outcomes.filter((o) => o.conds.length || !empty(o.fx));
  if (/\bwakes? up if (?:it|the target|the creature) takes? (?:any )?damage|\buntil (?:it|the target|the creature) takes damage\b|\bends for (?:the|a) (?:target|creature) if (?:it|the target|the creature) takes damage/i.test(text)) out.wakes = true;
  return out;
}

// ---------------------------------------------------------------------------
// The library's own
// ---------------------------------------------------------------------------

/** What the library knows better, by the action's name and words (put together: "Name. Words"). */
const KNOWN: readonly { is: RegExp; name: string; pick?: (text: string) => string | undefined }[] = [
  { is: /^frightful presence\./i, name: "Frightful Presence" },
  { is: /^weakening breath\./i, name: "Weakening Breath" },
  { is: /^slowing breath\./i, name: "Slowing Breath" },
  { is: /^sleep breath\..*unconscious for/i, name: "Sleep Breath" },
  { is: /^paralyzing breath\..*paralyzed for/i, name: "Paralyzing Breath" },
  { is: /^mucous cloud\./i, name: "Aboleth's mucus" },
  { is: /^hand crossbow\..*dc 13.*unconscious/i, name: "Drow Poison" },
  { is: /^slow\..*golem/i, name: "Golem's Slow" },
  { is: /^stench\./i, name: "Stench" },
  { is: /^fetid cloud\./i, name: "Fetid Cloud" },
  { is: /^spores\..*holy water/i, name: "Vrock's spores" },
  { is: /^luring song\./i, name: "Luring song" },
  { is: /^whelm\./i, name: "Whelmed" },
  { is: /^smother\./i, name: "Smothered by a rug" },
  { is: /^enslave\./i, name: "Enslaved" },
  { is: /^possession\./i, name: "Possessed" },
  { is: /^gibbering\./i, name: "Gibbering" },
  { is: /^intoxicating touch\./i, name: "Intoxicating Touch" },
  { is: /^channel negative energy\./i, name: "Channel Negative Energy" },
  { is: /^tendril\..*roper/i, name: "Roper's tendril" },
  { is: /^adhesive.*mimic/i, name: "Stuck to a mimic" },
  { is: /^blood drain\..*(?:1d4 ?\+ ?3)/i, name: "Blood drain" },
  { is: /^fey charm\..*dryad/i, name: "Fey Charm" },
  { is: /^charm\..*fiend/i, name: "Fiend's charm" },
  { is: /^charm\..*vampire/i, name: "Vampire's charm" },
  { is: /^chain\..*piercing damage at the start of each/i, name: "Held by chains" },
  { is: /^crush\..*darkmantle/i, name: "Attached to its face" },
  { is: /^bite\..*cloaker attaches/i, name: "Cloaker on its head" },
  { is: /^engulf\..*the cube/i, name: "Engulfed" },
  { is: /^engulf\..*shambling mound/i, name: "Engulfed by a shambling mound" },
  { is: /can't regain hit points, and it takes 21 \(6d6\) poison damage/i, name: "Pit fiend's poison" },
  { is: /^beard\..*can't regain hit points/i, name: "Bearded devil's poison" },
  { is: /infernal wound/i, name: "Infernal wound", pick: (t) => /\((1d10|3d6)\) hit points/i.exec(t)?.[1] },
  { is: /swallowed.*?\((?:2d4|3d6|6d6|12d6|16d6)\) acid damage at the start of each/i, name: "Swallowed", pick: (t) => /\((\d+d\d+)\) acid damage at the start of each/i.exec(t)?.[1] },
  { is: /\brestrained by webbing\b/i, name: "Caught in a web" },
  { is: /\bturn(?:s|ing)? to stone and is restrained\b/i, name: "Turning to stone" },
  { is: /stable but poisoned for 1 hour, even after regaining (?:hit points|hp), and is paralyzed/i, name: "Paralyzed by venom" },
  { is: /strength score is reduced/i, name: "Ability score lowered", pick: () => "Strength" },
  { is: /hit point maximum (?:is )?reduced by an amount equal to/i, name: "Maximum hit points lowered" },
  { is: /can't regain hit points, and its hit point maximum decreases/i, name: "Mummy rot" },
  { is: /can't regain hit points unless it is underwater/i, name: "Aboleth's disease" },
  { is: /until the disease is cured. Every 24 hours that elapse/i, name: "Wasting disease" },
  { is: /can't regain hit points except by magical means/i, name: "Diseased rat's bite" },
  { is: /cursed with (?:were ?\w+ )?lycanthropy/i, name: "Lycanthropy" },
  { is: /gains no benefit from finishing a short or long rest/i, name: "Rakshasa's curse" },
  { is: /\bignites\..*\(1d6\) fire damage at the end of each/i, name: "Set alight by a magmin" },
  { is: /(?:\bignites\.|catches fire;).*fire damage at the start of each/i, name: "On fire" },
  { is: /cumulative -1 penalty to the AC/i, name: "Corroded armor" },
  { is: /cumulative -1 penalty to damage rolls/i, name: "Corroded weapon" },
];

/** "Poisoned and unconscious" */
export const condsLabel = (conds: readonly string[]): string => {
  const all = conds.map((c, i) => (i ? conditionLabel(c).toLowerCase() : conditionLabel(c)));
  return all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}` : (all[0] ?? "");
};

/** An action with several breaths or roars in it, one by one. */
function partsOf(name: string, desc: string): { name: string; desc: string }[] {
  const heads = [...desc.matchAll(/(?:^|[\s\n])[-*•\s]*?([A-Z][a-z]+(?: [A-Z][a-z]+)* (?:Breath|Roar|Gas))\.\**\s+(?=[A-Z])/g)];
  if (heads.length < 2) return [{ name, desc }];
  return heads.map((h, i) => ({ name: h[1], desc: desc.slice(h.index! + h[0].length, heads[i + 1]?.index).trim() }));
}

/** What the monster's name is in its own words: "Adult Red Dragon" is "the dragon". */
const shortName = (name: string) => name.replace(/\s*\(.*\)$/, "").replace(/ \d+$/, "");

/** What an action can be used for on somebody: a button each. */
export function usesOf(action: { name: string; desc: string }, monster: string): ActionUse[] {
  const out: ActionUse[] = [];
  const title = action.name.replace(/\s*\([^)]*\)\s*$/, "").trim();
  const parts = partsOf(title, action.desc ?? "");
  const landed = /\b(?:attack|attack roll):/i.test(clean(action.desc ?? "")) || undefined;
  for (const part of parts) {
    const text = `${part.name}. ${clean(part.desc)}`;
    const read = readAction(part.desc);
    const known = KNOWN.find((k) => k.is.test(text));
    if (known) {
      const def = findDef(known.name)?.def;
      const said = read.outcomes[0];
      // The damage that goes with the save, first
      if (read.hit && read.save && !def?.hit) out.push(made(part.name, monster, { ...read, outcomes: [] }, parts.length > 1));
      if (def) {
        const again = againOf(def, paramsOf(def));
        const dc = again?.check ? (read.escape ?? read.dc) : read.dc;
        out.push({ label: def.name, name: def.name, pick: known.pick?.(text), dc, landed, save: def.save || again?.check ? undefined : read.save, ...(typeof def.rounds === "number" && said?.rounds !== undefined && said.rounds !== def.rounds && !def.countOn && !def.when ? { rounds: said.rounds, countOn: said.countOn, when: said.when } : {}) });
      }
      continue;
    }
    if (!read.outcomes.length && !(read.hit && read.save)) continue;
    out.push(made(part.name, monster, read, parts.length > 1));
  }
  return out;
}

function made(name: string, monster: string, read: ActionRead, byName?: boolean): ActionUse {
  const list = read.outcomes;
  const labelOf = (o: ActionOutcome) => condsLabel(o.conds) || name;
  const picks = list.length > 1 ? list.map((o, i) => `${labelOf(o)}${o.badly ? " (failed by 5 or more)" : list.some((x, k) => k < i && labelOf(x) === labelOf(o)) ? ` (${i + 1})` : ""}`) : undefined;
  const at = (pick: string) => list[picks ? Math.max(0, picks.indexOf(pick)) : 0] as ActionOutcome | undefined;
  const taken = findDef(name);
  const def: EffectDef = {
    // (Its own name, unless a spell or another entry has it)
    name: taken ? `${shortName(monster)}: ${name}` : name,
    kind: "feature",
    from: shortName(monster),
    on: "foe",
    rounds: list.length ? (p) => at(p.pick)!.rounds : 0,
    countOn: list[0]?.countOn,
    when: list[0]?.when,
    picks,
    save: read.save,
    dc: read.dc,
    conds: (p) => at(p.pick)?.conds ?? [],
    fx: (p) => at(p.pick)?.fx ?? {},
    again: (p) => at(p.pick)?.again,
    hit: read.hit && { ...read.hit, plain: true },
    note: read.wakes ? "Damage wakes it, or ends it." : undefined,
  };
  const dealt = read.hit ? [read.hit, read.hit.and].flatMap((h) => (h ? `${h.dice.replace(/([+-])/, " $1 ").replace("-", "−")} ${h.type ?? "damage"}` : [])).join(" + ") : name;
  return { label: byName ? name : list.length ? labelOf(list[0]) : dealt, damageOnly: !list.length || undefined, def, dc: read.dc };
}
