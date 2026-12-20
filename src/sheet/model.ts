/**
 * Organizes a DiceCloud character into the sections a character sheet shows,
 * following the same visibility rules as DiceCloud's own sheet tabs.
 */
import type { CharacterData, DCProp } from "../dicecloud/types";
import { sameEffect } from "../dicecloud/effects";
import { ancestors, descendants } from "../dicecloud/normalize";
import { mergeVariableCopy, type PropView } from "../engine/scope";

export const CORE_ABILITIES = ["strength", "dexterity", "constitution", "intelligence", "wisdom", "charisma"];

export const ACTION_TYPE_ORDER = ["action", "bonus", "attack", "reaction", "free", "long"] as const;
export const ACTION_TYPE_LABELS: Record<string, string> = {
  action: "Actions",
  bonus: "Bonus actions",
  attack: "Attacks",
  reaction: "Reactions",
  free: "Free actions",
  long: "Longer actions",
  event: "Events",
};

export interface SpellGroup {
  list?: DCProp;
  spells: DCProp[];
}

export interface ContainerGroup {
  container: DCProp;
  items: DCProp[];
}

export interface Sheet {
  id: string;
  name: string;
  picture?: string;
  color?: string;
  alignment?: string;
  gender?: string;
  race?: string;
  background?: string;
  classes: { id: string; name: string; level: number }[];
  level?: number;
  xp?: number;

  abilities: DCProp[];
  stats: DCProp[];
  modifiers: DCProp[];
  healthBars: DCProp[];
  hitDice: DCProp[];
  resources: DCProp[];
  spellSlots: DCProp[];

  saves: DCProp[];
  skills: DCProp[];
  checks: DCProp[];
  languages: DCProp[];
  tools: DCProp[];
  weapons: DCProp[];
  armor: DCProp[];

  toggles: DCProp[];
  buffs: DCProp[];
  multipliers: { immunities: string[]; resistances: string[]; vulnerabilities: string[] };

  actions: Record<string, DCProp[]>;
  events: DCProp[];
  /** Event actions an applied effect brings, shown under the action that applied it (Arcane Recovery's choices). */
  effectEvents: DCProp[];
  /**
   * Death saves kept in DiceCloud (libraries like Tameran's track them as
   * attributes that switch on at 0 HP), with the action that rolls them.
   */
  deathSaves?: { successes: DCProp; failures: DCProp; action?: DCProp };
  spellGroups: SpellGroup[];
  hasSpells: boolean;

  equipped: DCProp[];
  carried: DCProp[];
  containers: ContainerGroup[];
  coins: { pp: number; gp: number; ep: number; sp: number; cp: number; ids: string[] };

  features: DCProp[];
  notes: DCProp[];

  hp?: DCProp;
  tempHp?: DCProp;
  ac?: number;
  speed?: number;
  initiative?: { bonus: number; advantage: number };
  proficiencyBonus?: number;
  weightCarried?: number;
  carryCapacity?: number;
}

