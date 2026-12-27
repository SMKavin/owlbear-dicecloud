/**
 * Putting location keys on the map, a click for each: the next number
 * follows the pointer, see-through, and stays where the DM clicks; then
 * comes the one after it. A small bar over the map says which one it is and
 * can skip one or go back. Runs in the background page, as an Owlbear tool
 * that's there only as long as it takes: the window it was started from
 * closes meanwhile, so the whole map can be reached.
 */
import OBR, { type Text, type TextStyle, type Vector2 } from "@owlbear-rodeo/sdk";
import { placeLabel } from "../dm/keyText";
import { PASTED, PLACES_VIEW, PLACING, askForPlace, forgetDraft } from "../dm/placesKept";
import { dmDel } from "../dm/store";
import { writeJSON } from "../storage";
import { screenSize } from "../ui/panels";
import { showPage } from "../ui/showPage";
import { notify } from "./env";
import { extensionPath, pluginId } from "./ids";
import { type KeyContent, buildKey, keyStyle, middleAt } from "./placeItems";

const TOOL = pluginId("place-keys-tool");
const MODE = pluginId("place-keys-mode");
const PREVIEW = pluginId("place-keys-preview");
export const PLACING_BAR = pluginId("place-keys-bar");
/** Nobody clicked for this long: whoever started it has forgotten it. */
const FORGOTTEN_MS = 15 * 60_000;
/** Two clicks this close to each other, in time and on the map, are a double click: one number, not two. */
const DOUBLE_CLICK = { ms: 450, distance: 25 };

export interface PlacingRequest {
  keys: KeyContent[];
  /** Players don't see the numbers on the map. */
  hidden: boolean;
  /** It was written by hand, and its card opens when it's there. The others are from a pasted text. */
  written?: boolean;
}

export type PlacingStep = "back" | "skip" | "stop";

export interface PlacingState {
  number: string;
  title: string;
  /** How many of them are on the map, of how many. */
  placed: number;
  total: number;
  /** There's one before this to go back to. */
  back: boolean;
  /** It's on the map already, and gets another place. */
  again: boolean;
}

let active: { step: (s: PlacingStep) => void } | undefined;
/** It's being set up: a second press of the button (a double click) is the same start. */
let starting = false;
/** The last one has taken its tool and its bar away. */
let ended: Promise<void> = Promise.resolve();

/** The bar's buttons. */
export function placingStep(step: PlacingStep) {
  active?.step(step);
}

/** Nothing is being placed: also right after a reload, whatever was going on before it. */
export function forgetPlacing() {
  writeJSON(PLACING, null);
}

const many = (n: number) => (n === 1 ? "1 place" : `${n} places`);

export async function startPlacingKeys(req: PlacingRequest): Promise<void> {
  if (starting || !req.keys.length) return;
  starting = true;
  try {
    active?.step("stop");
    await ended;
    if (await OBR.scene.isReady()) await place(req);
  } finally {
    starting = false;
  }
}

