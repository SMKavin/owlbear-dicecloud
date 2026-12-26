/**
 * Rolls that outlive the page they were made on. A roll with 3D dice takes a
 * few seconds, and closing the sheet meanwhile took the roll with it: the
 * dice stopped on the map, and nothing ever came of them.
 *
 * So each roll is opened with the background page, which is there as long as
 * the room is. If the page that made it goes away before the roll is
 * finished, the background page finishes it: with the same dice (it hears
 * Dice+'s results too) and the choices already made.
 */
import OBR from "@owlbear-rodeo/sdk";
import type { DiceRequest, DiceRoller, RollMeta } from "../engine/dice";
import type { Advantage, RollCard, Visibility } from "../engine/rollCard";
import type { AttackTarget } from "../engine/executor";
import type { Situation } from "../engine/situation";
import type { RollJob } from "../sheet/rollJobs";
import type { LocalState } from "../sheet/state";
import { DICE_ERROR_CHANNEL, DICE_RESULT_CHANNEL, type Faces, dealFaces, readDiceError, readDiceResult } from "./dicePlus";
import { pageMark } from "./tab";

export interface RollTicket {
  id: string;
  characterId: string;
  job: RollJob;
  /** Advantage the player asked for, or 0. */
  chosen: Advantage;
  visibility: Visibility;
  /** What was on the character. */
  situation: Situation;
  /** Who its attacks were aimed at. */
  target?: AttackTarget;
  /** The character is the player's own: its sheet changes with the roll. */
  editable: boolean;
  /** Someone else's character: its state as the page had it. */
  state?: LocalState;
}

/** For the pages: tell the background page how a roll is getting on. */
export interface RollKeeper {
  /** A RollTicket (as JSON), and the page it's made on. */
  open(ticket: string, page: Window): void;
  /** Dice+ was asked for dice, under this id. */
  asked(id: string, rollId: string): void;
  /** The player is being asked to choose something... */
  choosing(id: string): void;
  /** ...and chose (ids, as JSON). */
  chose(id: string, answer: string): void;
  /** The sheet has changed and this is the card (as JSON): only the log is left. */
  settled(id: string, card: string): void;
  /** Nothing left to do. */
  close(id: string): void;
}

interface Kept {
  ticket: RollTicket;
  page: Window;
  mark: string;
  rollIds: string[];
  choices: string[][];
  choosing: boolean;
  card?: RollCard;
}

// ---------------------------------------------------------------------------
// Dice+'s results, for rolls another page asked for
// ---------------------------------------------------------------------------

type Heard = { faces: Faces } | { error: string };

/** Hears every result Dice+ sends this extension in this tab, and keeps it for a while. */
export class DiceEar {
  private heard = new Map<string, { at: number; what: Heard }>();
  private waiting = new Map<string, ((what: Heard) => void)[]>();

  constructor(private keepMs = 120_000) {}

  start(): () => void {
    const stopResults = OBR.broadcast.onMessage(DICE_RESULT_CHANNEL, ({ data }) => {
      const r = readDiceResult(data);
      if (r) this.tell(r.rollId, { faces: r.faces });
    });
    const stopErrors = OBR.broadcast.onMessage(DICE_ERROR_CHANNEL, ({ data }) => {
      const r = readDiceError(data);
      if (r) this.tell(r.rollId, { error: r.error });
    });
    return () => {
      stopResults();
      stopErrors();
    };
  }

  tell(rollId: string, what: Heard) {
    const now = Date.now();
    for (const [id, h] of this.heard) if (now - h.at > this.keepMs) this.heard.delete(id);
    this.heard.set(rollId, { at: now, what });
    const waiting = this.waiting.get(rollId) ?? [];
    this.waiting.delete(rollId);
    for (const w of waiting) w(what);
  }

  /** The dice of a roll asked for elsewhere: already in, or once they stop. */
  async hear(rollId: string, ms: number): Promise<Faces> {
    const what =
      this.heard.get(rollId)?.what ??
      (await new Promise<Heard>((resolve) => {
        const timer = setTimeout(() => resolve({ error: "Dice+ didn't answer in time" }), ms);
        const list = this.waiting.get(rollId) ?? [];
        list.push((h) => {
          clearTimeout(timer);
          resolve(h);
        });
        this.waiting.set(rollId, list);
      }));
    if ("error" in what) throw new Error(what.error);
    return what.faces;
  }
}

/** Goes on from where a closed page's roll was: the dice it asked for, in order, then new ones. */
export class ResumedRoller implements DiceRoller {
  readonly isLocal: boolean;
  private asked: string[];
  constructor(
    asked: readonly string[],
    private ear: Pick<DiceEar, "hear">,
    private next: DiceRoller,
    private waitMs = 25_000,
  ) {
    this.asked = [...asked];
    this.isLocal = !asked.length && next.isLocal;
  }

  async rollBatch(requests: DiceRequest[], meta: RollMeta) {
    const rollId = this.asked.shift();
    if (rollId === undefined) return this.next.rollBatch(requests, meta);
    return dealFaces(requests, await this.ear.hear(rollId, this.waitMs));
  }
}

// ---------------------------------------------------------------------------
// The keeper
// ---------------------------------------------------------------------------

export interface OrphanedRoll {
  ticket: RollTicket;
  /** Ids of the dice already asked for, in order. */
  rollIds: string[];
  /** The answers already given come again, in order; there's nobody to ask for more. */
  choose: () => Promise<string[]>;
}

export interface KeeperJobs {
  /** The page went away while the dice were rolling: finish the roll. */
  finish(roll: OrphanedRoll): Promise<void>;
  /** The page went away between changing the sheet and the log: post the card. */
  publish(card: RollCard): Promise<void>;
  /** The page went away while the player was choosing something: the roll is off. */
  abandon(ticket: RollTicket): void;
}

/** The background page's side. */
export function makeRollKeeper(jobs: KeeperJobs, everyMs = 200, markOf = pageMark): RollKeeper {
  const kept = new Map<string, Kept>();
  let timer: ReturnType<typeof setInterval> | undefined;

  const take = (k: Kept) => {
    if (k.card) return jobs.publish(k.card);
    if (k.choosing) return jobs.abandon(k.ticket);
    const choices = [...k.choices];
    return jobs.finish({ ticket: k.ticket, rollIds: [...k.rollIds], choose: async () => choices.shift() ?? [] });
  };
  const look = () => {
    for (const [id, k] of [...kept]) {
      if (markOf(k.page) === k.mark) continue;
      kept.delete(id);
      void Promise.resolve(take(k)).catch((err) => console.warn("Couldn't finish a roll", err));
    }
    if (!kept.size && timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  };

  return {
    open(text, page) {
      const ticket = JSON.parse(text) as RollTicket;
      const mark = markOf(page);
      // Without a way to tell when the page goes, it's on its own (a roll must never be made twice)
      if (mark === undefined) return;
      kept.set(ticket.id, { ticket, page, mark, rollIds: [], choices: [], choosing: false });
      timer ??= setInterval(look, everyMs);
    },
    asked(id, rollId) {
      kept.get(id)?.rollIds.push(String(rollId));
    },
    choosing(id) {
      const k = kept.get(id);
      if (k) k.choosing = true;
    },
    chose(id, answer) {
      const k = kept.get(id);
      if (!k) return;
      k.choosing = false;
      k.choices.push(JSON.parse(answer) as string[]);
    },
    settled(id, card) {
      const k = kept.get(id);
      if (k) k.card = JSON.parse(card) as RollCard;
    },
    close(id) {
      kept.delete(id);
    },
  };
}
