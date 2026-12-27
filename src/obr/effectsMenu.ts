/**
 * "Effects" in a token's menu: a small window opens beside it, with what's
 * on the token and one click for what's put on most
 * (ui/effects/TokenEffects.tsx). For one token or for all that are selected,
 * for the DM and for players: what a player may do in it is up to the window
 * and the DM's browser.
 */
import OBR from "@owlbear-rodeo/sdk";
import { extensionPath, pluginId } from "./ids";

export const EFFECTS_WINDOW = pluginId("effects");

export async function setupEffectsMenu(): Promise<void> {
  await OBR.contextMenu.create({
    id: pluginId("menu/effects"),
    icons: [
      {
        icon: extensionPath("icons/effects.svg"),
        label: "Effects",
        filter: { every: [{ key: "layer", value: "CHARACTER", coordinator: "||" }, { key: "layer", value: "MOUNT" }] },
      },
    ],
    onClick(context, elementId) {
      if (!context.items.length) return;
      void OBR.popover.open({
        id: EFFECTS_WINDOW,
        url: extensionPath(`index.html?view=effects&items=${context.items.map((i) => encodeURIComponent(i.id)).join(",")}`),
        width: 350,
        height: 560,
        anchorElementId: elementId,
      });
    },
  });
}
