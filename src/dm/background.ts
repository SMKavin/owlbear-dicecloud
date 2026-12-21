/**
 * The DM's side of the background page: menus on tokens (make a monster,
 * its sheet, add to the turn order, put in an encounter), and keeping
 * things in step while the DM plays:
 *  - Owlbear's own copies of a monster token become monsters of their own;
 *  - monsters made by older versions move onto their tokens;
 *  - players' initiative rolls join the turn order;
 *  - effects end when concentration does;
 *  - Condition Markers' "Concentrating" marker follows concentration;
 *  - monster HP and AC are drawn when Stat Bubbles isn't installed.
 * Only one of the GM's tabs in a browser does this at a time.
 */
import OBR, { Item } from "@owlbear-rodeo/sdk";
import { PlayerInfo, notify } from "../obr/env";
import { LINK_KEY, extensionPath, pluginId, readLink, readVitals } from "../obr/ids";
import { MONSTER_KEY, readInstance } from "./instances";
import { deleteInstance } from "./instanceStore";
import { duplicateToken, loadDmSettings, migrateLegacy, separateCopies } from "./tokens";
import { addTokens, loadCombat, reconcileConcentration, takeInitiativeRolls } from "./fightStore";
import { startMapStats } from "./mapStats";
import { publishGmKey } from "../obr/sealed";
import { setConcentratingMarker } from "./conditions";
import { characterConcentration } from "./combat";
import { openPanel } from "../ui/panels";

export async function setupMonsterMenus() {
  const isMonster = { key: ["metadata", MONSTER_KEY], value: undefined, operator: "!=" as const };

  await OBR.contextMenu.create({
    id: pluginId("menu/monster-link"),
    icons: [
      {
        icon: extensionPath("icons/monster.svg"),
        label: "Make a monster",
        filter: {
          roles: ["GM"],
          every: [
            { key: "layer", value: "CHARACTER" },
            { key: ["metadata", MONSTER_KEY], value: undefined },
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
        id: pluginId("monster-link"),
        url: extensionPath(`index.html?view=monster-link&item=${encodeURIComponent(item.id)}`),
        width: 380,
        height: 560,
        anchorElementId: elementId,
      });
    },
  });

  await OBR.contextMenu.create({
    id: pluginId("menu/monster-sheet"),
    icons: [{ icon: extensionPath("icons/sheet.svg"), label: "Monster sheet", filter: { roles: ["GM"], every: [isMonster], max: 1 } }],
    onClick(context) {
      const item = context.items[0];
      if (item) void openPanel(`monster:${item.id}`);
    },
  });

  await OBR.contextMenu.create({
    id: pluginId("menu/monster-duplicate"),
    icons: [{ icon: extensionPath("icons/duplicate.svg"), label: "Duplicate monster", filter: { roles: ["GM"], every: [isMonster], max: 1 } }],
    async onClick(context) {
      const item = context.items[0];
      if (!item) return;
      try {
        const inst = await duplicateToken(item.id);
        if (inst) void notify(`Added ${inst.name}, with its own HP`);
      } catch (err) {
        void notify((err as Error)?.message || String(err), "ERROR");
      }
    },
  });

  await OBR.contextMenu.create({
    id: pluginId("menu/monster-unlink"),
    icons: [{ icon: extensionPath("icons/monster-off.svg"), label: "Stop being a monster", filter: { roles: ["GM"], every: [isMonster], max: 1 } }],
    async onClick(context) {
      const item = context.items[0];
      if (!item) return;
      await deleteInstance(item.id);
      void notify("The token is no longer a monster");
    },
  });
}

/** The GM's "Add to turn order" and "Encounter…" on tokens. */
export async function setupCombatMenu() {
  const token = { every: [{ key: "layer", value: "CHARACTER", coordinator: "||" as const }, { key: "layer", value: "MOUNT" }] };
  await OBR.contextMenu.create({
    id: pluginId("menu/combat-add"),
    icons: [{ icon: extensionPath("icons/initiative.svg"), label: "Add to turn order", filter: { roles: ["GM"], ...token } }],
    async onClick(context) {
      try {
        const r = await addTokens(
          context.items.map((i) => i.id),
          { roll: true },
        );
        if (!r) return;
        const names = r.added.map((c) => c.name).join(", ");
        void notify(r.added.length ? `In the turn order: ${names}${r.already ? ` (${r.already} already in it)` : ""}` : "Already in the turn order");
      } catch (err) {
        void notify((err as Error)?.message || String(err), "ERROR");
      }
    },
  });
  await OBR.contextMenu.create({
    id: pluginId("menu/encounter"),
    icons: [
      {
        icon: extensionPath("icons/encounter.svg"),
        label: "Encounter…",
        filter: { roles: ["GM"], every: [{ key: "layer", value: "CHARACTER", coordinator: "||" }, { key: "layer", value: "MOUNT", coordinator: "||" }, { key: "layer", value: "PROP" }] },
      },
    ],
    onClick(context, elementId) {
      const ids = context.items.map((i) => i.id);
      if (!ids.length) return;
      void OBR.popover.open({
        id: pluginId("encounter-pick"),
        url: extensionPath(`index.html?view=encounter-pick&items=${encodeURIComponent(ids.join(","))}`),
        width: 300,
        height: 380,
        anchorElementId: elementId,
      });
    },
  });
}

/** Keep things in step while the DM plays (see the top of this file). */
function startWatchers(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let latest: Item[] | undefined;
  /** Concentration last seen on each token, to move Condition Markers' marker when it changes. */
  const lastConc = new Map<string, string | undefined>();
  let concPrimed = false;

  const concentrationOf = async (items: Item[]): Promise<Map<string, string | undefined>> => {
    const state = await loadCombat();
    const out = new Map<string, string | undefined>();
    for (const item of items) {
      const inst = readInstance(item);
      if (inst) {
        out.set(item.id, inst.concentration);
        continue;
      }
      if (!readLink(item.metadata)) continue;
      const c = state?.combatants.find((x) => x.tokenId === item.id);
      out.set(item.id, c ? characterConcentration(c, readVitals(item.metadata)) : readVitals(item.metadata)?.conc);
    }
    return out;
  };

  const run = async () => {
    const items = latest;
    latest = undefined;
    if (!items) return;
    try {
      const fixed = await separateCopies(items);
      if (fixed) void notify(fixed === 1 ? "The copied monster is a new one, with its own HP" : `${fixed} copied monsters are new ones, with their own HP`);
      const moved = await migrateLegacy(items);
      if (moved) void notify(`${moved} monster${moved === 1 ? "" : "s"} from an older version now keep${moved === 1 ? "s" : ""} their HP on the token`);
      await takeInitiativeRolls(items);
      await reconcileConcentration();
      // Condition Markers' "Concentrating" marker, when concentration starts or stops
      const now = await concentrationOf(items);
      if (concPrimed && (await loadDmSettings()).concentrationMarkers) {
        for (const [tokenId, conc] of now) {
          if (!lastConc.has(tokenId) || !!lastConc.get(tokenId) === !!conc) continue;
          await setConcentratingMarker(tokenId, !!conc).catch(() => undefined);
        }
      }
      lastConc.clear();
      for (const [k, v] of now) lastConc.set(k, v);
      concPrimed = true;
    } catch (err) {
      console.warn("Couldn't keep the DM tools in step", err);
    }
  };
  const schedule = (items: Item[]) => {
    latest = items;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void run(), 250);
  };
  let stopItems: (() => void) | undefined;
  const watch = async (ready: boolean) => {
    stopItems?.();
    stopItems = undefined;
    lastConc.clear();
    concPrimed = false;
    if (!ready) return;
    stopItems = OBR.scene.items.onChange(schedule);
    schedule(await OBR.scene.items.getItems());
  };
  const stopReady = OBR.scene.onReadyChange((r) => void watch(r));
  void OBR.scene.isReady().then((r) => watch(r));
  return () => {
    stopReady();
    stopItems?.();
    if (timer) clearTimeout(timer);
  };
}

