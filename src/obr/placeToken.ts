/**
 * "Place my token": the player's token follows the pointer over the map and
 * goes down where they click, already linked to their sheet. Runs in the
 * background page (which never closes), as a short-lived Owlbear tool that
 * goes away again once the token is down or the player presses Escape.
 */
import OBR, { buildImage, Image } from "@owlbear-rodeo/sdk";
import { LINK_KEY, TokenLink, extensionPath, pluginId } from "./ids";
import { notify } from "./env";

const TOOL = pluginId("place-tool");
const MODE = pluginId("place-mode");
const PREVIEW = pluginId("place-preview");

export interface PlaceRequest {
  link: TokenLink;
  image: { url: string; width: number; height: number; mime: string };
  /** Grid squares across. */
  cells: number;
}

let active: { cancel: () => Promise<void> } | undefined;

function build(req: PlaceRequest, position: { x: number; y: number }, id?: string): Image {
  const { width, height } = req.image;
  const b = buildImage({ ...req.image }, { dpi: Math.max(1, width / Math.max(0.5, req.cells)), offset: { x: width / 2, y: height / 2 } })
    .name(req.link.name)
    .plainText(req.link.name)
    .textItemType("LABEL")
    .layer("CHARACTER")
    .position(position);
  if (id) b.id(id);
  return b.build();
}

/** Start placing a token. Resolves once the tool is active. */
export async function startPlacing(req: PlaceRequest): Promise<void> {
  await active?.cancel();
  const previousTool = await OBR.tool.getActiveTool().catch(() => "rodeo.owlbear.tool/move");
  let done = false;
  let lastMove = 0;
  let pending: { x: number; y: number } | undefined;
  let moving = false;

  const cleanup = async () => {
    if (done) return;
    done = true;
    active = undefined;
    clearTimeout(timeout);
    await OBR.scene.local.deleteItems([PREVIEW]).catch(() => undefined);
    await OBR.tool.activateTool(previousTool && previousTool !== TOOL ? previousTool : "rodeo.owlbear.tool/move").catch(() => undefined);
    await OBR.tool.removeMode(MODE).catch(() => undefined);
    await OBR.tool.remove(TOOL).catch(() => undefined);
  };
  const timeout = setTimeout(() => void cleanup(), 120_000);
  active = { cancel: cleanup };

  const movePreview = async () => {
    if (moving) return;
    moving = true;
    try {
      while (pending && !done) {
        const p = pending;
        pending = undefined;
        await OBR.scene.local.updateItems([PREVIEW], (drafts) => {
          for (const d of drafts) {
            d.position = p;
            d.visible = true;
          }
        });
      }
    } catch {
      /* the preview went away */
    } finally {
      moving = false;
    }
  };

  await OBR.tool.create({
    id: TOOL,
    icons: [{ icon: extensionPath("icons/place.svg"), label: `Place ${req.link.name}` }],
    defaultMode: MODE,
  });
  await OBR.tool.createMode({
    id: MODE,
    icons: [{ icon: extensionPath("icons/place.svg"), label: `Place ${req.link.name}`, filter: { activeTools: [TOOL] } }],
    cursors: [{ cursor: "copy" }],
    preventDrag: { dragging: true },
    onToolMove(_ctx, event) {
      if (done) return;
      const now = performance.now();
      pending = event.pointerPosition;
      if (now - lastMove < 30) return;
      lastMove = now;
      void OBR.scene.grid
        .snapPosition(event.pointerPosition)
        .then((p) => {
          pending = p;
          return movePreview();
        })
        .catch(() => undefined);
    },
    async onToolClick(_ctx, event) {
      if (done) return false;
      const position = await OBR.scene.grid.snapPosition(event.pointerPosition);
      const token = build(req, position);
      token.metadata[LINK_KEY] = req.link;
      try {
        await OBR.scene.items.addItems([token]);
        void notify(`${req.link.name} is on the map.`);
      } catch {
        void notify("Owlbear didn't let you add a token here. Ask the GM to let players add tokens.", "ERROR");
      }
      await cleanup();
      return false;
    },
    onKeyDown(_ctx, event) {
      if (event.key === "Escape") {
        void cleanup();
        void notify("Token placing cancelled.");
      }
    },
    onDeactivate() {
      // Another tool was chosen: stop
      if (!done) void cleanup();
    },
  });
  // A see-through copy that follows the pointer
  const preview = build(req, { x: 0, y: 0 }, PREVIEW);
  preview.visible = false;
  preview.disableHit = true;
  preview.locked = true;
  await OBR.scene.local.addItems([{ ...preview, text: { ...preview.text, plainText: "" } } as Image]).catch(() => undefined);
  await OBR.tool.activateTool(TOOL);
  void notify(`Click on the map where ${req.link.name} goes. Escape cancels.`);
}
