/** An attack, a blast or a cure on its way to whoever it's for: the DM's browser does the rest (whether it hits, the saves, the damage). */
import { resolveCast } from "../../dm/askHost";
import { findCall } from "../../dm/callStore";
import type { CharacterStore } from "../../sheet/store";
import { aimerOf } from "./aim";
import type { Creature } from "./creatures";
import { placeEffect } from "./place";
import { type Strike, castOfStrike, rememberTargets } from "./strike";

/** `targets`: one for each ray, or everybody it's on. Returns it as it was sent, with what came of it. */
export async function sendStrike(strike: Strike, by: Creature | undefined, targets: readonly Creature[], from: { role: "GM" | "PLAYER"; store?: CharacterStore }): Promise<Strike> {
  const whose = targets.map((t) => t.whose);
  const cast = castOfStrike(strike, by?.whose ?? strike.by, whose);
  rememberTargets(aimerOf(by), whose);
  if (from.role === "GM") {
    const a = await resolveCast(cast);
    const done = a.about ? (await findCall(a.about))?.done : undefined;
    return { ...strike, sent: { text: done ? done.lines.join(" ") : "", about: a.about, targets: whose } };
  }
  const r = await placeEffect(cast, from);
  if (r.failed) throw new Error(r.text);
  return { ...strike, sent: { text: r.text, about: r.about, roll: r.call, targets: whose } };
}