/** The DM's background work, while this browser is the GM's. */
export function startDmBackground(): () => void {
  // So players can send rolls only this browser can read
  void publishGmKey().catch((err) => console.warn("Couldn't publish the GM key", err));
  let stop: (() => void) | undefined;
  let stopped = false;
  let release: (() => void) | undefined;
  const begin = () => {
    if (stopped) return;
    const stopStats = startMapStats();
    const stopWatch = startWatchers();
    stop = () => {
      stopStats();
      stopWatch();
    };
  };
  // One tab per room at a time: another tab of this browser takes over when this one closes
  const locks = (globalThis.navigator as Navigator & { locks?: LockManager })?.locks;
  if (locks?.request) {
    void locks
      .request(`dicecloud-sheets-dm-runner:${OBR.room.id}`, () => {
        begin();
        return new Promise<void>((resolve) => {
          release = resolve;
        });
      })
      .catch(() => begin());
  } else begin();
  return () => {
    stopped = true;
    stop?.();
    release?.();
  };
}

/** Start the DM's side when this player is (or becomes) the GM. */
export function runWhileGm(getRole: () => PlayerInfo["role"] | undefined): (role: PlayerInfo["role"]) => void {
  let stop: (() => void) | undefined;
  const apply = (role: PlayerInfo["role"]) => {
    if (role === "GM" && !stop) stop = startDmBackground();
    if (role !== "GM" && stop) {
      stop();
      stop = undefined;
    }
  };
  apply(getRole() ?? "PLAYER");
  return apply;
}
