/**
 * What the turn order keeps on tokens besides conditions:
 *  - that a token is in the fight, so its menu offers to take it out;
 *  - its AC on the map with what's on it (Haste's +2), and what the AC is
 *    without that (see obr/bubbles.ts);
 *  - maximum hit points with what's on it (Aid's 5 more), for monsters and
 *    everyone else without a sheet to do it.
 */
import OBR, { Item } from "@owlbear-rodeo/sdk";
import { acWith, thingsOn } from "../engine/situation";
import { BUBBLES_KEY, IN_FIGHT_KEY, readLink, readVitals } from "../obr/ids";
import { readBubbleStats, readHpNote, readShownAc, showAc, writeBubbleStats, writeHpNote } from "../obr/bubbles";
import type { CombatState } from "./combat";
import { acPartsOf, combatantForToken, onToken } from "./combat";
import { type Pool, recount } from "./fightHp";
import { readInstance } from "./instances";
import { changeInstanceOn } from "./instanceStore";

interface Mark {
  /** Say it's in the fight, or that it isn't. */
  inFight?: boolean;
  /** Show this AC (null: its own). */
  ac?: number | null;
}

/** The tokens whose marks are out of date, and what they should be. */
export function outdatedMarks(items: readonly Item[], state: CombatState | undefined, conditionsOf: (tokenId: string) => string[]): Map<string, Mark> {
  const out = new Map<string, Mark>();
  for (const item of items) {
    const mark: Mark = {};
    const inFight = !!combatantForToken(state, item.id);
    if ((item.metadata[IN_FIGHT_KEY] !== undefined) !== inFight) mark.inFight = inFight;
    const monster = !!readInstance(item);
    const own = readBubbleStats(item.metadata).ac;
    const shown = readShownAc(item.metadata);
    if (own !== undefined && (monster || readLink(item.metadata))) {
      // As those who can see its AC know it: players see a character's, only the DM a monster's
      const wanted = acWith(onToken(state, item, conditionsOf(item.id), monster), own, acPartsOf(readVitals(item.metadata))).value;
      const onMap = Number((item.metadata[BUBBLES_KEY] as Record<string, unknown> | undefined)?.["armor class"]);
      if (wanted !== onMap) mark.ac = wanted === own ? null : wanted;
    } else if (shown) mark.ac = null;
    if (mark.inFight !== undefined || mark.ac !== undefined) out.set(item.id, mark);
  }
  return out;
}

/** Hit points on a token, whoever's it is; undefined: it has none. */
export function poolOf(item: Item): Pool | undefined {
  const inst = readInstance(item);
  if (inst) return { hp: inst.hp, maxHp: inst.maxHp, tempHp: inst.tempHp };
  const v = readVitals(item.metadata);
  const b = readBubbleStats(item.metadata);
  const hp = b.hp ?? v?.hp;
  return hp === undefined ? undefined : { hp, maxHp: b.maxHp ?? v?.maxHp, tempHp: b.tempHp ?? v?.tempHp ?? 0 };
}

export interface HpMark {
  pool: Pool;
  raised: number;
  /** So many hit points went without it being hurt. */
  lost: number;
}

const total = (p: Pool) => p.hp + p.tempHp;
const samePool = (a: Pool, b: Pool) => a.hp === b.hp && a.maxHp === b.maxHp && a.tempHp === b.tempHp;

/**
 * Tokens whose hit points should be something else with what's on them now.
 * `given`: what became of some of them in this change, which isn't on their
 * tokens yet; `quietly`: how many of those they lost with an effect that
 * ended, not by being hurt. Characters whose player is here (`sheetHere`)
 * aren't touched.
 */
export function outdatedHp(
  items: readonly Item[],
  state: CombatState | undefined,
  conditionsOf: (tokenId: string) => string[],
  sheetHere: (ownerId: string) => boolean,
  given: ReadonlyMap<string, Pool> = new Map(),
  quietly: ReadonlyMap<string, number> = new Map(),
): Map<string, HpMark> {
  const out = new Map<string, HpMark>();
  for (const item of items) {
    const link = readLink(item.metadata);
    if (link && sheetHere(link.ownerId)) continue;
    const now = poolOf(item);
    if (!now) continue;
    const pool = given.get(item.id) ?? now;
    const was = readHpNote(item.metadata).raised ?? 0;
    const on = onToken(state, item, conditionsOf(item.id), true);
    const changes = thingsOn(on).some((t) => t.fx.maxHp || t.fx.maxHpTimes !== undefined);
    if (!was && !changes && pool === now) continue;
    // A sheet knows its own maximum
    const own = link ? readVitals(item.metadata)?.ownMax : undefined;
    const r = recount(pool, on, was, own);
    const raised = own !== undefined ? 0 : r.raised;
    if (samePool(r.pool, now) && raised === was) continue;
    out.set(item.id, { pool: r.pool, raised, lost: Math.max(0, total(pool) - total(r.pool)) + (quietly.get(item.id) ?? 0) });
  }
  return out;
}

/** Put a token's hit points and maximum in order. On an Owlbear draft. */
export function writeHpMark(d: Item, mark: HpMark) {
  const { pool } = mark;
  const monster = changeInstanceOn(d, (inst) => {
    inst.hp = Math.max(0, pool.hp);
    if (pool.maxHp !== undefined) inst.maxHp = pool.maxHp;
    inst.tempHp = Math.max(0, pool.tempHp);
  });
  if (!monster) writeBubbleStats(d.metadata, { hp: Math.max(0, pool.hp), maxHp: pool.maxHp, tempHp: pool.tempHp || readBubbleStats(d.metadata).tempHp !== undefined ? Math.max(0, pool.tempHp) : undefined });
  const note = readHpNote(d.metadata);
  writeHpNote(d.metadata, { raised: mark.raised, ...(mark.lost ? { quiet: Date.now(), by: mark.lost } : { quiet: note.quiet, by: note.by }) });
}

/** Bring tokens' marks up to date. Only the GM's browser does this. */
export async function updateMarks(
  items: readonly Item[],
  state: CombatState | undefined,
  conditionsOf: (tokenId: string) => string[],
  hp: ReadonlyMap<string, HpMark> = new Map(),
): Promise<void> {
  const marks = outdatedMarks(items, state, conditionsOf);
  if (!marks.size && !hp.size) return;
  await OBR.scene.items.updateItems([...new Set([...marks.keys(), ...hp.keys()])], (drafts) => {
    for (const d of drafts) {
      const m = marks.get(d.id);
      if (m?.inFight === true) d.metadata[IN_FIGHT_KEY] = true;
      if (m?.inFight === false) delete d.metadata[IN_FIGHT_KEY];
      if (m?.ac !== undefined) showAc(d.metadata, m.ac ?? undefined);
      const h = hp.get(d.id);
      if (h) writeHpMark(d, h);
    }
  });
}
