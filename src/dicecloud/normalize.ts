import { linkTriggers } from "./triggers";
import type { ApiCreatureResponse, CharacterData, DCCreature, DCProp } from "./types";

/**
 * Accepts the many shapes DiceCloud data can arrive in and returns a
 * normalized character:
 *  - REST API responses (schema v2 with parent/ancestors/order, or v3 with
 *    parentId/root/left)
 *  - live (DDP) collections
 */
export function normalizeCharacter(
  input: ApiCreatureResponse,
  opts: { creatureId?: string; fetchedAt?: number } = {},
): CharacterData {
  if (!input || !Array.isArray(input.creatures) || !input.creatures.length) {
    throw new Error("DiceCloud didn't return a character");
  }
  const creature: DCCreature =
    (opts.creatureId && input.creatures.find((c) => c._id === opts.creatureId)) || input.creatures[0];
  const id = creature._id;
  const schemaVersion = input.meta?.schemaVersion ?? 2;

  const props: DCProp[] = [];
  for (const raw of input.creatureProperties || []) {
    if (!raw || typeof raw !== "object" || raw.removed) continue;
    props.push(normalizeProp(raw, id));
  }
  props.sort((a, b) => a.left - b.left);
  // dicecloud.com doesn't store which triggers fire on which property
  linkTriggers(props);

  let variables: Record<string, any> = {};
  const rawVars = input.creatureVariables;
  if (Array.isArray(rawVars)) {
    variables = rawVars.find((v) => v?._creatureId === id) || rawVars[0] || {};
  } else if (rawVars && typeof rawVars === "object") {
    variables = rawVars;
  }

  return {
    id,
    creature,
    ...treeOf(props),
    variables,
    schemaVersion,
    fetchedAt: opts.fetchedAt ?? Date.now(),
  };
}

/** Properties in tree order, by id and by what they're in. */
export function treeOf(props: DCProp[]): Pick<CharacterData, "props" | "byId" | "children" | "roots"> {
  const byId = new Map<string, DCProp>();
  for (const p of props) byId.set(p._id, p);

  const children = new Map<string, DCProp[]>();
  const roots: DCProp[] = [];
  for (const p of props) {
    if (p.parentId && byId.has(p.parentId)) {
      const list = children.get(p.parentId);
      if (list) list.push(p);
      else children.set(p.parentId, [p]);
    } else {
      roots.push(p);
    }
  }
  return { props, byId, children, roots };
}

function normalizeProp(raw: any, creatureId: string): DCProp {
  const prop: DCProp = { ...raw };
  // Parent: v3 parentId, v2 parent: {id, collection}
  if (!prop.parentId && raw.parent && typeof raw.parent === "object") {
    if (raw.parent.collection === "creatureProperties" && raw.parent.id !== creatureId) {
      prop.parentId = raw.parent.id;
    }
  }
  // Order: v3 left, v2 order
  if (typeof prop.left !== "number") {
    prop.left = typeof raw.order === "number" ? raw.order : Number.MAX_SAFE_INTEGER - 1;
  }
  if (!Array.isArray(prop.tags)) prop.tags = [];
  return prop;
}

/** All descendants of a property in tree order. */
export function descendants(char: CharacterData, propId: string): DCProp[] {
  const out: DCProp[] = [];
  const stack = [...(char.children.get(propId) ?? [])].reverse();
  while (stack.length) {
    const p = stack.pop()!;
    out.push(p);
    const kids = char.children.get(p._id);
    if (kids) stack.push(...[...kids].reverse());
  }
  return out;
}

/** Ancestors of a property, nearest first. */
export function ancestors(char: CharacterData, prop: DCProp): DCProp[] {
  const out: DCProp[] = [];
  let current: DCProp | undefined = prop;
  let guard = 0;
  while (current?.parentId && guard++ < 200) {
    current = char.byId.get(current.parentId);
    if (current) out.push(current);
  }
  return out;
}

export function childrenOf(char: CharacterData, propId: string): DCProp[] {
  return char.children.get(propId) ?? [];
}

export function propTitle(prop: DCProp | undefined): string {
  if (!prop) return "";
  if (prop.name) return prop.name;
  return PROPERTY_NAMES[prop.type] ?? prop.type;
}

const PROPERTY_NAMES: Record<string, string> = {
  action: "Action",
  adjustment: "Attribute damage",
  attribute: "Attribute",
  branch: "Branch",
  buff: "Buff",
  buffRemover: "Remove buff",
  class: "Class",
  classLevel: "Class level",
  constant: "Constant",
  container: "Container",
  damage: "Damage",
  damageMultiplier: "Damage multiplier",
  effect: "Effect",
  feature: "Feature",
  folder: "Folder",
  item: "Item",
  note: "Note",
  pointBuy: "Point buy",
  proficiency: "Proficiency",
  propertySlot: "Slot",
  reference: "Reference",
  roll: "Roll",
  savingThrow: "Saving throw",
  skill: "Skill",
  spellList: "Spell list",
  spell: "Spell",
  toggle: "Toggle",
  trigger: "Trigger",
};

/**
 * Extract a DiceCloud character ID from a sheet URL, API URL or bare ID.
 * DiceCloud IDs are 17 character Meteor IDs.
 */
export function parseCharacterId(input: string): string | undefined {
  const text = input.trim();
  if (!text) return;
  const urlMatch = text.match(/(?:character|creature)\/([A-Za-z0-9]{10,32})/);
  if (urlMatch) return urlMatch[1];
  if (/^[A-Za-z0-9]{10,32}$/.test(text)) return text;
  return;
}
