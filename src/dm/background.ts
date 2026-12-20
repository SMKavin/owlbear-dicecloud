/**
 * The DM's side of the background page: monster token menus, HP drawn under
 * monster tokens (for the DM only), and giving copied tokens their own HP.
 * Only runs in a GM's browser.
 */
import OBR, { Item } from "@owlbear-rodeo/sdk";
import { PlayerInfo, notify } from "../obr/env";
import { LINK_KEY, extensionPath, pluginId } from "../obr/ids";
import { startHpBars } from "./hpBars";
import { MONSTER_KEY, duplicateToken, readMonsterLink, separateCopies, unlinkToken } from "./tokens";
import { deleteInstance, getInstance } from "./instances";
import { addTokens, reconcileMonsters, republish, takeInitiativeRolls } from "./combatStore";
import { onDm } from "./store";
import { publishGmKey } from "../obr/sealed";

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
    onClick(context, elementId) {
      const link = readMonsterLink(context.items[0]?.metadata);
      if (!link) return;
      void OBR.popover.open({
        id: pluginId("monster-sheet"),
        url: extensionPath(`index.html?view=monster&inst=${encodeURIComponent(link.i)}`),
        width: 400,
        height: 700,
        anchorElementId: elementId,
      });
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
      const link = readMonsterLink(item?.metadata);
      if (!item || !link) return;
      await unlinkToken(item.id);
      const others = await OBR.scene.items.getItems((i) => readMonsterLink(i.metadata)?.i === link.i);
      if (!others.length) {
        const inst = await getInstance(link.i);
        if (inst) await deleteInstance(inst.id);
      }
      void notify("The token is no longer a monster");
    },
  });
}

/** The GM's "Add to combat" on tokens. */
export async function setupCombatMenu() {
  await OBR.contextMenu.create({
    id: pluginId("menu/combat-add"),
    icons: [
      {
        icon: extensionPath("icons/initiative.svg"),
        label: "Add to combat",
        filter: { roles: ["GM"], every: [{ key: "layer", value: "CHARACTER", coordinator: "||" }, { key: "layer", value: "MOUNT" }] },
      },
    ],
    async onClick(context) {
      try {
        const r = await addTokens(context.items.map((i) => i.id));
        if (!r) return;
        const names = r.added.map((c) => c.name).join(", ");
        void notify(r.added.length ? `Added to the turn order: ${names}${r.already ? ` (${r.already} already in it)` : ""}` : "Already in the turn order");
      } catch (err) {
        void notify((err as Error)?.message || String(err), "ERROR");
      }
    },
  });
}

/** Keep the turn order current: players' rolls, revealed tokens, monster health. */
function startCombatWatch(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let items: Item[] | undefined;
  let monstersChanged = false;
  const run = async () => {
    const got = items;
    items = undefined;
    const reconcile = monstersChanged;
    monstersChanged = false;
    try {
      if (got) await takeInitiativeRolls(got);
      if (reconcile) await reconcileMonsters();
      await republish();
    } catch (err) {
      console.warn("Couldn't update the turn order", err);
    }
  };
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void run(), 250);
  };
  let stopItems: (() => void) | undefined;
  const watch = (ready: boolean) => {
    stopItems?.();
    stopItems = undefined;
    if (!ready) return;
    stopItems = OBR.scene.items.onChange((all) => {
      items = all;
      schedule();
    });
    schedule();
  };
  const stopReady = OBR.scene.onReadyChange(watch);
  void OBR.scene.isReady().then(watch);
  const stopDm = onDm("instances", () => {
    monstersChanged = true;
    schedule();
  });
  return () => {
    stopReady();
    stopItems?.();
    stopDm();
    if (timer) clearTimeout(timer);
  };
}

/** Watch tokens for copies made with Owlbear's own Duplicate, and draw HP. */
export function startDmBackground(): () => void {
  // So players can send rolls only this browser can read
  void publishGmKey().catch((err) => console.warn("Couldn't publish the GM key", err));
  const stopBars = startHpBars();
  const stopCombat = startCombatWatch();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: Item[] | undefined;
  const check = () => {
    const items = pending;
    pending = undefined;
    if (!items) return;
    void separateCopies(items)
      .then((n) => {
        if (n) void notify(n === 1 ? "The copied monster got its own HP" : `${n} copied monsters got their own HP`);
      })
      .catch((err) => console.warn("Couldn't separate copied monsters", err));
  };
  let stopItems: (() => void) | undefined;
  const watch = (ready: boolean) => {
    stopItems?.();
    stopItems = undefined;
    if (!ready) return;
    stopItems = OBR.scene.items.onChange((items) => {
      const monsters = items.filter((i) => readMonsterLink(i.metadata));
      if (!monsters.length) return;
      pending = monsters;
      if (timer) clearTimeout(timer);
      timer = setTimeout(check, 300);
    });
    void OBR.scene.items.getItems((i) => !!readMonsterLink(i.metadata)).then((items) => {
      pending = items;
      check();
    });
  };
  const stopReady = OBR.scene.onReadyChange(watch);
  void OBR.scene.isReady().then(watch);
  return () => {
    stopBars();
    stopCombat();
    stopReady();
    stopItems?.();
    if (timer) clearTimeout(timer);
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
