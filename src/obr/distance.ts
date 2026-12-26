/**
 * Distances on the map, counted in squares the way the scene measures them.
 * A creature is as near as its nearest square: next to each other is 5 feet.
 */
import OBR, { type Image, type Item, isImage } from "@owlbear-rodeo/sdk";
import { tokenBox } from "./tokenBox";

export interface Grid {
  /** Pixels a square. */
  dpi: number;
  /** Feet a square. */
  feet: number;
  measurement: string;
}

/** Feet a square stands for: "5ft", "1.5 m". Undefined: that's no battle map (a square is a mile). */
export function feetPerSquare(scale: { multiplier: number; unit: string } | undefined): number | undefined {
  const n = scale?.multiplier;
  if (!n || !Number.isFinite(n) || n <= 0) return 5;
  const unit = (scale!.unit ?? "").trim().toLowerCase();
  if (/^(ft|feet|foot|'|’)/.test(unit)) return n;
  if (/^(m|metres?|meters?)$/.test(unit)) return (n / 1.5) * 5;
  if (/^(km|mi|mile|miles|league|leagues|hours?|days?|h|d)\b/.test(unit)) return undefined;
  return 5;
}

/** The open scene's grid; undefined: distances on it aren't for a fight. */
export async function readGrid(): Promise<Grid | undefined> {
  try {
    const [dpi, scale, measurement] = await Promise.all([OBR.scene.grid.getDpi(), OBR.scene.grid.getScale(), OBR.scene.grid.getMeasurement()]);
    const feet = feetPerSquare(scale?.parsed);
    return feet && dpi > 0 ? { dpi, feet, measurement: String(measurement) } : undefined;
  } catch {
    return undefined;
  }
}

/** Squares from one stretch to another along one side of the grid: 0 where they overlap, 1 next to each other. */
function squares(a: number, aSize: number, b: number, bSize: number, dpi: number): number {
  const overlap = Math.min(a + aSize, b + bSize) - Math.max(a, b);
  // (Tokens that aren't quite on the grid)
  if (overlap > Math.min(aSize, bSize, dpi) * 0.25) return 0;
  return Math.max(1, Math.round(-overlap / dpi) + 1);
}

/** How far apart two tokens are, in feet; undefined if one of them isn't a picture. */
export function feetBetween(a: Item | undefined, b: Item | undefined, grid: Grid | undefined): number | undefined {
  if (!grid || !a || !b || !isImage(a) || !isImage(b) || !a.image || !b.image) return undefined;
  const [p, q] = [tokenBox(a as Image, grid.dpi), tokenBox(b as Image, grid.dpi)];
  if (![p.left, p.top, p.width, p.height, q.left, q.top, q.width, q.height].every(Number.isFinite)) return undefined;
  const x = squares(p.left, p.width, q.left, q.width, grid.dpi);
  const y = squares(p.top, p.height, q.top, q.height, grid.dpi);
  const [most, least] = [Math.max(x, y), Math.min(x, y)];
  const n = grid.measurement === "ALTERNATING" ? most + Math.floor(least / 2) : grid.measurement === "MANHATTAN" ? x + y : grid.measurement === "EUCLIDEAN" ? Math.round(Math.hypot(x, y)) : most;
  return Math.round(n * grid.feet);
}
