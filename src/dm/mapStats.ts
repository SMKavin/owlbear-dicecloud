/**
 * Monster HP and AC on the map, for the DM only. Monsters keep their HP and
 * AC in Stat Bubbles' format, so when Stat Bubbles is installed it draws
 * them (and hides them from players). Without it, this draws similar ones:
 * a health bar above the token and an AC badge, as map items that scale
 * with the zoom like the token does. They're Owlbear "local" items, which
 * exist only in the DM's browser.
 */
import OBR, { Curve, Image, Item, Text, buildCurve, buildShape, buildText, isImage } from "@owlbear-rodeo/sdk";
import { pluginId } from "../obr/ids";
import { readShownAc, statBubblesBarId } from "../obr/bubbles";
import { MonsterInstance, healthTier, readInstance } from "./instances";
import { MapStats, loadDmSettings } from "./tokens";
import { onDm } from "./store";

const BAR_KEY = pluginId("map-stats");

const FILL = { unhurt: "#2f9e5f", hurt: "#c79a1c", bloodied: "#d4502a", down: "#6b6b6b" } as const;

/** Points of a rounded rectangle, from its top-left corner. */
export function roundedRect(width: number, height: number, radius: number, steps = 4): { x: number; y: number }[] {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  const pts: { x: number; y: number }[] = [];
  const corner = (cx: number, cy: number, from: number) => {
    for (let i = 0; i <= steps; i++) {
      const a = from + (i / steps) * (Math.PI / 2);
      pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
    }
  };
  corner(width - r, r, -Math.PI / 2);
  corner(width - r, height - r, 0);
  corner(r, height - r, Math.PI / 2);
  corner(r, r, Math.PI);
  return pts;
}

/** A token's box on the map (unrotated), from its image size, grid and scale. */
export function tokenBox(item: Image, sceneDpi: number): { left: number; top: number; width: number; height: number } {
  const k = sceneDpi / (item.grid.dpi || sceneDpi);
  const width = Math.abs(item.image.width * k * (item.scale.x || 1));
  const height = Math.abs(item.image.height * k * (item.scale.y || 1));
  const left = item.position.x - item.grid.offset.x * k * Math.abs(item.scale.x || 1);
  const top = item.position.y - item.grid.offset.y * k * Math.abs(item.scale.y || 1);
  return { left, top, width, height };
}

/** The items that show one monster's HP and AC. */
export function statItems(token: Image, inst: MonsterInstance, sceneDpi: number): Item[] {
  const k = sceneDpi / 150;
  const box = tokenBox(token, sceneDpi);
  const barH = 20 * k;
  const gap = 3 * k;
  const acD = 26 * k;
  const barW = Math.max(box.width - acD * 0.5, 50 * k);
  const barLeft = box.left + (box.width - barW) / 2 + acD * 0.25;
  const barTop = box.top - barH - gap;
  const ac = readShownAc(token.metadata)?.shown ?? inst.ac;
  const tier = healthTier(inst);
  const portion = inst.maxHp > 0 ? Math.max(0, Math.min(1, inst.hp / inst.maxHp)) : 0;
  const items: Item[] = [];
  const base = <T extends Item>(item: T, id: string): T => ({
    ...item,
    id: `${token.id}-dcs-${id}`,
    attachedTo: token.id,
    locked: true,
    disableHit: true,
    disableAttachmentBehavior: ["ROTATION", "SCALE", "COPY", "LOCKED"],
    metadata: { [BAR_KEY]: token.id },
  });
  items.push(
    base(
      buildCurve()
        .points(roundedRect(barW, barH, barH / 2))
        .position({ x: barLeft, y: barTop })
        .fillColor("#1b1d26")
        .fillOpacity(0.78)
        .strokeWidth(0)
        .tension(0)
        .closed(true)
        .layer("ATTACHMENT")
        .zIndex(10_000)
        .build() as Curve,
      "bar",
    ),
  );
  if (portion > 0) {
    items.push(
      base(
        buildCurve()
          .points(roundedRect(Math.max(barH, barW * portion), barH, barH / 2))
          .position({ x: barLeft, y: barTop })
          .fillColor(FILL[tier])
          .fillOpacity(0.92)
          .strokeWidth(0)
          .tension(0)
          .closed(true)
          .layer("ATTACHMENT")
          .zIndex(10_001)
          .build() as Curve,
        "fill",
      ),
    );
  }
  items.push(
    base(
      buildText()
        .plainText(`${inst.hp}/${inst.maxHp}${inst.tempHp > 0 ? ` +${inst.tempHp}` : ""}`)
        .textType("PLAIN")
        .position({ x: barLeft, y: barTop })
        .width(barW)
        .height(barH)
        .textAlign("CENTER")
        .textAlignVertical("MIDDLE")
        .fontSize(14 * k)
        .fontWeight(700)
        .fillColor("#ffffff")
        .strokeColor("#000000")
        .strokeOpacity(0.6)
        .strokeWidth(2 * k)
        .lineHeight(1)
        .padding(0)
        .layer("TEXT")
        .zIndex(10_002)
        .build() as Text,
      "text",
    ),
  );
  const acX = barLeft - acD * 0.5;
  const acY = barTop + barH / 2;
  items.push(
    base(
      buildShape()
        .shapeType("CIRCLE")
        .width(acD)
        .height(acD)
        .position({ x: acX, y: acY })
        .fillColor("#3b5b9a")
        .fillOpacity(0.95)
        .strokeColor("#ffffff")
        .strokeOpacity(0.7)
        .strokeWidth(1.5 * k)
        .layer("ATTACHMENT")
        .zIndex(10_003)
        .build(),
      "ac",
    ),
  );
  items.push(
    base(
      buildText()
        .plainText(String(ac))
        .textType("PLAIN")
        .position({ x: acX - acD / 2, y: acY - acD / 2 })
        .width(acD)
        .height(acD)
        .textAlign("CENTER")
        .textAlignVertical("MIDDLE")
        .fontSize((String(ac).length > 2 ? 11 : 13) * k)
        .fontWeight(700)
        .fillColor("#ffffff")
        .lineHeight(1)
        .padding(0)
        .layer("TEXT")
        .zIndex(10_004)
        .build() as Text,
      "ac-text",
    ),
  );
  return items;
}

