/**
 * What the target of an attack does to the roll: it's restrained, it dodges,
 * it's prone. Some of that depends on the attack ("from within 5 feet"), and
 * some only the table knows.
 */
import type { AttackKind } from "../rules";
import { type Situation, attacksAgainst } from "./situation";

/** One thing on a target, and what it does to attacks against it. */
export interface TargetHint {
  adv: 1 | -1;
  /** "Restrained". */
  title: string;
  when?: string;
}

/** Whether something that depends on the attack holds for this one; undefined: only the table knows. */
export function holdsFor(when: string | undefined, kinds: readonly AttackKind[] | undefined): boolean | undefined {
  if (!when) return true;
  const ranged = !!kinds?.includes("ranged");
  if (/^from within 5 feet/.test(when)) return ranged ? undefined : true;
  if (/^from farther away/.test(when)) return ranged;
  if (/^with spells/.test(when)) return !!kinds?.includes("spell");
  if (/^with ranged weapons/.test(when)) return ranged && !!kinds?.includes("weapon");
  // (Attackers and targets see each other, unless somebody says otherwise)
  if (/^if the attacker can see it$|^if it can see the attacker$|^unless the attacker doesn't rely on sight$|^by creatures that rely on sight$/.test(when)) return true;
  return undefined;
}

/** What's on a target, for whoever attacks it. */
export const hintsOf = (on: Situation | undefined): TargetHint[] => attacksAgainst(on).map(({ adv, title, when }) => ({ adv, title, when }));

/** The hints that count for an attack of these kinds, named with their target; and those the table has to decide on. */
export function hintsFor(hints: readonly TargetHint[] | undefined, kinds: readonly AttackKind[] | undefined, target?: string): { counts: { adv: 1 | -1; title: string }[]; maybe: string[] } {
  const counts: { adv: 1 | -1; title: string }[] = [];
  const maybe: string[] = [];
  for (const h of hints ?? []) {
    const holds = holdsFor(h.when, kinds);
    const title = target ? `${target} (${h.title})` : h.title;
    if (holds) counts.push({ adv: h.adv, title });
    else if (holds === undefined) maybe.push(`${h.adv > 0 ? "advantage" : "disadvantage"} ${h.when} (${h.title})`);
  }
  return { counts, maybe };
}