function numberVar(char: CharacterData, view: PropView, name: string): number | undefined {
  const raw = char.variables[name];
  if (raw === undefined || raw === null) return undefined;
  let value: any = raw;
  if (typeof raw === "object") {
    if (raw._propId) {
      const prop = char.byId.get(String(raw._propId).split("_")[0]);
      value = prop ? view(prop).value : undefined;
    } else if (raw._id && char.byId.has(raw._id)) {
      value = mergeVariableCopy(raw, view(char.byId.get(raw._id)!)).value;
    } else {
      value = raw.value;
    }
  }
  // Constants keep their value as a parse node: {parseType: "constant", value}
  if (value && typeof value === "object" && "value" in value) value = (value as { value: unknown }).value;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

export function propFromVariable(char: CharacterData, view: PropView, name: string): DCProp | undefined {
  const raw = char.variables[name];
  if (!raw || typeof raw !== "object") return undefined;
  if (raw._propId) {
    const prop = char.byId.get(String(raw._propId).split("_")[0]);
    return prop ? view(prop) : undefined;
  }
  if (raw._id && char.byId.has(raw._id)) return mergeVariableCopy(raw, view(char.byId.get(raw._id)!));
  return undefined;
}

const COIN_RE = /^(?:(plat(?:inum)?|gold|electrum|silver|copper)(?: coins?| pieces?)?|(pp|gp|ep|sp|cp))$/i;

function coinKey(name: string): "pp" | "gp" | "ep" | "sp" | "cp" | undefined {
  const m = name.trim().match(COIN_RE);
  if (!m) return;
  const word = (m[1] || m[2]).toLowerCase();
  if (word.startsWith("plat") || word === "pp") return "pp";
  if (word === "gold" || word === "gp") return "gp";
  if (word === "electrum" || word === "ep") return "ep";
  if (word === "silver" || word === "sp") return "sp";
  if (word === "copper" || word === "cp") return "cp";
  return;
}

/** Whether the sheet shows an attribute (DiceCloud hides utility attributes, and ones set to hide at zero). */
export function attributeVisible(p: DCProp): boolean {
  if (p.inactive || p.overridden || p.removed) return false;
  if (p.attributeType === "utility") return false;
  if (p.hideWhenTotalZero && Number(p.total) === 0) return false;
  if (p.hideWhenValueZero && Number(p.value) === 0) return false;
  return true;
}

export function isPrepared(spell: DCProp): boolean {
  return !!spell.prepared || !!spell.alwaysPrepared || (spell.level ?? 0) === 0 || !spell.deactivatedBySelf;
}

export function buildSheet(char: CharacterData, view: PropView): Sheet {
  const creature = char.creature;
  const props = char.props.map(view);

  const byAttributeType = (type: string) =>
    props.filter((p) => p.type === "attribute" && p.attributeType === type && attributeVisible(p));
  const bySkillType = (type: string) =>
    props.filter((p) => p.type === "skill" && p.skillType === type && !p.inactive && !p.overridden);

  // Abilities: core six first, in the usual order
  const abilities = byAttributeType("ability").sort((a, b) => {
    const ia = CORE_ABILITIES.indexOf(a.variableName ?? "");
    const ib = CORE_ABILITIES.indexOf(b.variableName ?? "");
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || a.left - b.left;
  });

  const saves = bySkillType("save").sort((a, b) => {
    const ia = CORE_ABILITIES.indexOf(a.ability ?? "");
    const ib = CORE_ABILITIES.indexOf(b.ability ?? "");
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || a.left - b.left;
  });
  const skills = bySkillType("skill").sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));

  const healthBars = byAttributeType("healthBar");
  // Hidden bars still count here: libraries hide temporary hit points while they're 0.
  const activeHealthBars = props.filter(
    (p) => p.type === "attribute" && p.attributeType === "healthBar" && !p.inactive && !p.overridden && !p.removed,
  );
  const hp =
    activeHealthBars.find((p) => p.variableName === "hitPoints") ??
    activeHealthBars.find((p) => /^(hit ?points|hp)$/i.test(p.name ?? "")) ??
    healthBars.find((p) => !/temp/i.test(`${p.name} ${p.variableName}`));
  const tempHp = activeHealthBars.find((p) => p !== hp && /temp/i.test(`${p.name} ${p.variableName}`));

  // Classes
  const classes: Sheet["classes"] = [];
  for (const p of props) {
    if (p.type === "class" && !p.inactive) {
      classes.push({ id: p._id, name: p.name || p.variableName || "Class", level: Number(p.level) || 0 });
    }
  }
  if (!classes.length) {
    const byVar = new Map<string, { id: string; name: string; level: number }>();
    for (const p of props) {
      if (p.type !== "classLevel" || p.inactive) continue;
      const key = p.variableName || p.name || "class";
      const level = Number(p.level) || 0;
      const existing = byVar.get(key);
      if (!existing || level > existing.level) {
        byVar.set(key, { id: p._id, name: (p.name || key).replace(/\s*\d+$/, ""), level });
      }
    }
    classes.push(...byVar.values());
  }

  // Race and background from tagged properties (DiceCloud's library convention)
  let race: string | undefined;
  let subrace: string | undefined;
  let background: string | undefined;
  for (const p of props) {
    if (!["folder", "feature", "note", "slotFiller", "propertySlot"].includes(p.type)) continue;
    const tags = [...(p.tags ?? []), ...(p.libraryTags ?? [])].map((t) => String(t).toLowerCase());
    if (!race && tags.includes("race") && p.name) race = p.name;
    else if (!subrace && tags.includes("subrace") && p.name) subrace = p.name;
    else if (!background && tags.includes("background") && p.name) background = p.name;
  }
  if (subrace) race = race && !subrace.includes(race) ? `${subrace} ${race}` : subrace;

  // Toggles and buffs
  const toggles = props.filter(
    (p) => p.type === "toggle" && p.showUI && !p.deactivatedByToggle && !p.deactivatedByAncestor && !p.removed,
  );
  const buffs = props.filter((p) => p.type === "buff" && !p.inactive);

  const multipliers = { immunities: [] as string[], resistances: [] as string[], vulnerabilities: [] as string[] };
  for (const p of props) {
    if (p.type !== "damageMultiplier" || p.inactive) continue;
    const list =
      p.value === 0 ? multipliers.immunities : p.value === 0.5 ? multipliers.resistances : p.value === 2 ? multipliers.vulnerabilities : undefined;
    for (const t of p.damageTypes ?? []) if (list && !list.includes(t)) list.push(t);
  }

  // Actions
  const actions: Record<string, DCProp[]> = {};
  const events: DCProp[] = [];
  for (const p of props) {
    if (p.type !== "action" || p.inactive) continue;
    if (p.actionType === "event") {
      if (!p.overridden) events.push(p);
      continue;
    }
    const type = p.actionType || "action";
    (actions[type] ??= []).push(p);
  }

  // Death saves tracked by the character in DiceCloud
  let deathSaves: Sheet["deathSaves"];
  const dsSuccesses = props.find((p) => p.type === "attribute" && p.variableName === "deathSaveSuccesses" && !p.inactive);
  const dsFailures = props.find((p) => p.type === "attribute" && p.variableName === "deathSaveFails" && !p.inactive);
  if (dsSuccesses && dsFailures) {
    const rollsDeathSave = (a: DCProp) =>
      descendants(char, a._id).some((d) => d.type === "savingThrow" && d.stat === "deathSave") || /death sav/i.test(a.name ?? "");
    const action = props.find((p) => p.type === "action" && !p.inactive && rollsDeathSave(p));
    deathSaves = { successes: dsSuccesses, failures: dsFailures, action };
  }

  // Events an applied effect brings go with the action that applied it (Arcane
  // Recovery's choices); the rest stay with the rests, like a library's
  // introduction card that no action applied
  const listedEvents = deathSaves?.action ? events.filter((e) => e._id !== deathSaves!.action!._id) : events;
  const inEffect = listedEvents.filter((e) => ancestors(char, e).some((a) => a.type === "buff" && !a.inactive));
  const followUps = effectFollowUps(char, { actions }, inEffect);
  const followUpIds = new Set<string>();
  for (const entries of followUps.bySource.values()) {
    for (const entry of entries) for (const a of entry.actions) followUpIds.add(a._id);
  }
  // A second copy of an effect repeats its choices: they're left out everywhere
  const duplicateIds = new Set(followUps.duplicates.map((a) => a._id));
  const effectEvents = listedEvents.filter((e) => followUpIds.has(e._id));
  const standaloneEvents = listedEvents.filter((e) => !followUpIds.has(e._id) && !duplicateIds.has(e._id));

  // Spells
  const spellLists = props.filter((p) => p.type === "spellList" && !p.inactive);
  const spellListIds = new Set(spellLists.map((l) => l._id));
  const spellVisible = (p: DCProp) =>
    p.type === "spell" && !p.deactivatedByAncestor && !p.deactivatedByToggle && !p.removed;
  const spellGroups: SpellGroup[] = [];
  const placed = new Set<string>();
  for (const list of spellLists) {
    // Skip lists nested in another list, their spells show in the outer one
    if (ancestors(char, list).some((a) => spellListIds.has(a._id))) continue;
    const spells = descendants(char, list._id)
      .map(view)
      .filter(spellVisible)
      .sort((a, b) => (a.level ?? 0) - (b.level ?? 0) || a.left - b.left);
    spells.forEach((s) => placed.add(s._id));
    spellGroups.push({ list, spells });
  }
  const loose = props
    .filter((p) => spellVisible(p) && !placed.has(p._id))
    .sort((a, b) => (a.level ?? 0) - (b.level ?? 0) || a.left - b.left);
  if (loose.length) spellGroups.push({ spells: loose });
  // A spell list counts even while it's empty: spells can be added to it
  const hasSpells = spellGroups.some((g) => g.spells.length > 0 || !!g.list);

  // Inventory
  const containers = props.filter((p) => p.type === "container" && !p.inactive);
  const containerIds = new Set(containers.map((c) => c._id));
  const inContainer = (p: DCProp) => ancestors(char, p).some((a) => containerIds.has(a._id));
  const equipped = props.filter((p) => p.type === "item" && p.equipped && !p.inactive);
  const carried = props.filter(
    (p) =>
      p.type === "item" && !p.equipped && !p.deactivatedByAncestor && !p.deactivatedByToggle && !p.removed && !inContainer(p),
  );
  const containerGroups: ContainerGroup[] = containers
    .filter((c) => !ancestors(char, c).some((a) => containerIds.has(a._id)))
    .map((container) => ({
      container,
      items: descendants(char, container._id)
        .map(view)
        .filter((p) => (p.type === "item" || p.type === "container") && !p.removed),
    }));

  const coins = { pp: 0, gp: 0, ep: 0, sp: 0, cp: 0, ids: [] as string[] };
  for (const p of props) {
    if (p.type !== "item" || !p.name) continue;
    const key = coinKey(p.name);
    if (!key) continue;
    coins[key] += Number(p.quantity) || 0;
    coins.ids.push(p._id);
  }

  const features = props.filter((p) => p.type === "feature" && !p.inactive);
  const notes = props.filter((p) => p.type === "note" && !p.inactive);

  const initiativeProp = propFromVariable(char, view, "initiative");
  const dexMod = propFromVariable(char, view, "dexterity")?.modifier;
  const initiative = initiativeProp
    ? {
        bonus: Number(initiativeProp.value) || 0,
        advantage: Number(initiativeProp.advantage) || 0,
      }
    : dexMod !== undefined
      ? { bonus: Number(dexMod) || 0, advantage: 0 }
      : undefined;

  return {
    id: char.id,
    name: creature.name || "Unnamed character",
    picture: creature.avatarPicture || creature.picture,
    color: creature.color,
    alignment: creature.alignment,
    gender: creature.gender,
    race,
    background,
    classes,
    level: numberVar(char, view, "level"),
    xp: creature.denormalizedStats?.xp,
    abilities,
    stats: byAttributeType("stat"),
    modifiers: byAttributeType("modifier"),
    healthBars,
    hitDice: byAttributeType("hitDice"),
    resources: byAttributeType("resource"),
    spellSlots: byAttributeType("spellSlot").sort(
      (a, b) => (Number(a.spellSlotLevel?.value) || 0) - (Number(b.spellSlotLevel?.value) || 0) || a.left - b.left,
    ),
    saves,
    skills,
    checks: bySkillType("check"),
    languages: bySkillType("language"),
    tools: bySkillType("tool"),
    weapons: bySkillType("weapon"),
    armor: bySkillType("armor"),
    toggles,
    buffs,
    multipliers,
    actions,
    events: standaloneEvents,
    effectEvents,
    deathSaves,
    spellGroups,
    hasSpells,
    equipped,
    carried,
    containers: containerGroups,
    coins,
    features,
    notes,
    hp,
    tempHp,
    ac: numberVar(char, view, "armor"),
    speed: numberVar(char, view, "speed"),
    initiative,
    proficiencyBonus: numberVar(char, view, "proficiencyBonus"),
    weightCarried: numberVar(char, view, "weightCarried"),
    carryCapacity: numberVar(char, view, "carryCapacity"),
  };
}

