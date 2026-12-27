/**
 * One browser asking another for something about effects. The turn order is
 * the GM's to change and a sheet its player's, so a spell that lands on
 * somebody else's creature is asked for: of the GM's browser for the fight
 * and the monsters, of a player's for their character.
 *
 * A broadcast reaches everyone in the room. Whoever answers checks who's
 * asking by Owlbear's own connection, not by what the message says.
 */
import OBR from "@owlbear-rodeo/sdk";
import type { Ability, Again, Ending, Fx, Hit } from "../rules";
import { getPlayer, inOwlbear, whenReady } from "./env";
import { type SheetNote, plain } from "./inbox";
import { ASK_CHANNEL } from "./ids";

/** Somebody's creature: by its place in the turn order, its token, or its character. */
export interface Whose {
  combatant?: string;
  token?: string;
  character?: string;
  name?: string;
}

/** Hit points somebody loses, or gets back. */
export interface Dealt {
  amount: number;
  type?: string;
  heal?: boolean;
}

/** One attack, ray or blast as its caster's sheet rolled it. */
export interface Shot {
  toHit?: number;
  crit?: boolean;
  /** A natural 1. */
  fumble?: boolean;
  /** What it deals to those it gets. */
  full: Dealt[];
  /** What it deals to those who save (or whom it misses), when its card says so. */
  spared?: Dealt[];
}

/** What something does to hit points. */
export interface Harm {
  /** Only when it hits; or less, or nothing, for those who save. */
  by?: "attack" | "save";
  /** Rolled already: once for everybody alike, or a shot for each of its attacks. */
  dealt?: Shot[];
  /** Or still to be rolled, as the DM's spells are. */
  dice?: Hit;
  /** Half of it on a successful save. */
  half?: boolean;
  /** Not magic: a sword, a dragon's wing. */
  plain?: boolean;
}

/** What its card says it asks of those it's on, for what the library doesn't know. */
export interface CastAsk {
  attack?: "melee" | "ranged" | "weapon";
  save?: Ability;
  /** Grappling, shoving: Athletics or Acrobatics, whichever is better, against what whoever does it rolled (the DC). */
  contest?: boolean;
  half?: boolean;
  plain?: boolean;
}

/** An effect put on creatures by someone. */
export interface Cast {
  name: string;
  /** What it's called, where that isn't what it puts on them: "Grapple". */
  title?: string;
  pick?: string;
  level?: number;
  num?: number;
  dc?: number;
  /** What it does, for one somebody made up. */
  own?: Fx;
  /** A save that ends it, where the library has none for it. */
  again?: Again;
  note?: string;
  /** How long, if not as the library says (null: until it's removed). */
  rounds?: number | null;
  /** It takes its source's concentration, if not as the library says. */
  conc?: boolean;
  /** Only the DM knows of it. */
  secret?: boolean;
  /** Remind the DM on each of its turns. */
  remind?: boolean;
  /** Whose turns it's counted on, and when, if not as the library says. */
  countOn?: "source" | "target";
  when?: "start" | "end";
  /** Conditions it gives, if not as the library says. */
  conds?: string[];
  /** It's on a place: it's kept with its caster, and does nothing to them. */
  place?: boolean;
  /** Temporary hit points it gives, when they're rolled already. */
  temp?: number;
  /** What its caster rolled that decides who it's on: the attack, or how many hit points of creatures (Sleep). */
  rolled?: { hit?: number; crit?: boolean; pool?: number };
  source?: Whose;
  /** Since when the source's sheet says it concentrates on it, by its own clock. */
  since?: number;
  /** It was cast (or used) just now: whoever could save against it has to. (Otherwise somebody notes what's on their character.) */
  fresh?: boolean;
  /** What its caster rolled for its damage or healing. */
  dealt?: Shot[];
  ask?: CastAsk;
  /** Only what it deals: a sword's blow, Fireball. Nothing of it stays on anyone. */
  strike?: boolean;
  /** It comes with that attack (a smite's fire): the DM's record of it, which says whom it hit. */
  follows?: string;
  /** One for each creature; for several rays, one for each ray. */
  targets: Whose[];
}

export type AskWhat =
  /** Put an effect on creatures. */
  | { op: "cast"; cast: Cast }
  /** End an effect of the fight. Its source may end it for all; anyone else, for their own character (`who`). */
  | { op: "end"; effect: string; who?: Whose; all?: boolean; undone?: boolean }
  /** That was a slip of the finger: put it back. Only for whoever ended it. */
  | { op: "back"; effect: string }
  /** What the player asked for and the DM (or the other player, see "may") hasn't decided yet: they don't want it any more. */
  | { op: "unask"; call: string }
  /** The player's character attacked or cast a spell, or used something up. */
  | { op: "did"; who: Whose; what: Ending[]; used: string[] }
  /** The player rolled a save against an effect: something due, or an action to get rid of it. */
  | { op: "saved"; who: Whose; todo?: string; effect?: string; ok?: boolean; total?: number }
  /** The player rolled what the DM's browser asked their character for (see openCalls.ts). `secret`: they aren't to see it, so the DM's browser rolls it. */
  | { op: "rolled"; call: string; character: string; total?: number; ok?: boolean; secret?: boolean }
  /** Something is added to an attack made a moment ago: Bardic Inspiration to its roll, Sneak Attack to its damage. */
  | { op: "more"; call: string; toHit?: number; dealt?: Dealt[]; title: string }
  /** The caster rolls the monsters' saves, where the DM lets them. */
  | { op: "rollfor"; call: string }
  /** The player's turn is over. */
  | { op: "endturn"; who: Whose }
  /** The player used their character's reaction, or has it back. */
  | { op: "reaction"; who: Whose; used: boolean }
  /** For a player: how something of theirs went. `about`: the other player's answer to this (see playerAsks.ts). */
  | { op: "told"; text: string; good?: boolean; about?: string }
  /** For a character's player, while no GM is here: may this go on it? */
  | { op: "may"; cast: Cast }
  /** For a character's player: something for its sheet. */
  | { op: "sheet"; character: string; note: Omit<SheetNote, "id" | "t"> };

