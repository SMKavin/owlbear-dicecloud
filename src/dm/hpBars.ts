/**
 * Monster HP under each monster's token, for the DM only. The labels are
 * Owlbear "local" items: they exist in the DM's browser and are never sent
 * to anyone else.
 */
import OBR, { Item, Label, buildLabel, isImage } from "@owlbear-rodeo/sdk";
import { pluginId } from "../obr/ids";
import { MonsterInstance, getInstances, healthTier } from "./instances";
import { loadDmSettings, readMonsterLink } from "./tokens";
import { onDm } from "./store";

const BAR_KEY = pluginId("hp-bar");

const COLORS = { unhurt: "#2f7d4f", hurt: "#7a6a1e", bloodied: "#9c3b2e", down: "#444444" } as const;

export function hpText(inst: Pick<MonsterInstance, "hp" | "maxHp" | "tempHp">): string {
  return `${inst.hp}/${inst.maxHp}${inst.tempHp > 0 ? ` +${inst.tempHp}` : ""}`;
}

function tokenHeight(item: Item, sceneDpi: number): number {
  if (!isImage(item)) return sceneDpi;
  return (item.image.height / (item.grid.dpi || sceneDpi)) * sceneDpi * Math.abs(item.scale.y || 1);
}

/**
 * Where a token's label goes: centred just above it. An Owlbear label sits
 * above the point it's placed at, so this keeps it off the token and off
 * the token's own name, which Owlbear draws at its bottom edge.
 */
function labelSpot(item: Item, sceneDpi: number) {
  return { x: item.position.x, y: item.position.y - tokenHeight(item, sceneDpi) / 2 - sceneDpi * 0.02 };
}

/** Start drawing HP labels; returns a function that stops and removes them. */
export function startHpBars(): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let again = false;

  const sync = async () => {
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      do {
        again = false;
        await draw();
      } while (again && !stopped);
    } catch (err) {
      console.warn("Couldn't draw monster HP", err);
    } finally {
      running = false;
    }
  };
  const schedule = () => {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void sync(), 120);
  };

  const draw = async () => {
    const existing = (await OBR.scene.local.getItems((i) => !!i.metadata[BAR_KEY])) as Label[];
    if (stopped || !(await loadDmSettings()).hpBars) {
      if (existing.length) await OBR.scene.local.deleteItems(existing.map((i) => i.id));
      return;
    }
    const tokens = await OBR.scene.items.getItems((item) => !!readMonsterLink(item.metadata));
    const instances = await getInstances(tokens.map((t) => readMonsterLink(t.metadata)!.i));
    const sceneDpi = await OBR.scene.grid.getDpi();
    const byToken = new Map(existing.map((l) => [String(l.metadata[BAR_KEY]), l]));
    const add: Label[] = [];
    const update: { id: string; text: string; color: string; x: number; y: number; visible: boolean }[] = [];
    const keep = new Set<string>();
    for (const token of tokens) {
      const inst = instances.get(readMonsterLink(token.metadata)!.i);
      if (!inst) continue;
      const text = hpText(inst);
      const color = COLORS[healthTier(inst)];
      const spot = labelSpot(token, sceneDpi);
      const label = byToken.get(token.id);
      if (label) {
        keep.add(label.id);
        const changed =
          label.text.plainText !== text ||
          label.style.backgroundColor !== color ||
          Math.abs(label.position.x - spot.x) > 0.5 ||
          Math.abs(label.position.y - spot.y) > 0.5 ||
          label.visible !== token.visible;
        if (changed) update.push({ id: label.id, text, color, ...spot, visible: token.visible });
        continue;
      }
      add.push(
        buildLabel()
          .plainText(text)
          .position(spot)
          .attachedTo(token.id)
          .disableAttachmentBehavior(["ROTATION", "SCALE", "COPY"])
          .layer("TEXT")
          .locked(true)
          .disableHit(true)
          .visible(token.visible)
          .fontSize(Math.max(12, Math.round(sceneDpi * 0.14)))
          .fontWeight(600)
          .padding(Math.round(sceneDpi * 0.03))
          .backgroundColor(color)
          .backgroundOpacity(0.85)
          .pointerHeight(0)
          .fillColor("#ffffff")
          .metadata({ [BAR_KEY]: token.id })
          .build(),
      );
    }
    const gone = existing.filter((l) => !keep.has(l.id) && !add.some((a) => a.metadata[BAR_KEY] === l.metadata[BAR_KEY]));
    if (gone.length) await OBR.scene.local.deleteItems(gone.map((l) => l.id));
    if (update.length) {
      const byId = new Map(update.map((u) => [u.id, u]));
      await OBR.scene.local.updateItems<Label>(
        update.map((u) => u.id),
        (drafts) => {
          for (const d of drafts) {
            const u = byId.get(d.id);
            if (!u) continue;
            d.text.plainText = u.text;
            d.style.backgroundColor = u.color;
            d.position = { x: u.x, y: u.y };
            d.visible = u.visible;
          }
        },
      );
    }
    if (add.length) await OBR.scene.local.addItems(add);
  };

  let stopItems: (() => void) | undefined;
  const watch = async (ready: boolean) => {
    stopItems?.();
    stopItems = undefined;
    if (!ready || stopped) return;
    stopItems = OBR.scene.items.onChange(() => schedule());
    schedule();
  };
  const stopReady = OBR.scene.onReadyChange((ready) => void watch(ready));
  const stopDm = onDm("instances", schedule);
  const stopSettings = onDm("settings", schedule);
  void OBR.scene.isReady().then((ready) => watch(ready));

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    stopItems?.();
    stopReady();
    stopDm();
    stopSettings();
    void OBR.scene.local
      .getItems((i) => !!i.metadata[BAR_KEY])
      .then((items) => (items.length ? OBR.scene.local.deleteItems(items.map((i) => i.id)) : undefined))
      .catch(() => undefined);
  };
}
