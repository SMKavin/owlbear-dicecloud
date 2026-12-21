/**
 * The DM's log of a fight ("Goblin 2 took 7 damage", "Bless ended"). Kept in
 * the browser that made each change, not on the scene, so the scene stays
 * small. Only the GM sees it.
 */
import { dmGet, dmSet, notifyDm } from "./store";

export interface FightLogEntry {
  t: number;
  round: number;
  text: string;
}

const LIMIT = 300;
const key = (fightId: string) => `fightlog:${fightId}`;

export async function appendFightLog(fightId: string, round: number, lines: string[]): Promise<void> {
  if (!lines.length) return;
  const now = Date.now();
  const list = (await dmGet<FightLogEntry[]>(key(fightId))) ?? [];
  for (const text of lines) list.push({ t: now, round, text });
  await dmSet(key(fightId), list.slice(-LIMIT));
  notifyDm("combat", "log");
}

export async function readFightLog(fightId: string): Promise<FightLogEntry[]> {
  return (await dmGet<FightLogEntry[]>(key(fightId))) ?? [];
}
