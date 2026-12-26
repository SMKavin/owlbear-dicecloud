/** Bringing a token into view, without changing how far the map is zoomed. */
import OBR from "@owlbear-rodeo/sdk";
import { inOwlbear } from "./env";

/** Moves this player's view so the token is in it. `middle`: also when it's in sight already, but near the edge. */
export async function lookAt(tokenId: string, middle = false): Promise<void> {
  if (!inOwlbear) return;
  try {
    const bounds = await OBR.scene.items.getItemBounds([tokenId]);
    const [vw, vh, scale] = await Promise.all([OBR.viewport.getWidth(), OBR.viewport.getHeight(), OBR.viewport.getScale()]);
    const [tl, br, center, pos] = await Promise.all([OBR.viewport.transformPoint(bounds.min), OBR.viewport.transformPoint(bounds.max), OBR.viewport.transformPoint(bounds.center), OBR.viewport.getPosition()]);
    const [mx, my] = middle ? [vw * 0.2, vh * 0.2] : [0, 0];
    if (tl.x >= mx && tl.y >= my && br.x <= vw - mx && br.y <= vh - my) return;
    await OBR.viewport.animateTo({ position: { x: pos.x + vw / 2 - center.x, y: pos.y + vh / 2 - center.y }, scale });
  } catch {
    /* no scene, or the token is gone */
  }
}
