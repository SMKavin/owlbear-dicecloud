import type { DiceSource } from "./expr";

export interface DiceRequest {
  number: number;
  diceSize: number;
}

/** Uniform random integer in [1, size] using the browser's crypto RNG. */
export function randomDie(size: number): number {
  if (size <= 1) return 1;
  const cryptoObj: Crypto | undefined = (globalThis as any).crypto;
  if (cryptoObj?.getRandomValues) {
    // Rejection sampling to avoid modulo bias
    const max = Math.floor(0xffffffff / size) * size;
    const buf = new Uint32Array(1);
    for (;;) {
      cryptoObj.getRandomValues(buf);
      if (buf[0] < max) return (buf[0] % size) + 1;
    }
  }
  return Math.floor(Math.random() * size) + 1;
}

export class RandomDice implements DiceSource {
  roll(number: number, diceSize: number): number[] {
    const values: number[] = [];
    for (let i = 0; i < number; i++) values.push(randomDie(diceSize));
    return values;
  }
}

/** Dice from random bytes, four for each: the same bytes give the same dice. */
export class ByteDice implements DiceSource {
  private at = 0;
  private spare = new RandomDice();
  constructor(private bytes: Uint8Array) {}
  roll(number: number, diceSize: number): number[] {
    const values: number[] = [];
    for (let i = 0; i < number; i++) {
      if (this.at + 4 > this.bytes.length) values.push(...this.spare.roll(1, diceSize));
      else {
        const [a, b, c, d] = this.bytes.subarray(this.at, (this.at += 4));
        values.push(Math.floor(((a * 2 ** 24 + b * 2 ** 16 + c * 2 ** 8 + d) / 2 ** 32) * diceSize) + 1);
      }
    }
    return values;
  }
}

/** Records every request made, delegating to another source. */
export class RecordingDice implements DiceSource {
  requests: (DiceRequest & { values: number[] })[] = [];
  constructor(private inner: DiceSource = new RandomDice()) {}
  roll(number: number, diceSize: number): number[] {
    const values = this.inner.roll(number, diceSize);
    this.requests.push({ number, diceSize, values });
    return values;
  }
}

/**
 * Hands out pre-rolled values (for example from 3D dice), falling back to
 * random values if the pool runs dry for a die size.
 */
export class PoolDice implements DiceSource {
  private pool = new Map<number, number[]>();
  usedFallback = false;
  constructor(values: { diceSize: number; values: number[] }[], private fallback: DiceSource = new RandomDice()) {
    for (const group of values) {
      const list = this.pool.get(group.diceSize) ?? [];
      list.push(...group.values);
      this.pool.set(group.diceSize, list);
    }
  }
  roll(number: number, diceSize: number): number[] {
    const list = this.pool.get(diceSize) ?? [];
    const out: number[] = [];
    while (out.length < number && list.length) {
      const v = list.shift()!;
      out.push(Math.min(Math.max(1, v), diceSize));
    }
    if (out.length < number) {
      this.usedFallback = true;
      out.push(...this.fallback.roll(number - out.length, diceSize));
    }
    return out;
  }
}

/** Deterministic dice for tests: cycles through the given values. */
export class FixedDice implements DiceSource {
  private i = 0;
  constructor(private values: number[]) {}
  roll(number: number, diceSize: number): number[] {
    const out: number[] = [];
    for (let n = 0; n < number; n++) {
      const v = this.values[this.i++ % this.values.length];
      out.push(Math.min(Math.max(1, v), diceSize));
    }
    return out;
  }
}

/** Description of what is being rolled, passed to 3D dice integrations. */
export interface RollMeta {
  label: string;
  characterName?: string;
}

/**
 * An asynchronous roller. The local roller is instant; a 3D-dice roller asks
 * another extension to physically roll the dice and returns the faces.
 */
export interface DiceRoller {
  readonly isLocal: boolean;
  rollBatch(requests: DiceRequest[], meta: RollMeta): Promise<{ diceSize: number; values: number[] }[]>;
}

export const localRoller: DiceRoller = {
  isLocal: true,
  async rollBatch(requests) {
    const dice = new RandomDice();
    return requests.map((r) => ({ diceSize: r.diceSize, values: dice.roll(r.number, r.diceSize) }));
  },
};

/** Dice notation like "2d20+1d6" for a batch of requests (sizes grouped in order). */
export function requestsToNotation(requests: DiceRequest[]): string {
  const merged: DiceRequest[] = [];
  for (const r of requests) {
    if (r.number <= 0) continue;
    const last = merged.find((m) => m.diceSize === r.diceSize);
    if (last) last.number += r.number;
    else merged.push({ ...r });
  }
  return merged.map((r) => `${r.number}d${r.diceSize}`).join("+");
}