/** Passive score for a skill, DiceCloud style. */
export function passiveScore(skill: DCProp): number {
  const adv = Number(skill.advantage) || 0;
  return 10 + (Number(skill.value) || 0) + (Number(skill.passiveBonus) || 0) + (adv > 0 ? 5 : adv < 0 ? -5 : 0);
}

/** Ability score modifier from a score. */
export function abilityModifier(score: number): number {
  return Math.floor((score - 10) / 2);
}

export function spellSlotLevel(slot: DCProp): number {
  return Number(slot.spellSlotLevel?.value) || 0;
}

/** Text describing a spell's components, e.g. "V, S, M (a feather)". */
export function spellComponents(spell: DCProp): string {
  const parts: string[] = [];
  if (spell.verbal) parts.push("V");
  if (spell.somatic) parts.push("S");
  if (spell.material) parts.push(`M (${spell.material})`);
  return parts.join(", ");
}

export const SPELL_SCHOOLS: Record<string, string> = {
  abjuration: "Abjuration",
  conjuration: "Conjuration",
  divination: "Divination",
  enchantment: "Enchantment",
  evocation: "Evocation",
  illusion: "Illusion",
  necromancy: "Necromancy",
  transmutation: "Transmutation",
};

/**
 * Actions that an applied effect brings, placed under the action that applied
 * it: using Arcane Recovery puts its "Recover Level N Spell Slot" choices
 * right below it.
 */
