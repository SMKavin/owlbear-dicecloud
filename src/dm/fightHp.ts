/**
 * Hit points that come and go with effects: temporary ones (Heroism), a
 * higher maximum (Aid), a lower one (Harm). Only for monsters and others
 * whose hit points are nowhere but on their tokens, and for characters whose
 * player isn't here: a sheet does its own (sheet/store.ts).
 */
import { type Situation, maxHpWith } from "../engine/situation";
import type { Fx, TurnMod } from "../rules";
import { rollGift } from "../sheet/ownEffects";

export interface Pool {
  hp: number;
  maxHp?: number;
  tempHp: number;
}

const within = (pool: Pool): Pool => (pool.maxHp === undefined ? pool : { ...pool, hp: Math.min(pool.hp, pool.maxHp) });

/** What an effect gives as it starts (`temp`: its temporary hit points, rolled). `gave`: the temporary ones that were more than it had. */
export function give(pool: Pool, fx: Fx, temp = 0): { pool: Pool; gave: number } {
  const next = { ...pool };
  if (fx.heals) next.hp += fx.heals;
  const gave = temp > pool.tempHp ? temp : 0;
  if (gave) next.tempHp = gave;
  return { pool: next, gave };
}

/** An effect ended: the temporary hit points it gave go, if no more than that are left. */
export function takeBack(pool: Pool, temp: number): Pool {
  return pool.tempHp > 0 && pool.tempHp <= temp ? { ...pool, tempHp: 0 } : pool;
}

/**
 * The maximum with everything on them now. `raised` is what effects did to
 * it before; `own` is given when it's known without them (a sheet's).
 * Whatever is above a maximum that fell is lost.
 */
export function recount(pool: Pool, on: Situation, raised = 0, own?: number): { pool: Pool; raised: number } {
  if (pool.maxHp === undefined) return { pool, raised: 0 };
  const base = own ?? Math.max(1, pool.maxHp - raised);
  const maxHp = Math.max(1, maxHpWith(on, base).value);
  return { pool: maxHp === pool.maxHp ? within(pool) : within({ ...pool, maxHp }), raised: maxHp - base };
}

/** What someone gets by itself on their turn: Heroism's temporary hit points, regeneration (at 0 hit points too: a troll gets up again). */
export function onTurn(pool: Pool, turn: TurnMod, canHeal = true): { pool: Pool; gave: number; text?: string } {
  let next = { ...pool };
  const said: string[] = [];
  let gave = 0;
  if (turn.heal !== undefined && canHeal) {
    const { total } = rollGift(turn.heal);
    const hp = Math.min(pool.maxHp ?? Infinity, pool.hp + total);
    if (hp > pool.hp) said.push(`regains ${hp - pool.hp} hit point${hp - pool.hp === 1 ? "" : "s"}`);
    next.hp = hp;
  }
  if (turn.temp !== undefined) {
    const { total } = rollGift(turn.temp);
    if (total > pool.tempHp) {
      next = { ...next, tempHp: total };
      gave = total;
      said.push(`has ${total} temporary hit points`);
    }
  }
  return { pool: next, gave, text: said.join(" and ") || undefined };
}
