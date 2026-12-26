/** Where a token is on the map, and how large. */
import type { Image } from "@owlbear-rodeo/sdk";

/** A token's box on the map (unrotated), from its image size, grid and scale. */
export function tokenBox(item: Image, sceneDpi: number): { left: number; top: number; width: number; height: number } {
  const k = sceneDpi / (item.grid?.dpi || sceneDpi);
  const [sx, sy] = [Math.abs(item.scale?.x || 1), Math.abs(item.scale?.y || 1)];
  const width = item.image.width * k * sx;
  const height = item.image.height * k * sy;
  const left = item.position.x - (item.grid?.offset?.x ?? 0) * k * sx;
  const top = item.position.y - (item.grid?.offset?.y ?? 0) * k * sy;
  return { left, top, width, height };
}
