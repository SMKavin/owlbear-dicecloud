/** Reverse-domain style IDs used for broadcast channels and metadata. */
import type { Defenses } from "../engine/situation";
import type { OwnEffect } from "../sheet/ownEffects";

export const PLUGIN_ID = "com.dicecloud-sheets";

export const pluginId = (path: string) => `${PLUGIN_ID}/${path}`;

export const ROLL_CHANNEL = pluginId("roll");
/** Log history for players who join late, and "clear for everyone". */
export const HISTORY_CHANNEL = pluginId("history");
/** The GM asking a player's browser for a copy of a sheet DiceCloud won't show the GM. */
export const SHEET_CHANNEL = pluginId("sheet");
/** Player metadata: the characters a player has, with their session state (read by the GM). */
export const PARTY_KEY = pluginId("party");
export const LINK_KEY = pluginId("link");
export const VITALS_KEY = pluginId("vitals");

/** Stat Bubbles for D&D (Seamus Finlayson) item metadata. */
export const BUBBLES_KEY = "com.owlbear-rodeo-bubbles-extension/metadata";
/** Official Initiative Tracker item metadata. */
export const INITIATIVE_KEY = "rodeo.owlbear.initiative-tracker/metadata";
/** On a character's token: the player's latest initiative roll, { v, t }, for the turn order. */
export const INIT_ROLL_KEY = pluginId("initiative");

/** Scene metadata: the fight on this scene (small: no log, no stat blocks). */
export const FIGHT_KEY = pluginId("fight");
/** On a token: it's in the fight, so its menu offers to take it out rather than add it again. */
export const IN_FIGHT_KEY = pluginId("in-fight");
/** Broadcast: the fight right after each change, so players see it at once. */
export const FIGHT_CHANNEL = pluginId("fight");
/** Scene metadata: this scene's encounters (names, notes, location keys). */
export const ENCOUNTERS_KEY = pluginId("encounters");
/** On a token: the id of the encounter it belongs to. */
export const ENCOUNTER_KEY = pluginId("encounter");
/** On a token: conditions this extension keeps (Condition Markers keeps its own as markers). */
export const CONDITIONS_KEY = pluginId("conditions");
/** On a character's token: what its player's browser should do on the sheet (see inbox.ts). */
export const INBOX_KEY = pluginId("inbox");
/** Broadcast: one browser asking another for something about effects (see ask.ts). */
export const ASK_CHANNEL = pluginId("ask");
/** Broadcast: the GM asking for a player's session state, and the player's answers. */
export const STATE_CHANNEL = pluginId("state");
/** Broadcast: frames of this extension in other players' browsers (e.g. "a fight started"). */
export const NOTICE_CHANNEL = pluginId("notice");

/** Same-origin channel between this extension's frames (popover, modal, background). */
export const FRAME_CHANNEL = "dicecloud-sheets";

export interface TokenLink {
  characterId: string;
  name: string;
  /** Owlbear player id of whoever linked the token; their browser keeps it in sync. */
  ownerId: string;
  ownerName?: string;
  /** When a DM said whose it is (dm/handOver.ts). */
  said?: number;
}

export interface TokenVitals {
  hp?: number;
  /** With what's on the character (Aid's 5 more); `ownMax`: without. */
  maxHp?: number;
  ownMax?: number;
  tempHp?: number;
  /** When hit points last went down without the character being hurt: an effect that gave them ended. */
  quiet?: number;
  ac?: number;
  /** The spell the character is concentrating on, from their sheet, and when that last changed. */
  conc?: string;
  concAt?: number;
  /** At 0 hit points: its death saves, made and failed. */
  ds?: [number, number];
  /** Initiative bonus and advantage (1, -1), so the GM can roll it for them. */
  init?: number;
  initAdv?: number;
  /** Dexterity modifier, for Mage Armor; what the AC starts from (armor, or 10 and Dexterity), and whether it's armor. */
  dex?: number;
  acFrom?: number;
  armored?: boolean;
  /** Effects the sheet's numbers include already (DiceCloud's own Haste), so the turn order doesn't add them again. */
  has?: string[];
  /** Effects the character's sheet keeps itself. */
  fx?: OwnEffect[];
  /** What the character resists by itself. */
  def?: Defenses;
  /** Its six saving throws and ability modifiers, so the GM can roll for it. */
  saves?: number[];
  mods?: number[];
  /** Its eighteen skills in the order of SKILL_NAMES, and its passive Perception, Investigation and Insight. */
  skills?: number[];
  passive?: number[];
  /** Its spells' save DC and modifier, and its level, for spells the GM puts on others for it. */
  dc?: number;
  cast?: number;
  lvl?: number;
  /** Levels by class ("cleric"). */
  cls?: Record<string, number>;
  /** False: Stat Bubbles' numbers weren't written along with it (see obr/vitals.ts). */
  synced?: false;
  updatedAt: number;
}

export function readLink(metadata: Record<string, unknown> | undefined): TokenLink | undefined {
  const link = metadata?.[LINK_KEY] as TokenLink | undefined;
  if (link && typeof link === "object" && typeof link.characterId === "string") return link;
  return undefined;
}

export function readVitals(metadata: Record<string, unknown> | undefined): TokenVitals | undefined {
  const v = metadata?.[VITALS_KEY] as TokenVitals | undefined;
  if (v && typeof v === "object") return v;
  return undefined;
}

/** Path of a page in this extension, honouring the build's base path. */
export function extensionPath(page: string): string {
  const base = import.meta.env.BASE_URL || "/";
  return `${base.endsWith("/") ? base : base + "/"}${page.replace(/^\//, "")}`;
}
