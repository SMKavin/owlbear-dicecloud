/**
 * Keeping a character's hit points the same on its sheet and on its tokens,
 * whoever changes them.
 *
 * The sheet writes its numbers on a token in one go in two places: in its own
 * note, with the time, and where Stat Bubbles shows them. Somebody who
 * changes them there (in Stat Bubbles, or the GM's damage) leaves the note as
 * it was: the difference between the two is what they did, and that's what
 * the sheet takes over. A token as it was a moment ago, seen late, has both
 * the same, so it never looks like somebody's change.
 */
import type { Item } from "@owlbear-rodeo/sdk";
import type { CharacterStore, Vitals } from "../sheet/store";
import { loadSettings } from "../storage";
import { alone } from "./alone";
import type { PlayerInfo } from "./env";
import { type TokenVitals, VITALS_KEY, readLink, readVitals } from "./ids";
import { readInbox } from "./inbox";
import { type VitalsUpdate, linkedTokens, readBubbles, writeVitalsToTokens } from "./tokens";

interface Numbers {
  hp?: number;
  tempHp?: number;
  maxHp?: number;
}

/** What somebody else did to the hit points on a token. */
export interface TokenEdit {
  token: string;
  /** When the sheet wrote the numbers they started from. */
  at: number;
  was: Numbers;
  now: Numbers;
}

const whole = (n: number | undefined) => (n === undefined ? undefined : Math.round(n));

/** The sheet's note on a token, if Stat Bubbles' numbers were written along with it: else there's nothing to compare with. */
function noteOn(item: Pick<Item, "metadata">): (Numbers & { at: number }) | undefined {
  const note = readVitals(item.metadata);
  if (!note || note.synced === false || typeof note.hp !== "number") return undefined;
  return { at: note.updatedAt, hp: whole(note.hp), tempHp: whole(note.tempHp), maxHp: whole(note.maxHp) };
}

/** (A sheet without temporary hit points says nothing about them, nor does a token without numbers.) */
const differ = (a: Numbers, b: Numbers) => (["hp", "tempHp"] as const).some((k) => a[k] !== undefined && b[k] !== undefined && a[k] !== b[k]);

/** What somebody changed on a token since the sheet last wrote on it. */
export function editOf(item: Pick<Item, "id" | "metadata">): TokenEdit | undefined {
  const was = noteOn(item);
  const now = readBubbles(item);
  return was && differ(was, now) ? { token: item.id, at: was.at, was, now } : undefined;
}

/** It was somebody else's until now (dm/handOver.ts): what's on it is for the sheet to look at first, see myCharacters.ts. */
const justHandedOver = (item: Pick<Item, "metadata">) => readInbox(item.metadata).some((n) => n.had);

const KEYS = ["hp", "maxHp", "ownMax", "tempHp", "quiet", "ac", "acFrom", "armored", "conc", "concAt", "ds", "init", "initAdv", "dex", "has", "fx", "def", "saves", "mods", "skills", "passive", "dc", "cast", "lvl", "cls"] as const satisfies readonly (keyof Vitals)[];

const same = (a: Partial<TokenVitals>, b: Partial<TokenVitals>) => KEYS.every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));

export interface VitalsHost {
  me(): Pick<PlayerInfo, "id"> | undefined;
  storeFor(characterId: string): Promise<CharacterStore | undefined>;
  /** A character's latest numbers. */
  latest?(characterId: string, vitals: Vitals): void;
  /** Its hit points were changed on a token: `checks` more saves to keep concentrating, and `ended` effects that were over with it. */
  changed?(store: CharacterStore, what: { checks: number; ended: number }): void;
}

export class VitalsKeeper {
  /** What each token showed when this page last looked, and the sheet's note it had then. */
  private readonly looks = new Map<string, Numbers & { at: number }>();
  /** Changes seen and not on the sheet yet, by character, in the order they were seen. */
  private readonly pending = new Map<string, TokenEdit[]>();
  /** How many of the changes since that note this page has dealt with. */
  private readonly done = new Map<string, { at: number; n: number }>();
  /** Newly linked tokens whose first numbers are on their way. */
  private readonly fresh = new Set<string>();
  /** The newest numbers each open sheet sent. */
  private readonly newest = new Map<string, Vitals>();

  constructor(private readonly host: VitalsHost) {}

  private owns(item: Item): boolean {
    const link = readLink(item.metadata);
    const me = this.host.me();
    return !!link && !!me && link.ownerId === me.id;
  }

  /** An open sheet says what its numbers are now. */
  fromSheet(characterId: string, vitals: Vitals): Promise<void> {
    this.newest.set(characterId, vitals);
    return alone(characterId, async () => {
      // (Newer ones came while this waited its turn)
      if (this.newest.get(characterId) === vitals) await this.write(characterId, vitals);
    });
  }