export interface Answer {
  ok: boolean;
  /** What happened, or why it didn't. */
  text?: string;
  /** It waits for the GM's say (did the target save?). */
  waits?: boolean;
  /** The rolls it waits for, when whoever asked may make them. */
  call?: string;
  /** The DM's record of it, for what's added to it later. */
  about?: string;
}

type Message =
  | { type: "ask"; id: string; to: string; from: string; what: AskWhat }
  | { type: "answer"; id: string; to: string; from: string; answer: Answer };

/** The GM, whoever that is. */
export const THE_GM = "gm";

/** Nobody there, or their browser is too slow. */
export class NoAnswer extends Error {}

function readMessage(data: unknown): Message | undefined {
  const m = data as Message | undefined;
  if (!m || typeof m !== "object" || typeof m.id !== "string" || typeof m.to !== "string" || typeof m.from !== "string") return undefined;
  if (m.type === "ask") return m.what && typeof m.what === "object" && typeof m.what.op === "string" ? m : undefined;
  return m.type === "answer" && m.answer && typeof m.answer === "object" ? m : undefined;
}

/** Ask the GM's browser, or a player's (by Owlbear id). Throws NoAnswer when there's nobody to answer. */
export async function ask(to: string, what: AskWhat, ms = 4000): Promise<Answer> {
  if (!inOwlbear) throw new NoAnswer("Not in an Owlbear room.");
  await whenReady();
  const me = await getPlayer();
  const id = `${me.id}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return new Promise<Answer>((resolve, reject) => {
    let stop: () => void = () => undefined;
    const timer = setTimeout(() => {
      stop();
      reject(new NoAnswer(to === THE_GM ? "The GM's browser didn't answer." : "Their browser didn't answer."));
    }, ms);
    stop = OBR.broadcast.onMessage(ASK_CHANNEL, ({ data }) => {
      const m = readMessage(data);
      if (m?.type !== "answer" || m.id !== id || m.to !== me.id) return;
      clearTimeout(timer);
      stop();
      resolve(m.answer);
    });
    const message: Message = { type: "ask", id, to, from: me.id, what: what.op === "sheet" ? { ...what, note: plain(what.note) } : what };
    OBR.broadcast.sendMessage(ASK_CHANNEL, message, { destination: "ALL" }).catch((err: unknown) => {
      clearTimeout(timer);
      stop();
      reject(err instanceof Error ? err : new Error(String(err)));
    });
  });
}

export interface Asker {
  id: string;
  name: string;
  role: "GM" | "PLAYER";
}

/** Who a message really came from; `undefined`: nobody in this room. */
async function askerOf(connectionId: string | undefined, claimed: string): Promise<Asker | undefined> {
  const me = await getPlayer();
  if (connectionId && connectionId === (await OBR.player.getConnectionId().catch(() => undefined))) return { id: me.id, name: me.name, role: me.role };
  const p = (await OBR.party.getPlayers()).find((x) => x.connectionId === connectionId);
  return p && p.id === claimed ? { id: p.id, name: p.name, role: p.role } : undefined;
}

/**
 * Answer what's asked of `me()` (the GM's one runner tab answers for "gm").
 * `handle` gives the answer, or undefined to leave it to someone else.
 */
export function answerAsks(me: () => string | undefined, handle: (what: AskWhat, asker: Asker) => Promise<Answer | undefined>): () => void {
  const seen = new Set<string>();
  return OBR.broadcast.onMessage(ASK_CHANNEL, ({ data, connectionId }) => {
    const m = readMessage(data);
    const mine = me();
    if (m?.type !== "ask" || !mine || m.to !== mine || seen.has(m.id)) return;
    seen.add(m.id);
    if (seen.size > 500) seen.clear();
    void (async () => {
      const asker = await askerOf(connectionId, m.from);
      if (!asker) return;
      const answer = await handle(m.what, asker).catch((err): Answer => ({ ok: false, text: (err as Error)?.message || String(err) }));
      if (!answer) return;
      const player = await getPlayer();
      const message: Message = { type: "answer", id: m.id, to: asker.id, from: player.id, answer };
      await OBR.broadcast.sendMessage(ASK_CHANNEL, message, { destination: "ALL" });
    })().catch((err) => console.warn("Couldn't answer another browser", err));
  });
}
