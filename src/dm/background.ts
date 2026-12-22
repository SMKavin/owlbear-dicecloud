/**
 * The DM's side of the background page: menus on tokens (make a monster,
 * its sheet, add to the turn order, put in an encounter), and keeping
 * things in step while the DM plays:
 *  - Owlbear's own copies of a monster token become monsters of their own;
 *  - monsters made by older versions move onto their tokens;
 *  - players' initiative rolls join the turn order, and so do tokens added
 *    to Owlbear's own Initiative Tracker;
 *  - tokens say whether they're in the turn order, and show their AC with
 *    what's on them;
 *  - effects end when concentration does;
 *  - Condition Markers' "Concentrating" marker follows concentration;
 *  - monster HP and AC are drawn when Stat Bubbles isn't installed.
 * Only one of the GM's tabs in a browser does this at a time.
 */
import OBR, { Item } from "@owlbear-rodeo/sdk";
import { PlayerInfo, notify } from "../obr/env";
import { INITIATIVE_KEY, IN_FIGHT_KEY, LINK_KEY, extensionPath, pluginId, readLink, readVitals } from "../obr/ids";
import { MONSTER_KEY, readInstance } from "./instances";
import { deleteInstance } from "./instanceStore";
import { duplicateToken, loadDmSettings, migrateLegacy, separateCopies } from "./tokens";
import { addTokens, followTokens, loadCombat, readInitRoll, reconcileConcentration, removeTokens, takeInitiativeRolls } from "./fightStore";
import { startMapStats } from "./mapStats";
import { watchScene } from "../obr/scene";
import { publishGmKey } from "../obr/sealed";
import { conditionsByToken, setConcentratingMarker } from "./conditions";
import { updateMarks } from "./tokenMarks";
import { characterConcentration } from "./combat";
import { openPanel } from "../ui/panels";
import { showPage, showPageInSight } from "../ui/showPage";
import { writeJSON } from "../storage";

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

/** Put tokens in the turn order, and show it. */
async function addAndShow(tokenIds: string[]) {
  const r = await addTokens(tokenIds, { roll: true });
  if (!r) return;
  if (r.added.length) writeJSON("fight.added", { ids: r.added.map((c) => c.id), at: Date.now() });
  else void notify("Already in the turn order");
  await showPage("fight");
}

