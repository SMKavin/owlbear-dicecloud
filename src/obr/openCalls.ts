/**
 * What the DM's browser puts on the scene for players: rolls their own
 * characters still have to make (a save against the dragon's breath, a check
 * the DM asked for), what they asked the DM for, and how this table plays.
 * Only the DM's browser writes it; players' browsers answer over ask.ts.
 *
 * Everybody's browser gets the scene, so there's nothing in it that isn't
 * for players: no monsters' saves, and no DC when they aren't told.
 */
import type { Ability } from "../rules";
import { pluginId } from "./ids";

/** Scene metadata: OpenCall[]. */
export const CALLS_KEY = pluginId("calls");
/** Scene metadata: how this table plays, where it isn't the usual way (TableRules). */
export const TABLE_KEY = pluginId("table");

export interface OpenCall {
  id: string;
  at: number;
  /** "Fireball", "Perception check". */
  title: string;
  /** Whoever it's from: "Mira", "Adult Red Dragon". */
  from?: string;
  asked?: { kind: "save" | "check"; ability: Ability; skill?: string; /** ...or this one, if they're better at that. */ or?: { ability: Ability; skill: string }; adv?: 1 | -1 };
  /** Not a roll: the DM calls a rest, and each takes it. */
  rest?: "shortRest" | "longRest";
  dc?: number;
  /** The DM asked for it: it isn't against anything. */
  plain?: boolean;
  /** Whose characters still have to: the player's Owlbear id, the character's id and name. */
  who: { p: string; c: string; n: string }[];
  /** Nothing to roll: this player wants it on these, and that waits for the DM's yes. (Older versions pass over it.) */
  waits?: { p: string; on: { n: string; t?: string; c?: string }[] };
}

/** How the DM set the table up, as far as players' browsers have to know. */
export interface TableRules {
  /** Who rolls characters' saves: their players (the usual way), the DM, or they're rolled at once. */
  saves: "player" | "dm" | "auto";
  /** What players put on others: the DM is asked first, only for what isn't a player's character, or it's on at once. */
  effects: "ask" | "monsters" | "free";
  /** Players see the DC of what they roll against. */
  dc: boolean;
  /** Players may end their own turns. */
  endTurn: boolean;
  /** Attacks and spells that hurt ask who they're on, and the DM's browser says whether they hit. */
  targets: boolean;
  /** Reactions are kept track of. */
  reactions: boolean;
  /** At 0 hit points a character is unconscious, and damage is a failed death save. */
  at0: boolean;
  /** A ring around whoever's turn it is on the map. */
  ring: boolean;
  /** Monsters that are down are crossed out on the map. */
  downs: boolean;
}

export const USUAL_RULES: TableRules = { saves: "player", effects: "ask", dc: true, endTurn: true, targets: true, reactions: true, at0: true, ring: true, downs: true };

export function readOpenCalls(metadata: Record<string, unknown> | undefined): OpenCall[] {
  const list = metadata?.[CALLS_KEY];
  return Array.isArray(list) ? (list as OpenCall[]).filter((c) => c && typeof c === "object" && typeof c.id === "string" && Array.isArray(c.who) && (!!c.asked || !!c.rest || (!!c.waits && Array.isArray(c.waits.on)))) : [];
}

export function readRules(metadata: Record<string, unknown> | undefined): TableRules {
  const r = metadata?.[TABLE_KEY] as Partial<TableRules> | undefined;
  return { ...USUAL_RULES, ...(r && typeof r === "object" ? r : {}) };
}

/** What goes on the scene for these rules: only what isn't the usual way, or nothing. */
export function rulesToKeep(r: TableRules): Partial<TableRules> | undefined {
  const other = Object.fromEntries(Object.entries(r).filter(([k, v]) => USUAL_RULES[k as keyof TableRules] !== v));
  return Object.keys(other).length ? (other as Partial<TableRules>) : undefined;
}
