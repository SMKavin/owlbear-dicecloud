/**
 * Marks on the map for a fight: a ring around whoever's turn it is, and a
 * cross over monsters that are down. They're Owlbear "local" items: each
 * browser draws its own, so nothing on the scene changes, and what's hidden
 * from players isn't marked on their screens. The DM can switch both off.
 */
import OBR, { type Curve, type Image, type Item, buildCurve, buildShape, isImage } from "@owlbear-rodeo/sdk";
import { readInstance } from "../dm/instances";
import { getSceneSnapshot, subscribeScene } from "../ui/sceneStore";
import { pluginId } from "./ids";
import { readRules } from "./openCalls";
import { watchScene } from "./scene";
import { tokenBox } from "./tokenBox";

const MARK_KEY = pluginId("mark");
const RING = "#ffcf4a";
const CROSS = "#c42f2f";

export interface Mark {
  id: string;
  /** What it looks like: drawn again only when that changes. */
  look: string;
  item: Item;
}

const boxOf = (token: Image, dpi: number) => {
  const b = tokenBox(token, dpi);
  return { ...b, cx: b.left + b.width / 2, cy: b.top + b.height / 2 };
};

const fixed = <T extends Item>(item: T, token: Item, id: string): T => ({
  ...item,
  id,
  name: "",
  attachedTo: token.id,
  locked: true,
  disableHit: true,
  disableAttachmentBehavior: ["ROTATION", "SCALE", "COPY", "LOCKED"],
  metadata: { [MARK_KEY]: token.id },
});

/** An X of two bars, around the middle. */
export function crossPoints(size: number, thick: number): { x: number; y: number }[] {
  const [a, h] = [size / 2, thick / 2];
  const plus = [
    [-h, -a],
    [h, -a],
    [h, -h],
    [a, -h],
    [a, h],
    [h, h],
    [h, a],
    [-h, a],
    [-h, h],
    [-a, h],
    [-a, -h],
    [-h, -h],
  ];
  const r = Math.SQRT1_2;
  return plus.map(([x, y]) => ({ x: (x - y) * r, y: (x + y) * r }));
}

function ringOn(token: Image, dpi: number): Mark {
  const b = boxOf(token, dpi);
  const k = dpi / 150;
  const size = Math.max(b.width, b.height) + 6 * k;
  const id = `${token.id}-dcs-turn`;
  const item = buildShape()
    .shapeType("CIRCLE")
    .width(size)
    .height(size)
    .position({ x: b.cx, y: b.cy })
    .fillColor(RING)
    .fillOpacity(0)
    .strokeColor(RING)
    .strokeOpacity(1)
    .strokeWidth(7 * k)
    .layer("ATTACHMENT")
    .zIndex(9_990)
    .build();
  return { id, look: `ring:${[b.cx, b.cy, size].map(Math.round).join()}`, item: fixed(item, token, id) };
}

function crossOn(token: Image, dpi: number): Mark {
  const b = boxOf(token, dpi);
  const size = Math.min(b.width, b.height);
  const id = `${token.id}-dcs-down`;
  const item = buildCurve()
    .points(crossPoints(size * 1.02, size * 0.11))
    .position({ x: b.cx, y: b.cy })
    .fillColor(CROSS)
    .fillOpacity(0.85)
    .strokeColor("#1b0b0b")
    .strokeOpacity(0.6)
    .strokeWidth(2 * (dpi / 150))
    .tension(0)
    .closed(true)
    .layer("ATTACHMENT")
    .zIndex(9_980)
    .build() as Curve;
  return { id, look: `cross:${[b.cx, b.cy, size].map(Math.round).join()}`, item: fixed(item, token, id) };
}

/** What belongs on this viewer's map now. */
export function marksFor(scene: { items: readonly Item[]; metadata: Record<string, unknown>; fight?: { started: boolean; turn?: string; combatants: readonly { id: string; tokenId?: string }[] } }, gm: boolean, dpi: number): Mark[] {
  const rules = readRules(scene.metadata);
  const out: Mark[] = [];
  const seen = (i: Item | undefined): i is Image => !!i && isImage(i) && (i.visible || gm);
  const { fight } = scene;
  if (rules.ring && fight?.started) {
    const at = fight.combatants.find((c) => c.id === fight.turn)?.tokenId;
    const token = at ? scene.items.find((i) => i.id === at) : undefined;
    if (seen(token)) out.push(ringOn(token, dpi));
  }
  if (rules.downs) {
    for (const i of scene.items) {
      const inst = i.layer === "CHARACTER" || i.layer === "MOUNT" ? readInstance(i) : undefined;
      // (A troll that gets up again isn't out of it)
      if (inst && inst.hp <= 0 && !inst.rises && seen(i)) out.push(crossOn(i, dpi));
    }
  }
  return out;
}

/** Background page: keeps them right. Returns a function that stops and removes them. */
export function startTurnMarks(isGm: () => boolean): () => void {
  let stopped = false;
  let open = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let work: Promise<unknown> = Promise.resolve();
  const drawn = new Map<string, string>();

  const clear = async () => {
    drawn.clear();
    const mine = await OBR.scene.local.getItems((i) => i.metadata[MARK_KEY] !== undefined);
    if (mine.length) await OBR.scene.local.deleteItems(mine.map((i) => i.id));
  };
  const draw = async () => {
    const scene = getSceneSnapshot();
    if (stopped || !open || !scene.loaded || !scene.ready) return;
    const want = new Map(marksFor(scene, isGm(), await OBR.scene.grid.getDpi()).map((m) => [m.id, m]));
    const off = [...drawn].filter(([id, look]) => want.get(id)?.look !== look).map(([id]) => id);
    const on = [...want.values()].filter((m) => drawn.get(m.id) !== m.look);
    if (off.length) {
      // (With its token gone, it may be gone already)
      const there = await OBR.scene.local.getItems((i) => off.includes(i.id));
      if (there.length) await OBR.scene.local.deleteItems(there.map((i) => i.id));
    }
    for (const id of off) drawn.delete(id);
    if (on.length) await OBR.scene.local.addItems(on.map((m) => m.item));
    for (const m of on) drawn.set(m.id, m.look);
  };
  const schedule = (ms = 60) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      work = work.then(draw).catch((err) => console.warn("Couldn't mark whose turn it is on the map", err));
    }, ms);
  };
  const stopScene = watchScene(
    async () => {
      // (What an earlier page of this tab left)
      await clear().catch(() => undefined);
      open = true;
      schedule();
    },
    () => {
      open = false;
      drawn.clear();
    },
  );
  const stopWatching = subscribeScene(() => schedule());
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    stopScene();
    stopWatching();
    void clear().catch(() => undefined);
  };
}