/** The GM's "Add to turn order" (or "Remove from turn order") and "Encounter…" on tokens. */
export async function setupCombatMenu() {
  const fighter = [{ key: "layer", value: "CHARACTER", coordinator: "||" as const }, { key: "layer", value: "MOUNT" }];
  await OBR.contextMenu.create({
    id: pluginId("menu/combat-add"),
    icons: [
      // The first that fits shows: "Remove" only when all the tokens are in it
      {
        icon: extensionPath("icons/initiative.svg"),
        label: "Add to turn order",
        filter: { roles: ["GM"], every: fighter, some: [{ key: ["metadata", IN_FIGHT_KEY], value: undefined }] },
      },
      { icon: extensionPath("icons/initiative-off.svg"), label: "Remove from turn order", filter: { roles: ["GM"], every: fighter } },
    ],
    async onClick(context) {
      const ids = context.items.map((i) => i.id);
      try {
        if (context.items.some((i) => i.metadata[IN_FIGHT_KEY] === undefined)) {
          await addAndShow(ids);
          return;
        }
        const r = await removeTokens(ids);
        const names = r?.result.removed ?? [];
        if (names.length) void notify(`${names.join(", ")} left the turn order`);
        // Marked, but not in it (the fight ended in another browser): the marks are put right
        else void notify("Not in the turn order any more");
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

  /**
   * Owlbear's own Initiative Tracker (another extension) has "Add to
   * Initiative" on tokens too. Using it adds the token here as well, and
   * its "Remove from Initiative" takes out what it added.
   */
  let tracked: Set<string> | undefined;
  const followTracker = async (items: Item[]) => {
    const now = new Set(items.filter((i) => i.metadata[INITIATIVE_KEY] !== undefined).map((i) => i.id));
    const before = tracked;
    tracked = now;
    // What was there when the scene opened stays as it is
    if (!before || !(await loadDmSettings()).followTracker) return;
    // An initiative roll this extension sent to the tracker (a setting) isn't somebody using its menu
    const ownRoll = (i: Item) => {
      const roll = readInitRoll(i.metadata);
      return !!roll && String((i.metadata[INITIATIVE_KEY] as { count?: unknown } | undefined)?.count) === String(roll.v);
    };
    const added = items.filter((i) => now.has(i.id) && !before.has(i.id) && i.metadata[IN_FIGHT_KEY] === undefined && (i.layer === "CHARACTER" || i.layer === "MOUNT") && !ownRoll(i));
    if (added.length) {
      const me = await OBR.player.getId();
      const r = await addTokens(added.map((i) => i.id), { roll: true, tracker: true });
      if (r?.added.length && added.some((i) => i.lastModifiedUserId === me)) {
        writeJSON("fight.added", { ids: r.added.map((c) => c.id), at: Date.now() });
        await showPageInSight("fight");
      }
    }
    const gone = items.filter((i) => before.has(i.id) && !now.has(i.id)).map((i) => i.id);
    if (!gone.length) return;
    const theirs = (await loadCombat())?.combatants.filter((c) => c.tracker && c.tokenId && gone.includes(c.tokenId)) ?? [];
    if (theirs.length) await removeTokens(theirs.map((c) => c.tokenId!));
  };

  /** Tokens' marks: who's in the fight, and AC with what's on them (see tokenMarks.ts). */
  const refreshMarks = async () => {
    const [items, state] = await Promise.all([OBR.scene.items.getItems(), loadCombat()]);
    const conditions = conditionsByToken(items);
    await updateMarks(
      items.filter((i) => i.layer === "CHARACTER" || i.layer === "MOUNT" || i.metadata[IN_FIGHT_KEY] !== undefined),
      state,
      (id) => conditions.get(id) ?? [],
    );
  };

  /** Counts scenes: what was read from one isn't for the next. */
  let scene = 0;
  const look = async (items: Item[], mine: number) => {
    const steps: (() => Promise<unknown>)[] = [
      async () => {
        const fixed = await separateCopies(items);
        if (fixed) void notify(fixed === 1 ? "The copied monster is a new one, with its own HP" : `${fixed} copied monsters are new ones, with their own HP`);
      },
      async () => {
        const moved = await migrateLegacy(items);
        if (moved) void notify(`${moved} monster${moved === 1 ? "" : "s"} from an older version now keep${moved === 1 ? "s" : ""} their HP on the token`);
      },
      () => takeInitiativeRolls(items),
      () => followTracker(items),
      () => followTokens(items),
      () => reconcileConcentration(),
      () => refreshMarks(),
      async () => {
        // Condition Markers' "Concentrating" marker, when concentration starts or stops
        const now = await concentrationOf(items);
        const markers = concPrimed && (await loadDmSettings()).concentrationMarkers;
        if (mine !== scene) return;
        const changed = markers ? [...now].filter(([tokenId, conc]) => lastConc.has(tokenId) && !!lastConc.get(tokenId) !== !!conc) : [];
        lastConc.clear();
        for (const [k, v] of now) lastConc.set(k, v);
        concPrimed = true;
        for (const [tokenId, conc] of changed) await setConcentratingMarker(tokenId, !!conc).catch(() => undefined);
      },
    ];
    for (const step of steps) {
      if (mine !== scene) return;
      await step();
    }
  };
  /** One look at a time: what changes meanwhile is looked at right after. */
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      while (latest) {
        const items = latest;
        latest = undefined;
        await look(items, scene).catch((err) => console.warn("Couldn't keep the DM tools in step", err));
      }
    } finally {
      running = false;
    }
  };
  const schedule = (items: Item[]) => {
    latest = items;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void run(), 250);
  };
  /** Nothing of one scene may be worked on in the next. */
  const forget = () => {
    scene += 1;
    if (timer) clearTimeout(timer);
    timer = undefined;
    latest = undefined;
    lastConc.clear();
    concPrimed = false;
    tracked = undefined;
  };
  const stopScene = watchScene(async (current) => {
    forget();
    const stop = OBR.scene.items.onChange(schedule);
    const items = await OBR.scene.items.getItems();
    if (current() && !latest) schedule(items);
    return stop;
  }, forget);
  return () => {
    stopScene();
    forget();
  };
}

/** The DM's background work in this tab (see startDmBackground). */
interface DmBackground {
  stop(): void;
  /** Leave what one tab does for all to another tab, if there is one. */
  standBack(): void;
}

/** The DM's background work, while this browser is the GM's. */
function startDmBackground(): DmBackground {
  // So players can send rolls only this browser can read
  void publishGmKey().catch((err) => console.warn("Couldn't publish the GM key", err));
  // Drawn on this tab's own map, so in every tab
  const stopStats = startMapStats();
  // What changes the scene, in one tab per room at a time: another tab of this browser takes over when it closes
  const locks = (globalThis.navigator as Navigator & { locks?: LockManager })?.locks;
  let stopped = false;
  /** Ends this tab's turn at it, while it has it. */
  let endTurn: (() => void) | undefined;
  const work = (after?: () => void) => {
    const stopWatch = startWatchers();
    endTurn = () => {
      endTurn = undefined;
      stopWatch();
      after?.();
    };
  };
  const takeTurn = () => {
    if (stopped || endTurn) return;
    if (!locks?.request) return work();
    void locks
      .request(`dicecloud-sheets-dm-runner:${OBR.room.id}`, () => (stopped ? undefined : new Promise<void>((resolve) => work(resolve))))
      .catch(() => {
        // Locks aren't to be had here: without them, then
        if (!stopped && !endTurn) work();
      });
  };
  takeTurn();
  return {
    stop() {
      stopped = true;
      stopStats();
      endTurn?.();
    },
    standBack() {
      if (!endTurn || !locks?.request) return;
      endTurn();
      // Next in line again, behind the tab this is for
      setTimeout(takeTurn, 1000);
    },
  };
}

/** Runs the DM's side while this player is the GM: `role` is told of changes. */
export function runWhileGm(): { role(role: PlayerInfo["role"]): void; standBack(): void } {
  let running: DmBackground | undefined;
  return {
    role(role) {
      if (role === "GM") running ??= startDmBackground();
      else {
        running?.stop();
        running = undefined;
      }
    },
    standBack: () => running?.standBack(),
  };
}