  /** Put a character on its tokens as its sheet has it now. */
  publish(characterId: string, store?: CharacterStore): Promise<void> {
    return alone(characterId, () => this.publishNow(characterId, store));
  }

  /** The same, for whoever has the character to itself already (see alone.ts). */
  async publishNow(characterId: string, store?: CharacterStore): Promise<void> {
    store ??= await this.host.storeFor(characterId);
    if (store?.sheet) await this.write(characterId, store.vitals());
  }

  /** Tokens changed, or the scene was just opened: with what the GM did while this player was away. */
  async itemsChanged(items: readonly Item[]): Promise<void> {
    const syncOn = loadSettings().syncBubbles;
    const edited = new Set<string>();
    const linked: string[] = [];
    for (const item of items) {
      if (!this.owns(item) || justHandedOver(item)) continue;
      const { characterId } = readLink(item.metadata)!;
      if (!item.metadata[VITALS_KEY]) {
        // Newly linked (by the GM from the Party page, say): show its HP and AC on it now
        if (!this.fresh.has(item.id)) linked.push(characterId);
        this.fresh.add(item.id);
        continue;
      }
      this.fresh.delete(item.id);
      if (syncOn && this.look(characterId, item)) edited.add(characterId);
    }
    for (const characterId of edited) await alone(characterId, () => this.take(characterId));
    for (const characterId of new Set(linked)) await this.publish(characterId);
  }

  /** Another scene. */
  forget() {
    this.looks.clear();
    this.pending.clear();
    this.done.clear();
    this.fresh.clear();
  }

  /** Look at a token: whether somebody changed it since this page last did. */
  private look(characterId: string, item: Item): boolean {
    const was = noteOn(item);
    if (!was) return false;
    const now = readBubbles(item);
    const last = this.looks.get(item.id);
    const before = last?.at === was.at ? last : was;
    if (!differ(before, now)) return false;
    this.looks.set(item.id, { ...before, hp: now.hp ?? before.hp, tempHp: now.tempHp ?? before.tempHp });
    this.pending.set(characterId, [...(this.pending.get(characterId) ?? []), { token: item.id, at: was.at, was, now }]);
    return true;
  }

  /** Put what was seen on the sheet. */
  private async take(characterId: string): Promise<void> {
    if (!this.pending.get(characterId)?.length) return;
    const store = await this.host.storeFor(characterId);
    const edits = this.pending.get(characterId) ?? [];
    this.pending.delete(characterId);
    if (!store?.sheet) {
      // Not here yet: another time
      for (const e of edits) this.looks.delete(e.token);
      return;
    }
    const checks = store.state.concentrationChecks?.length ?? 0;
    const had = store.effects.map((e) => e.id);
    let did = false;
    for (const e of edits) {
      const done = this.done.get(e.token);
      // (Another tab of this browser may have been first: the sheet remembers)
      const r = store.editFromToken(e, done?.at === e.at ? done.n : 0);
      this.done.set(e.token, { at: e.at, n: r.n });
      did ||= r.did;
    }
    const ended = had.filter((id) => !store.effects.some((e) => e.id === id)).length;
    await this.publishNow(characterId, store);
    if (did) this.host.changed?.(store, { checks: Math.max(0, (store.state.concentrationChecks?.length ?? 0) - checks), ended });
  }

  private async write(characterId: string, vitals: Vitals, tries = 3): Promise<void> {
    const { syncBubbles } = loadSettings();
    const tokens = (await linkedTokens(characterId)).filter((t) => this.owns(t) && !justHandedOver(t));
    // Somebody dealt damage a moment ago, and it isn't on the sheet yet: that first
    if (syncBubbles) for (const t of tokens) this.look(characterId, t);
    if (syncBubbles && this.pending.get(characterId)?.length) return this.take(characterId);
    this.host.latest?.(characterId, vitals);
    const full: VitalsUpdate = JSON.parse(JSON.stringify(vitals));
    const changed = tokens.filter((t) => {
      const note = readVitals(t.metadata);
      if (!note || !same(note, full)) return true;
      if (!syncBubbles) return false;
      const b = readBubbles(t);
      return note.synced === false || (["hp", "maxHp", "tempHp"] as const).some((k) => vitals[k] !== undefined && b[k] !== whole(vitals[k]));
    });
    if (!changed.length) return;
    const missed = await writeVitalsToTokens(changed, full, syncBubbles).catch((err) => {
      console.warn("Couldn't update linked tokens", err);
      return false;
    });
    // Somebody changed them meanwhile: that first, then these again
    if (missed && tries > 1) await this.write(characterId, vitals, tries - 1);
  }
}
