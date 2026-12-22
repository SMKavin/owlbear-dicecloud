/** Whose turns started and ended between two looks at the fight. */
import { type CombatState, turnOrder } from "./combat";

export interface TurnStep {
  who: string;
  when: "start" | "end";
  /** The same for the same turn, whoever looks: "f1:3:c2". */
  turn: string;
  /** Passed over (skipped): what counts on it still runs out, but nothing happens on it. */
  quiet?: boolean;
}

const keyOf = (s: CombatState, round: number, who: string) => `${s.id}:${round}:${who}`;

/**
 * `before` is undefined on the first look, or for another fight: then only
 * the turn it is now counts (once: see CharacterStore.takeTurn). Going back
 * a turn takes nothing back.
 */
export function turnsBetween(before: CombatState | undefined, now: CombatState | undefined): TurnStep[] {
  if (!now?.started || !now.turn) return [];
  const start: TurnStep = { who: now.turn, when: "start", turn: keyOf(now, now.round, now.turn) };
  if (!before?.started || before.id !== now.id || !before.turn) return [start];
  if (before.turn === now.turn && before.round === now.round) return [];
  const order = turnOrder(now).map((c) => c.id);
  const i = order.indexOf(before.turn);
  const j = order.indexOf(now.turn);
  const rounds = now.round - before.round;
  if (rounds < 0 || (rounds === 0 && j <= i)) return [];
  const out: TurnStep[] = [{ who: before.turn, when: "end", turn: keyOf(before, before.round, before.turn) }];
  // Far apart (this browser was asleep): who was passed over can't be told
  if (i >= 0 && rounds <= 1) {
    const passed = rounds === 0 ? order.slice(i + 1, j).map((who) => ({ who, round: now.round })) : [...order.slice(i + 1).map((who) => ({ who, round: before.round })), ...order.slice(0, j).map((who) => ({ who, round: now.round }))];
    for (const { who, round } of passed) for (const when of ["start", "end"] as const) out.push({ who, when, turn: keyOf(now, round, who), quiet: true });
  }
  return [...out, start];
}
