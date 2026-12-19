import type { ConstantValue, ParseNode } from "../engine/expr";

/** A DiceCloud calculated field, as sent by the API. */
export interface CalcField {
  calculation?: string;
  value?: ConstantValue;
  valueNode?: ParseNode;
  parseNode?: ParseNode;
  unaffected?: ConstantValue;
  effectIds?: string[];
  proficiencyIds?: string[];
  advantage?: number;
  disadvantage?: number;
  fail?: number;
  conditional?: string[];
  errors?: { type?: string; message?: string }[];
  parseError?: { message?: string };
}

/** Markdown text with embedded {calculations}. */
export interface InlineCalcField {
  text?: string;
  value?: string;
  inlineCalculations?: CalcField[];
}

export interface DCProp {
  _id: string;
  type: string;
  name?: string;
  variableName?: string;
  tags?: string[];
  libraryTags?: string[];
  parentId?: string;
  /** Tree order (schema v3 `left`, older `order`). */
  left: number;
  right?: number;
  removed?: boolean;
  disabled?: boolean;
  inactive?: boolean;
  overridden?: boolean;
  deactivatedBySelf?: boolean;
  deactivatedByAncestor?: boolean;
  deactivatedByToggle?: boolean;
  color?: string;
  icon?: { name?: string; shape?: string };
  summary?: InlineCalcField;
  description?: InlineCalcField;
  triggerIds?: { before?: string[]; after?: string[]; afterChildren?: string[] };
  silent?: boolean;
  [key: string]: any;
}

export interface DCCreature {
  _id: string;
  name?: string;
  alignment?: string;
  gender?: string;
  picture?: string;
  avatarPicture?: string;
  color?: string;
  owner?: string;
  writers?: string[];
  readers?: string[];
  public?: boolean;
  settings?: {
    hitDiceResetMultiplier?: number;
    hideRestButtons?: boolean;
    hideSpellcasting?: boolean;
    hideUnusedStats?: boolean;
    swapStatAndModifier?: boolean;
    [key: string]: unknown;
  };
  denormalizedStats?: { xp?: number; milestoneLevels?: number };
  [key: string]: any;
}

/** The raw response of GET /api/creature/:id */
export interface ApiCreatureResponse {
  meta?: { schemaVersion?: number };
  creatures: DCCreature[];
  creatureProperties: any[];
  creatureVariables: any;
}

/** A normalized character ready to be shown and rolled. */
export interface CharacterData {
  id: string;
  creature: DCCreature;
  props: DCProp[];
  byId: Map<string, DCProp>;
  children: Map<string, DCProp[]>;
  roots: DCProp[];
  variables: Record<string, any>;
  schemaVersion: number;
  fetchedAt: number;
}
