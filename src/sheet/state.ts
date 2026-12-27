/**
 * Session state tracked in Owlbear on top of the DiceCloud data: HP and
 * resource damage, uses, item quantities and death saves.
 *
 * Values are stored as absolute overrides together with the DiceCloud value
 * they were based on. When fresh data arrives from DiceCloud and the server
 * value changed since (someone edited the sheet in DiceCloud), the server wins.
 */
import type { CharacterData, DCProp } from "../dicecloud/types";
import type { PropView } from "../engine/scope";
import type { Copy } from "./copies";
import type { OwnEffect } from "./ownEffects";

export interface Override {
  value: number;
  /** The DiceCloud value when the override was made. */
  base: number;
}

export interface ConcentrationCheck {
  /** Constitution save DC: half the damage taken, at least 10. */
  dc: number;
  damage: number;
  at: number;
}

/** What ended at once, for putting it back as it was. */
export interface Over {
  effects: OwnEffect[];
  /** What came instead, by id: Haste's lethargy, or lying prone at 0 hit points. */
  came: string[];
  concentration?: LocalState["concentration"];
}

/** Hit points lost on the character's token, and what ended with them. */
export interface Blow extends Over {
  /** What it had left, as its token showed it. */
  hp?: number;
  temp?: number;
  /** The fight that was in. */
  fight?: string;
}

export interface DeathSaveCount {
  successes: number;
  failures: number;
  maxSuccesses: number;
  maxFailures: number;
}

export interface LocalState {
  attrDamage: Record<string, Override>;
  /**
   * New totals for attributes, for temporary hit points on sheets whose temp
   * HP attribute has no room for them (DiceCloud keeps the amount as the
   * attribute's base value).
   */
  attrTotal?: Record<string, Override>;
  usesUsed: Record<string, Override>;
  itemQty: Record<string, Override>;
  deathSaves: { successes: number; failures: number };
  /** The spell being concentrated on (DiceCloud doesn't track this). */
  concentration?: { name: string; propId?: string; since: number };
  /** Concentration saves still to roll, one per time damage was taken. */
  concentrationChecks?: ConcentrationCheck[];
  /** When concentration last started or ended. */
  concAt?: number;
  /** Effects the sheet keeps itself (see ownEffects.ts). */
  effects?: OwnEffect[];
  /** Hit points above the sheet's own maximum, from Aid and the like. */
  extraHp?: number;
  /** The turn order's effects whose hit points this sheet has taken already, with the temporary ones they gave (0: none). */
  taken?: { fight: string; effects: Record<string, number> };
  /** The last turns that were counted, so two tabs don't count one twice. */
  turnsTaken?: string[];
  /** DiceCloud's copies of what was used here: they end with its effects (see copies.ts). */
  copies?: Copy[];
  /** The buffs that were on it before that was so, to ask about those that are left over. */
  old?: string[];
  /** When hit points last went down without the character being hurt. */
  quiet?: number;
  /** Notes from the GM's browser that are done with (see obr/inbox.ts). */
  notes?: string[];
  /**
   * Changes to its hit points made on its tokens that are taken over (see
   * obr/vitals.ts): the first, second… since the sheet's note of that time,
   * and what the token showed then.
   */
  tokenEdits?: { token: string; at: number; n: number; hp?: number; temp?: number }[];
  /** The last blows something ended with, for when the GM takes one back. */
  blows?: Blow[];
  updatedAt: number;
}

/** DC of the Constitution save to keep concentrating after taking damage. */
export function concentrationDC(damage: number): number {
  return Math.max(10, Math.floor(damage / 2));
}

export function emptyState(): LocalState {
  return { attrDamage: {}, attrTotal: {}, usesUsed: {}, itemQty: {}, deathSaves: { successes: 0, failures: 0 }, updatedAt: 0 };
}

