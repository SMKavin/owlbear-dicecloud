/** Somebody's reaction: used until their next turn. It's kept in the turn order, which is the GM's to change. */
import { setReaction } from "../../dm/fightStore";
import { ask, THE_GM, type Whose } from "../../obr/ask";

export async function noteReaction(who: Whose, used: boolean, role: "GM" | "PLAYER"): Promise<void> {
  if (role === "GM") return void (await setReaction(who, used));
  const a = await ask(THE_GM, { op: "reaction", who, used });
  if (!a.ok) throw new Error(a.text ?? "The GM's browser didn't take it.");
}

/** The player's turn is over: the GM's browser goes on to the next. */
export async function endMyTurn(who: Whose): Promise<void> {
  const a = await ask(THE_GM, { op: "endturn", who });
  if (!a.ok) throw new Error(a.text ?? "The GM's browser didn't go on.");
}

/** Whether a spell or an action of a sheet takes its reaction. */
export const takesReaction = (prop: { type?: string; actionType?: unknown; castingTime?: unknown } | undefined): boolean => (prop?.type === "spell" ? /\breaction\b/i.test(String(prop.castingTime ?? "")) || prop.actionType === "reaction" : prop?.actionType === "reaction");
