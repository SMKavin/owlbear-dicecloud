/**
 * Background page: always running while the room is open.
 *  - receives rolls from other players and logs/notifies them
 *  - adds the token context menu (link, open sheet, unlink)
 *  - keeps linked tokens' HP/AC in sync with the sheet, both ways
 */
import OBR, { Item } from "@owlbear-rodeo/sdk";
import { getPlayer, PlayerInfo, whenReady, notify } from "./obr/env";
import { startRollReceiver } from "./obr/rollLog";
import { onFrameMessage } from "./obr/frames";
import { LINK_KEY, pluginId, extensionPath, readLink } from "./obr/ids";
import { linkedTokens, readBubbles, unlinkTokens, writeInitiative, writeVitalsToTokens } from "./obr/tokens";
import { loadAccount, loadCharacters, loadSettings } from "./storage";
import { CharacterStore } from "./sheet/store";

let player: PlayerInfo | undefined;

/** Last HP values we wrote to (or first saw on) each linked token. */
const lastSeen = new Map<string, { hp?: number; tempHp?: number }>();

const stores = new Map<string, CharacterStore>();

async function storeFor(characterId: string): Promise<CharacterStore | undefined> {
  if (!loadCharacters().some((c) => c.id === characterId)) return undefined;
  let store = stores.get(characterId);
  if (!store) {
    store = new CharacterStore(characterId, { editable: true });
    stores.set(characterId, store);
    await store.load({ live: false });
  }
  // Pick up logins and setting changes made in the sheet since
  store.updateSettings(loadSettings());
  store.updateAccount(loadAccount());
  return store;
}

function ownsLink(item: Item): boolean {
  const link = readLink(item.metadata);
  return !!link && !!player && link.ownerId === player.id;
}

async function setupContextMenu() {
  await OBR.contextMenu.create({
    id: pluginId("menu/link"),
    icons: [
      {
        icon: extensionPath("icons/link.svg"),
        label: "Link DiceCloud character",
        filter: {
          every: [
            { key: "layer", value: "CHARACTER" },
            { key: ["metadata", LINK_KEY], value: undefined },
          ],
          max: 1,
        },
      },
    ],
    onClick(context, elementId) {
      const item = context.items[0];
      if (!item) return;
      void OBR.popover.open({
        id: pluginId("link-popover"),
        url: extensionPath(`index.html?view=link&item=${encodeURIComponent(item.id)}`),
        width: 320,
        height: 380,
        anchorElementId: elementId,
      });
    },
  });

  await OBR.contextMenu.create({
    id: pluginId("menu/open"),
    icons: [
      {
        icon: extensionPath("icons/sheet.svg"),
        label: "Open DiceCloud sheet",
        filter: {
          every: [{ key: ["metadata", LINK_KEY], value: undefined, operator: "!=" }],
          max: 1,
        },
      },
    ],
    onClick(context) {
      const item = context.items[0];
      const link = item && readLink(item.metadata);
      if (!link) return;
      void OBR.modal.open({
        id: pluginId("sheet-modal"),
        url: extensionPath(
          `index.html?view=sheet&char=${encodeURIComponent(link.characterId)}&item=${encodeURIComponent(item.id)}`,
        ),
        width: 860,
        height: 900,
      });
    },
  });

  await OBR.contextMenu.create({
    id: pluginId("menu/unlink"),
    icons: [
      {
        icon: extensionPath("icons/unlink.svg"),
        label: "Unlink DiceCloud character",
        filter: {
          every: [{ key: ["metadata", LINK_KEY], value: undefined, operator: "!=" }],
          max: 1,
        },
      },
    ],
    async onClick(context) {
      const item = context.items[0];
      if (!item) return;
      try {
        await unlinkTokens([item.id]);
        lastSeen.delete(item.id);
        void notify("Token unlinked from its DiceCloud character");
      } catch {
        void notify("You don't have permission to change that token", "ERROR");
      }
    },
  });
}

async function handleVitals(characterId: string, vitals: { hp?: number; maxHp?: number; tempHp?: number; ac?: number }) {
  const settings = loadSettings();
  const tokens = (await linkedTokens(characterId)).filter(ownsLink);
  if (!tokens.length) return;
  const changed = tokens.filter((t) => {
    const b = readBubbles(t);
    const meta = t.metadata[pluginId("vitals")] as Record<string, number> | undefined;
    return (
      b.hp !== vitals.hp ||
      b.tempHp !== vitals.tempHp ||
      b.maxHp !== vitals.maxHp ||
      meta?.hp !== vitals.hp ||
      meta?.ac !== vitals.ac ||
      meta?.tempHp !== vitals.tempHp ||
      meta?.maxHp !== vitals.maxHp
    );
  });
  for (const t of tokens) lastSeen.set(t.id, { hp: vitals.hp, tempHp: vitals.tempHp });
  if (!changed.length) return;
  try {
    await writeVitalsToTokens(changed, vitals, settings.syncBubbles);
  } catch (err) {
    console.warn("Couldn't update linked tokens", err);
  }
}

async function handleInitiative(characterId: string, total: number) {
  if (!loadSettings().syncInitiative) return;
  const tokens = (await linkedTokens(characterId)).filter(ownsLink);
  if (!tokens.length) return;
  try {
    await writeInitiative(tokens, total);
  } catch (err) {
    console.warn("Couldn't set initiative", err);
  }
}

/** Someone (usually the GM) changed HP on a linked token: apply it to the sheet. */
async function handleItemsChange(items: Item[]) {
  for (const item of items) {
    if (!ownsLink(item)) continue;
    const link = readLink(item.metadata)!;
    const b = readBubbles(item);
    const last = lastSeen.get(item.id);
    if (!last) {
      lastSeen.set(item.id, { hp: b.hp, tempHp: b.tempHp });
      continue;
    }
    const hpChanged = b.hp !== undefined && b.hp !== last.hp;
    const tempChanged = b.tempHp !== undefined && b.tempHp !== last.tempHp;
    if (!hpChanged && !tempChanged) continue;
    lastSeen.set(item.id, { hp: b.hp, tempHp: b.tempHp });
    const store = await storeFor(link.characterId);
    if (!store?.sheet) continue;
    store.setVitals({ hp: hpChanged ? b.hp : undefined, tempHp: tempChanged ? b.tempHp : undefined });
  }
}

async function main() {
  await whenReady();
  player = await getPlayer();
  OBR.player.onChange((p) => {
    if (player) player = { ...player, name: p.name, color: p.color, role: p.role };
  });

  startRollReceiver(() => player);
  await setupContextMenu();

  onFrameMessage((message) => {
    if (message.type === "vitals") {
      const { hp, maxHp, tempHp, ac } = message;
      void handleVitals(message.characterId, { hp, maxHp, tempHp, ac });
    }
    if (message.type === "initiative") void handleInitiative(message.characterId, message.total);
  });

  let stopItems: (() => void) | undefined;
  const watchScene = async (ready: boolean) => {
    stopItems?.();
    stopItems = undefined;
    lastSeen.clear();
    if (!ready) return;
    // Remember current token HP so the first edit afterwards is noticed
    for (const item of await linkedTokens()) {
      if (!ownsLink(item)) continue;
      const b = readBubbles(item);
      lastSeen.set(item.id, { hp: b.hp, tempHp: b.tempHp });
    }
    stopItems = OBR.scene.items.onChange((items) => void handleItemsChange(items));
  };
  await watchScene(await OBR.scene.isReady());
  OBR.scene.onReadyChange((ready) => void watchScene(ready));
}

void main().catch((err) => console.error("DiceCloud Sheets background failed to start", err));