export function serverDamage(prop: DCProp): number {
  return Number(prop.damage) || 0;
}
export function serverTotal(prop: DCProp): number {
  return Number(prop.total) || 0;
}
export function serverUsesUsed(prop: DCProp): number {
  return Number(prop.usesUsed) || 0;
}
export function serverQuantity(prop: DCProp): number {
  return Number(prop.quantity) || 0;
}

/** Drop overrides that DiceCloud has moved past, and ones for deleted properties. */
export function reconcileState(state: LocalState, char: CharacterData): LocalState {
  const next: LocalState = {
    ...state,
    attrDamage: {},
    attrTotal: {},
    usesUsed: {},
    itemQty: {},
  };
  for (const [id, o] of Object.entries(state.attrTotal ?? {})) {
    const prop = char.byId.get(id);
    if (!prop) continue;
    if (serverTotal(prop) !== o.base) continue;
    if (o.value === o.base) continue;
    next.attrTotal![id] = o;
  }
  for (const [id, o] of Object.entries(state.attrDamage)) {
    const prop = char.byId.get(id);
    if (!prop) continue;
    if (serverDamage(prop) !== o.base) continue;
    if (o.value === o.base) continue;
    next.attrDamage[id] = o;
  }
  for (const [id, o] of Object.entries(state.usesUsed)) {
    const prop = char.byId.get(id);
    if (!prop) continue;
    if (serverUsesUsed(prop) !== o.base) continue;
    if (o.value === o.base) continue;
    next.usesUsed[id] = o;
  }
  for (const [id, o] of Object.entries(state.itemQty)) {
    const prop = char.byId.get(id);
    if (!prop) continue;
    if (serverQuantity(prop) !== o.base) continue;
    if (o.value === o.base) continue;
    next.itemQty[id] = o;
  }
  return next;
}

export function hasOverrides(state: LocalState): boolean {
  return (
    Object.keys(state.attrDamage).length > 0 ||
    Object.keys(state.attrTotal ?? {}).length > 0 ||
    Object.keys(state.usesUsed).length > 0 ||
    Object.keys(state.itemQty).length > 0
  );
}

/** A view that applies the local overrides to properties. */
export function makeView(state: LocalState): PropView {
  const cache = new WeakMap<DCProp, DCProp>();
  return (prop: DCProp) => {
    const cached = cache.get(prop);
    if (cached) return cached;
    let out = prop;
    if (prop.type === "attribute" && (state.attrDamage[prop._id] || state.attrTotal?.[prop._id])) {
      const damageOverride = state.attrDamage[prop._id];
      const totalOverride = state.attrTotal?.[prop._id];
      const damage = damageOverride ? damageOverride.value : Number(prop.damage) || 0;
      const total = totalOverride ? totalOverride.value : Number(prop.total);
      out = {
        ...prop,
        total: Number.isFinite(total) ? total : prop.total,
        damage,
        value: Number.isFinite(total) ? total - damage : prop.value,
      };
    } else if ((prop.type === "action" || prop.type === "spell") && state.usesUsed[prop._id]) {
      const usesUsed = state.usesUsed[prop._id].value;
      const uses = Number(prop.uses?.value);
      out = {
        ...prop,
        usesUsed,
        usesLeft: Number.isFinite(uses) ? uses - usesUsed : prop.usesLeft,
      };
    } else if (prop.type === "item" && state.itemQty[prop._id]) {
      out = { ...prop, quantity: state.itemQty[prop._id].value };
    } else if ((prop.type === "action" || prop.type === "spell") && prop.uses) {
      // DiceCloud's uses left is uses minus uses used, but it sends the new
      // uses used first and works out uses left a moment later: in between,
      // a use given back would still read as none left
      const uses = Number(prop.uses?.value);
      const usesLeft = uses - (Number(prop.usesUsed) || 0);
      if (Number.isFinite(usesLeft) && usesLeft !== Number(prop.usesLeft)) out = { ...prop, usesLeft };
    }
    cache.set(prop, out);
    return out;
  };
}

/**
 * DiceCloud's damageProp rules: work out the new damage of an attribute after
 * an increment (positive = damage/spend, negative = restore) or a set.
 */
