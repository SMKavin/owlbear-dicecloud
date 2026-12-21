/** How hard an encounter is: the 2014 Dungeon Master's Guide method. */
import { Monster, monsterXp } from "./monster";

/** XP thresholds per character level: easy, medium, hard, deadly. */
const THRESHOLDS: [number, number, number, number][] = [
  [25, 50, 75, 100],
  [50, 100, 150, 200],
  [75, 150, 225, 400],
  [125, 250, 375, 500],
  [250, 500, 750, 1100],
  [300, 600, 900, 1400],
  [350, 750, 1100, 1700],
  [450, 900, 1400, 2100],
  [550, 1100, 1600, 2400],
  [600, 1200, 1900, 2800],
  [800, 1600, 2400, 3600],
  [1000, 2000, 3000, 4500],
  [1100, 2200, 3400, 5100],
  [1250, 2500, 3800, 5700],
  [1400, 2800, 4300, 6400],
  [1600, 3200, 4800, 7200],
  [2000, 3900, 5900, 8800],
  [2100, 4200, 6300, 9500],
  [2400, 4900, 7300, 10900],
  [2800, 5700, 8500, 12700],
];

const MULTIPLIERS = [0.5, 1, 1.5, 2, 2.5, 3, 4, 5];

function multiplierIndex(count: number): number {
  if (count <= 1) return 1;
  if (count === 2) return 2;
  if (count <= 6) return 3;
  if (count <= 10) return 4;
  if (count <= 14) return 5;
  return 6;
}

export type Difficulty = "trivial" | "easy" | "medium" | "hard" | "deadly";

export interface DifficultyResult {
  xp: number;
  adjusted: number;
  multiplier: number;
  thresholds: [number, number, number, number];
  rating: Difficulty;
}

/** How hard a group of monsters is for a party (levels, one per character). */
export function encounterDifficulty(monsters: Pick<Monster, "cr" | "xp">[], levels: number[]): DifficultyResult | undefined {
  if (!monsters.length || !levels.length) return undefined;
  const xp = monsters.reduce((s, m) => s + monsterXp(m as Monster), 0);
  let idx = multiplierIndex(monsters.length);
  if (levels.length < 3) idx = Math.min(MULTIPLIERS.length - 1, idx + 1);
  else if (levels.length >= 6) idx = Math.max(0, idx - 1);
  const multiplier = MULTIPLIERS[idx];
  const adjusted = Math.round(xp * multiplier);
  const thresholds = levels.reduce<[number, number, number, number]>(
    (t, lvl) => {
      const row = THRESHOLDS[Math.max(1, Math.min(20, Math.round(lvl))) - 1];
      return [t[0] + row[0], t[1] + row[1], t[2] + row[2], t[3] + row[3]];
    },
    [0, 0, 0, 0],
  );
  const rating: Difficulty = adjusted >= thresholds[3] ? "deadly" : adjusted >= thresholds[2] ? "hard" : adjusted >= thresholds[1] ? "medium" : adjusted >= thresholds[0] ? "easy" : "trivial";
  return { xp, adjusted, multiplier, thresholds, rating };
}

/** "Dwarf · Fighter 3 / Rogue 2" → 5; "Level 4" → 4. */
export function levelFromSummary(summary: string | undefined): number | undefined {
  if (!summary) return undefined;
  const part = summary.split(" · ").pop() ?? summary;
  const nums = [...part.matchAll(/\b(\d{1,2})\b/g)].map((m) => Number(m[1]));
  const total = nums.reduce((a, b) => a + b, 0);
  return total >= 1 && total <= 20 ? total : undefined;
}
