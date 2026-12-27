/**
 * For the GM: what monsters can't have, by their stat blocks. It's said
 * before something goes on them, and stays the GM's to decide. (Players
 * don't learn it: they get no stat blocks.)
 */
import { useEffect, useState } from "react";
import { getMonster } from "../../dm/library";
import type { Creature } from "./creatures";
import { listNames } from "./words";

/** "Skeleton can't be poisoned, says the stat block.", for these conditions; "" when they can have them all. */
export function useImmunities(targets: readonly Creature[]): (conds: readonly string[]) => string {
  const ids = [...new Set(targets.flatMap((t) => t.monsterId ?? []))].sort().join("\n");
  const [known, setKnown] = useState<ReadonlyMap<string, readonly string[]>>(new Map());
  useEffect(() => {
    if (!ids) return;
    let alive = true;
    void Promise.all(ids.split("\n").map(async (id) => [id, (await getMonster(id).catch(() => undefined))?.conditionImmunities ?? []] as const)).then((list) => alive && setKnown(new Map(list)));
    return () => {
      alive = false;
    };
  }, [ids]);
  return (conds) => {
    const immune = targets.flatMap((t) => {
      const cant = conds.filter((c) => t.monsterId && known.get(t.monsterId)?.includes(c));
      return cant.length ? [`${t.name} can't be ${listNames(cant)}`] : [];
    });
    return immune.length ? `${immune.join(". ")}, says the stat block.` : "";
  };
}