async function place(req: PlacingRequest): Promise<void> {
  const style: Partial<TextStyle> = keyStyle(await OBR.scene.items.getItems((i) => i.type === "TEXT"));
  /** Each with its item on the map, once it's there. */
  const list = req.keys.map((key) => ({ key, id: undefined as string | undefined }));
  let at = 0;
  let done = false;
  /** Where the pointer is, until the see-through number has been moved there. */
  let pending: Vector2 | undefined;
  let moving = false;
  /** One change to the map after the other, however fast the clicks come. */
  let work: Promise<unknown> = Promise.resolve();
  let forgotten: ReturnType<typeof setTimeout> | undefined;

  const previousTool = await OBR.tool.getActiveTool().catch(() => "rodeo.owlbear.tool/move");
  const windowOpen = await OBR.action.isOpen().catch(() => false);

  const finish = (why: "done" | "stop" | "tool" | "scene") => {
    if (done) return;
    done = true;
    active = undefined;
    clearTimeout(forgotten);
    stopScene();
    ended = cleanUp(why).catch(() => undefined);
  };

  const cleanUp = async (why: "done" | "stop" | "tool" | "scene") => {
    await work.catch(() => undefined);
    await OBR.popover.close(PLACING_BAR).catch(() => undefined);
    await OBR.scene.local.deleteItems([PREVIEW]).catch(() => undefined);
    if (why !== "tool") await OBR.tool.activateTool(previousTool && previousTool !== TOOL ? previousTool : "rodeo.owlbear.tool/move").catch(() => undefined);
    await OBR.tool.removeMode(MODE).catch(() => undefined);
    await OBR.tool.remove(TOOL).catch(() => undefined);
    const placed = list.filter((k) => k.id);
    const left = list.length - placed.length;
    if (why === "scene") {
      forgetPlacing();
      if (left) void notify(`The scene changed before ${placed.length ? "all of them were" : left === 1 ? "it was" : "they were"} on the map. ${left === 1 ? "It's" : `The ${left} that are left are`} still in Places.`);
      return;
    }
    // Back to where it began: the place itself, the list, or what's left of the text
    if (req.written && placed[0]?.id) {
      forgetDraft("new");
      askForPlace(placed[0].id);
    } else if (!req.written && !left) {
      writeJSON(PLACES_VIEW, { at: "list" });
      await dmDel(PASTED).catch(() => undefined);
    }
    forgetPlacing();
    if (!req.written || !placed.length) void notify(!placed.length ? "Nothing was put on the map." : left ? `${many(placed.length)} on the map. ${left === 1 ? "One is" : `${left} are`} left: go on from Places whenever you like.` : `${many(placed.length)} on the map.`);
    if (windowOpen) await showPage("places");
  };

  const show = () => {
    clearTimeout(forgotten);
    forgotten = setTimeout(() => finish("stop"), FORGOTTEN_MS);
    const { key, id } = list[at];
    const label = placeLabel(key);
    writeJSON(PLACING, { number: label.number, title: label.title, placed: list.filter((k) => k.id).length, total: list.length, back: at > 0, again: !!id } satisfies PlacingState);
    void OBR.scene.local
      .updateItems([PREVIEW], (drafts) => {
        for (const d of drafts) (d as Text).text.richText = [{ type: "paragraph", children: [{ text: key.name }] }];
      })
      .catch(() => undefined);
  };

  const go = (to: number) => {
    at = Math.max(0, to);
    if (at >= list.length) finish("done");
    else show();
  };

  const put = (point: Vector2) => {
    const spot = list[at];
    const position = middleAt(spot.key.name, point, style);
    work = work.then(async () => {
      try {
        if (spot.id) {
          await OBR.scene.items.updateItems([spot.id], (drafts) => {
            for (const d of drafts) d.position = position;
          });
        } else {
          const item = buildKey(spot.key, position, { hidden: req.hidden, style });
          await OBR.scene.items.addItems([item]);
          spot.id = item.id;
          if (!done && at < list.length) show();
        }
      } catch (err) {
        void notify(`${spot.key.name} couldn't be put on the map: ${(err as Error)?.message || err}`, "ERROR");
      }
    });
    go(at + 1);
  };

  let clicked = { at: 0, x: 0, y: 0 };
  const twice = ({ x, y }: Vector2) => {
    const again = Date.now() - clicked.at < DOUBLE_CLICK.ms && Math.hypot(x - clicked.x, y - clicked.y) < DOUBLE_CLICK.distance;
    clicked = { at: Date.now(), x, y };
    return again;
  };

  const movePreview = async () => {
    if (moving) return;
    moving = true;
    try {
      while (pending && !done) {
        const p = pending;
        pending = undefined;
        await OBR.scene.local.updateItems([PREVIEW], (drafts) => {
          for (const d of drafts) {
            d.position = middleAt(list[Math.min(at, list.length - 1)].key.name, p, style);
            d.visible = true;
          }
        });
      }
    } catch {
      /* the see-through number went away */
    } finally {
      moving = false;
    }
  };

  const stopScene = OBR.scene.onReadyChange((ready) => {
    if (!ready) finish("scene");
  });
  active = {
    step(s) {
      if (done) return;
      if (s === "stop") finish("stop");
      else go(s === "back" ? at - 1 : at + 1);
    },
  };

  await OBR.tool.create({
    id: TOOL,
    icons: [{ icon: extensionPath("icons/place.svg"), label: "Put places on the map" }],
    defaultMode: MODE,
  });
  await OBR.tool.createMode({
    id: MODE,
    icons: [{ icon: extensionPath("icons/place.svg"), label: "Put places on the map", filter: { activeTools: [TOOL] } }],
    cursors: [{ cursor: "crosshair" }],
    onToolMove(_ctx, event) {
      if (done) return;
      pending = event.pointerPosition;
      void movePreview();
    },
    onToolClick(_ctx, event) {
      if (!done && at < list.length && !twice(event.pointerPosition)) put(event.pointerPosition);
      return false;
    },
    onKeyDown(_ctx, event) {
      if (event.key === "Escape") finish("stop");
      if (event.key === "Backspace" && at > 0) go(at - 1);
    },
    onDeactivate() {
      // Another tool was chosen: that's a stop too
      finish("tool");
    },
  });
  // A see-through copy, only in this browser, that follows the pointer
  const preview = buildKey(list[0].key, { x: 0, y: 0 }, { hidden: true, id: PREVIEW, style: { ...style, fillOpacity: 0.6, strokeOpacity: 0.6 } });
  preview.metadata = {};
  preview.disableHit = true;
  preview.locked = true;
  await OBR.scene.local.addItems([preview]).catch(() => undefined);
  await OBR.tool.activateTool(TOOL);
  show();
  const screen = await screenSize();
  const width = Math.min(440, screen.width - 32);
  if (done) return;
  await OBR.popover.open({
    id: PLACING_BAR,
    url: extensionPath("index.html?view=placing"),
    width,
    height: 58,
    anchorReference: "POSITION",
    anchorPosition: { left: Math.round((screen.width - width) / 2), top: 68 },
    anchorOrigin: { horizontal: "LEFT", vertical: "TOP" },
    transformOrigin: { horizontal: "LEFT", vertical: "TOP" },
    disableClickAway: true,
    hidePaper: true,
  });
  // Stopped while the bar was on its way
  if (done) return void OBR.popover.close(PLACING_BAR).catch(() => undefined);
  if (windowOpen) await OBR.action.close();
}
