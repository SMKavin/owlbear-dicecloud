/** Reverse-domain style IDs used for broadcast channels and metadata. */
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

/** Same-origin channel between this extension's frames (popover, modal, background). */
export const FRAME_CHANNEL = "dicecloud-sheets";

export interface TokenLink {
  characterId: string;
  name: string;
  /** Owlbear player id of whoever linked the token; their browser keeps it in sync. */
  ownerId: string;
  ownerName?: string;
}

export interface TokenVitals {
  hp?: number;
  maxHp?: number;
  tempHp?: number;
  ac?: number;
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