/** What a monster's stats look like, to redraw only when it changes. */
function signature(token: Image, inst: MonsterInstance, dpi: number): string {
  const b = tokenBox(token, dpi);
  return [inst.hp, inst.maxHp, inst.tempHp, readShownAc(token.metadata)?.shown ?? inst.ac, Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height), dpi].join(",");
}

/**
 * Keep monsters' HP and AC drawn when Stat Bubbles isn't doing it. Returns a
 * function that stops and removes them.
 */
export function startMapStats(): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let again = false;
  const drawn = new Map<string, string>();
  /** When monsters were first seen without Stat Bubbles' bars. */
  let waitingSince: number | undefined;

  const clear = async () => {
    drawn.clear();
    const mine = await OBR.scene.local.getItems((i) => !!i.metadata[BAR_KEY]);
    if (mine.length) await OBR.scene.local.deleteItems(mine.map((i) => i.id));
  };

  const shouldDraw = async (mode: MapStats, monsters: Image[]): Promise<boolean> => {
    if (mode === "off" || mode === "stat-bubbles") return false;
    if (mode === "own") return true;
    if (!monsters.length) return false;
    const theirs = await OBR.scene.local.getItems((i) => i.id.endsWith("-health-background"));
    const ids = new Set(theirs.map((i) => i.id));
    if (monsters.some((m) => ids.has(statBubblesBarId(m.id)))) {
      waitingSince = undefined;
      return false;
    }
    // Give Stat Bubbles a moment to draw before deciding it isn't there
    waitingSince ??= Date.now();
    if (Date.now() - waitingSince < 2500) {
      schedule(2600);
      return false;
    }
    return true;
  };

  const draw = async () => {
    const settings = await loadDmSettings();
    const tokens = (await OBR.scene.items.getItems((i) => isImage(i) && (i.layer === "CHARACTER" || i.layer === "MOUNT") && !!readInstance(i))) as Image[];
    if (stopped || !(await shouldDraw(settings.mapStats, tokens))) {
      if (drawn.size || stopped) await clear();
      return;
    }
    const dpi = await OBR.scene.grid.getDpi();
    const present = new Set(tokens.map((t) => t.id));
    const remove: string[] = [];
    const add: Item[] = [];
    for (const [tokenId] of drawn) {
      if (!present.has(tokenId)) {
        drawn.delete(tokenId);
        remove.push(tokenId);
      }
    }
    for (const token of tokens) {
      const inst = readInstance(token)!;
      const sig = signature(token, inst, dpi);
      if (drawn.get(token.id) === sig) continue;
      if (drawn.has(token.id)) remove.push(token.id);
      drawn.set(token.id, sig);
      add.push(...statItems(token, inst, dpi));
    }
    if (remove.length) {
      const set = new Set(remove);
      const old = await OBR.scene.local.getItems((i) => set.has(String(i.metadata[BAR_KEY])));
      if (old.length) await OBR.scene.local.deleteItems(old.map((i) => i.id));
    }
    if (add.length) await OBR.scene.local.addItems(add);
  };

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
  function schedule(ms = 120) {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void sync(), ms);
  }

  let stopItems: (() => void) | undefined;
  const watch = async (ready: boolean) => {
    stopItems?.();
    stopItems = undefined;
    drawn.clear();
    waitingSince = undefined;
    if (!ready || stopped) return;
    await clear().catch(() => undefined);
    stopItems = OBR.scene.items.onChange(() => schedule());
    schedule();
  };
  const stopReady = OBR.scene.onReadyChange((ready) => void watch(ready));
  const stopSettings = onDm("settings", () => schedule());
  void OBR.scene.isReady().then((ready) => watch(ready));

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    stopItems?.();
    stopReady();
    stopSettings();
    void clear().catch(() => undefined);
  };
}