export function effectFollowUps(char: CharacterData, sheet: { actions: Record<string, DCProp[]> }, effectActions: DCProp[]) {
  type Entry = { buff: DCProp; actions: DCProp[] };
  // One group per effect: a source can apply more than one
  const bySource = new Map<string, Entry[]>();
  const unplaced: Entry[] = [];
  /** Choices in a second copy of an effect, which aren't shown */
  const duplicates: DCProp[] = [];
  const sources = Object.values(sheet.actions).flat();
  for (const action of effectActions) {
    const buff = ancestors(char, action).find((a) => a.type === "buff" && !a.inactive);
    if (!buff) continue;
    const source = sources.find(
      (s) => s._id !== action._id && descendants(char, s._id).some((d) => d.type === "buff" && d.inactive && d.name && d.name === buff.name),
    );
    const list = source ? (bySource.get(source._id) ?? []) : unplaced;
    if (source && !bySource.has(source._id)) bySource.set(source._id, list);
    let entry = list.find((e) => sameEffect(e.buff, buff));
    if (!entry) {
      entry = { buff, actions: [] };
      list.push(entry);
    }
    // A second copy of the effect brings the same choices again: show them once
    if (entry.buff._id !== buff._id) {
      duplicates.push(action);
      continue;
    }
    entry.actions.push(action);
  }
  return { bySource, unplaced, duplicates };
}