export function computeAttributeDamage(
  prop: DCProp,
  operation: "increment" | "set",
  value: number,
): { damage: number; value: number; applied: number } | undefined {
  const total = Number(prop.total) || 0;
  if (operation === "set") {
    let damage = total - value;
    if (damage > total && !prop.ignoreLowerLimit) damage = total;
    if (damage < 0 && !prop.ignoreUpperLimit) damage = 0;
    const currentDamage = Number(prop.damage) || 0;
    return { damage, value: total - damage, applied: damage - currentDamage };
  }
  const currentValue = Number(prop.value) || 0;
  const currentDamage = Number(prop.damage) || 0;
  let increment = value;
  if (increment > currentValue && !prop.ignoreLowerLimit) increment = currentValue;
  if (-increment > currentDamage && !prop.ignoreUpperLimit) increment = -currentDamage;
  if (increment === 0) return { damage: currentDamage, value: currentValue, applied: 0 };
  const damage = currentDamage + increment;
  return { damage, value: total - damage, applied: increment };
}

/** Names libraries give hit points and temporary hit points. */
const HIT_POINT_VARIABLES = new Set(["hitPoints", "tempHP", "tempHitPoints", "temporaryHitPoints"]);

/**
 * The health bars damage or healing goes to, in order. DiceCloud sorts by the
 * bars' damage (or healing) order, and by sheet order when a bar has none.
 * Only hit point bars count: libraries also use health bars for pools like
 * Lay on Hands, which taking damage or being healed must not touch.
 */
export function healthBars(char: CharacterData, view: PropView, forDamage: boolean, isHealing: boolean): DCProp[] {
  const usable = char.props
    .filter((p) => p.type === "attribute" && p.attributeType === "healthBar" && !p.inactive && !p.overridden)
    .map(view)
    .filter((bar) => {
      if (isHealing && bar.healthBarNoHealing) return false;
      if (!isHealing && forDamage && bar.healthBarNoDamage) return false;
      return true;
    });
  const order = (bar: DCProp) => {
    const v = isHealing ? bar.healthBarHealingOrder : bar.healthBarDamageOrder;
    return v === undefined || v === null || v === "" ? undefined : Number(v);
  };
  const isHitPoints = (bar: DCProp) =>
    HIT_POINT_VARIABLES.has(bar.variableName ?? "") ||
    /^(hit ?points|hp|temp(orary)? ?(hit ?points|hp))$/i.test((bar.name ?? "").trim()) ||
    Number.isFinite(order(bar)) ||
    // A bar that's in the damage order counts for healing too, and the other way round
    Number.isFinite(Number(isHealing ? bar.healthBarDamageOrder ?? NaN : bar.healthBarHealingOrder ?? NaN));
  const hitPointBars = usable.filter(isHitPoints);
  const bars = hitPointBars.length ? hitPointBars : usable;
  bars.sort((a, b) => {
    const diff = (order(a) ?? NaN) - (order(b) ?? NaN);
    return Number.isFinite(diff) && diff !== 0 ? diff : a.left - b.left;
  });
  return bars;
}

/**
 * Split damage (positive) or healing (negative) across health bars the way
 * DiceCloud deals damage: temp HP first for damage, skipping bars that don't
 * take healing.
 */
export function distributeHealth(
  char: CharacterData,
  view: PropView,
  amount: number,
): { propId: string; increment: number; title: string }[] {
  const isHealing = amount < 0;
  const bars = healthBars(char, view, !isHealing, isHealing);
  const out: { propId: string; increment: number; title: string }[] = [];
  let left = amount;
  for (const bar of bars) {
    if (left === 0) break;
    const result = computeAttributeDamage(bar, "increment", left);
    if (!result) continue;
    if (result.applied !== 0) out.push({ propId: bar._id, increment: result.applied, title: bar.name || "Hit Points" });
    left -= result.applied;
    if (isHealing ? bar.healthBarNoHealingOverflow : bar.healthBarNoDamageOverflow) left = 0;
  }
  return out;
}
