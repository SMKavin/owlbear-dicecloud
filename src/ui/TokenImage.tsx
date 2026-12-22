/**
 * A token's picture: upload one (or use the character's DiceCloud picture),
 * crop it square or round with a border, pick its size on the grid, and
 * save it to Owlbear. Owlbear's extension API can't hand back a link to an
 * upload, so after uploading, Owlbear's image picker opens to choose it.
 */
import { PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import OBR, { Image, Item, buildImageUpload, isImage } from "@owlbear-rodeo/sdk";
import { useApp } from "./context";
import { Spinner } from "./components";
import { inOwlbear, whenReady } from "../obr/env";
import { pluginId, readLink } from "../obr/ids";
import { loadCharacters } from "../storage";
import { findPartyCharacter, getPartyMembers, onPartyChange, PartyMember } from "../obr/party";
import { loadArt } from "./CharacterArt";

const VIEW = 240;
const OUT = 512;
const SIZES = [0.5, 1, 2, 3, 4] as const;

export type Shape = "square" | "circle";

export interface Crop {
  /** Centre of the crop, as a fraction of the picture's width and height. */
  cx: number;
  cy: number;
  zoom: number;
}

/** The square of the picture a crop takes, in its pixels. */
export function cropRect(w: number, h: number, c: Crop): { sx: number; sy: number; side: number } {
  const side = Math.min(w, h) / Math.max(1, c.zoom);
  const sx = Math.min(Math.max(0, c.cx * w - side / 2), w - side);
  const sy = Math.min(Math.max(0, c.cy * h - side / 2), h - side);
  return { sx, sy, side };
}

/** Draw the cropped picture: square or round, with a border. */
export function drawToken(ctx: CanvasRenderingContext2D, size: number, img: CanvasImageSource & { width: number; height: number }, crop: Crop, shape: Shape, border: number, color: string) {
  const w = (img as HTMLImageElement).naturalWidth || img.width;
  const h = (img as HTMLImageElement).naturalHeight || img.height;
  const { sx, sy, side } = cropRect(w, h, crop);
  const lw = (border * size) / 256;
  ctx.clearRect(0, 0, size, size);
  ctx.save();
  if (shape === "circle") {
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
    ctx.clip();
  }
  ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
  ctx.restore();
  if (lw > 0) {
    ctx.lineWidth = lw;
    ctx.strokeStyle = color;
    if (shape === "circle") {
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, size / 2 - lw / 2, 0, Math.PI * 2);
      ctx.stroke();
    } else ctx.strokeRect(lw / 2, lw / 2, size - lw, size - lw);
  }
}

/** How many grid squares a token covers now. */
export function tokenCells(item: Image): number {
  const dpi = item.grid?.dpi || item.image.width;
  return Math.round(((item.image.width / dpi) * Math.abs(item.scale.x || 1)) * 2) / 2 || 1;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new window.Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("That picture couldn't be opened."));
    img.src = url;
  });
}

/** The DiceCloud picture of the character a token is linked to, if we know it. */
function useCharacterPicture(item: Item | undefined): { name?: string; url?: string } {
  const [members, setMembers] = useState<PartyMember[]>([]);
  useEffect(() => {
    if (!inOwlbear) return;
    void getPartyMembers().then(setMembers);
    return onPartyChange(setMembers);
  }, []);
  const link = item ? readLink(item.metadata) : undefined;
  if (!link) return {};
  // The picture the player chose, else DiceCloud's
  const own = loadArt(link.characterId).portrait?.url || loadCharacters().find((c) => c.id === link.characterId)?.picture;
  const party = findPartyCharacter(members, link.characterId, link.ownerId)?.character;
  return { name: link.name, url: own || party?.picture };
}

export function TokenImageView({ itemId }: { itemId: string }) {
  const app = useApp();
  const [item, setItem] = useState<Image>();
  const [missing, setMissing] = useState(false);
  const [img, setImg] = useState<HTMLImageElement>();
  const [crop, setCrop] = useState<Crop>({ cx: 0.5, cy: 0.5, zoom: 1 });
  const [shape, setShape] = useState<Shape>("circle");
  const [border, setBorder] = useState(4);
  const [color, setColor] = useState("#ffffff");
  const [cells, setCells] = useState<number>(1);
  const [busy, setBusy] = useState<string>();
  const view = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number; crop: Crop } | undefined>(undefined);
  const picture = useCharacterPicture(item);

  useEffect(() => {
    if (!inOwlbear || !itemId) return;
    let alive = true;
    void whenReady()
      .then(() => OBR.scene.items.getItems([itemId]))
      .then(([it]) => {
        if (!alive) return;
        if (!it || !isImage(it)) {
          setMissing(true);
          return;
        }
        setItem(it);
        setCells(tokenCells(it));
        setColor(app.player.color || "#ffffff");
      })
      .catch(() => alive && setMissing(true));
    return () => {
      alive = false;
    };
  }, [itemId, app.player.color]);

  useEffect(() => {
    const c = view.current;
    if (!c || !img) return;
    const ctx = c.getContext("2d");
    if (ctx) drawToken(ctx, VIEW, img, crop, shape, border, color);
  }, [img, crop, shape, border, color]);

  const close = () => (inOwlbear ? void OBR.popover.close(pluginId("token-image")).catch(() => undefined) : window.close());

  const fail = (err: unknown) => app.showToast((err as Error)?.message || String(err), "error");

  const openFile = async (file: File) => {
    if (!file.type.startsWith("image/")) return fail(new Error("Choose a picture (PNG, JPEG, WebP or GIF)."));
    if (file.size > 25_000_000) return fail(new Error("That picture is too big (25 MB at most)."));
    setImg(await loadImage(URL.createObjectURL(file)));
    setCrop({ cx: 0.5, cy: 0.5, zoom: 1 });
  };

  const openCharacterPicture = async () => {
    if (!picture.url) return;
    setBusy("Getting the picture…");
    try {
      const res = await fetch(picture.url, { mode: "cors" });
      if (!res.ok) throw new Error(`The picture's site said ${res.status}.`);
      const blob = await res.blob();
      if (!blob.type.startsWith("image/")) throw new Error("That link isn't a picture.");
      setImg(await loadImage(URL.createObjectURL(blob)));
      setCrop({ cx: 0.5, cy: 0.35, zoom: 1 });
    } catch (err) {
      fail(
        new Error(
          `The site with ${picture.name ?? "the character"}'s picture doesn't let other pages use it${(err as Error)?.message ? ` (${(err as Error).message})` : ""}. Save the picture and upload it instead.`,
        ),
      );
    } finally {
      setBusy(undefined);
    }
  };

  /** Use an image Owlbear already has, as this token's picture, at the chosen size. */
  const applyPicked = async (picked: { image: Image["image"] } | undefined) => {
    if (!picked || !item) return;
    const w = picked.image.width;
    const h = picked.image.height;
    await OBR.scene.items.updateItems<Image>([item.id], (drafts) => {
      for (const d of drafts) {
        d.image = { ...picked.image };
        d.grid = { dpi: Math.max(1, w / cells), offset: { x: w / 2, y: h / 2 } };
        d.scale = { x: Math.sign(d.scale.x || 1), y: Math.sign(d.scale.y || 1) };
      }
    });
    app.showToast("The token has its new picture.");
    close();
  };

  const pickFromOwlbear = async (search?: string) => {
    setBusy("Choose the picture in Owlbear's window…");
    try {
      const [picked] = await OBR.assets.downloadImages(false, search, "CHARACTER");
      await applyPicked(picked);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(undefined);
    }
  };

  const save = async () => {
    if (!img || !item) return;
    setBusy("Saving to your Owlbear images…");
    try {
      const canvas = document.createElement("canvas");
      canvas.width = OUT;
      canvas.height = OUT;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("This browser can't draw pictures.");
      drawToken(ctx, OUT, img, crop, shape, border, color);
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't make the picture."))), "image/png"));
      const name = `${item.name || "Token"} ${new Date().toISOString().slice(0, 16).replace("T", " ")}`;
      await OBR.assets.uploadImages([buildImageUpload(blob).name(name).dpi(OUT).build()], "CHARACTER");
      // Owlbear gives no link back: choose the upload in its picker
      await pickFromOwlbear(name);
    } catch (err) {
      setBusy(undefined);
      fail(err);
    }
  };

  const resizeOnly = async () => {
    if (!item) return;
    await OBR.scene.items.updateItems<Image>([item.id], (drafts) => {
      for (const d of drafts) {
        const factor = (cells * (d.grid.dpi || d.image.width)) / d.image.width;
        d.scale = { x: Math.sign(d.scale.x || 1) * factor, y: Math.sign(d.scale.y || 1) * factor };
      }
    });
    app.showToast(`The token now covers ${cells === 0.5 ? "half a square" : `${cells} × ${cells} squares`}.`);
  };

  const onDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    (e.target as HTMLCanvasElement).setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, crop };
  };
  const onMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    if (!d || !img) return;
    const { side } = cropRect(img.naturalWidth, img.naturalHeight, d.crop);
    const k = side / VIEW;
    setCrop({ ...d.crop, cx: d.crop.cx - ((e.clientX - d.x) * k) / img.naturalWidth, cy: d.crop.cy - ((e.clientY - d.y) * k) / img.naturalHeight });
  };
  const onUp = () => {
    if (drag.current && img) {
      // Keep the centre where the crop can actually be
      const { sx, sy, side } = cropRect(img.naturalWidth, img.naturalHeight, crop);
      setCrop({ ...crop, cx: (sx + side / 2) / img.naturalWidth, cy: (sy + side / 2) / img.naturalHeight });
    }
    drag.current = undefined;
  };

  if (missing) return <div className="popover-pad">That token isn't on the map any more.</div>;
  if (!item)
    return (
      <div className="center-pad">
        <Spinner />
      </div>
    );

  return (
    <div className="token-image popover-pad">
      <div className="dm-page-head">
        <h2>{item.name || "Token"}: picture</h2>
        <button type="button" className="ghost small" onClick={close}>
          Close
        </button>
      </div>
      {!img ? (
        <>
          <div className="ti-current">
            <img src={item.image.url} alt="" />
          </div>
          <div className="ti-sources">
            <label className="primary file-btn">
              Upload a picture…
              <input type="file" accept="image/*" aria-label="Upload a picture" onChange={(e) => e.target.files?.[0] && void openFile(e.target.files[0]).catch(fail)} />
            </label>
            {picture.url ? (
              <button type="button" disabled={!!busy} onClick={() => void openCharacterPicture()}>
                Use {picture.name ?? "the character"}'s picture
              </button>
            ) : null}
            <button type="button" className="ghost" disabled={!!busy} onClick={() => void pickFromOwlbear()}>
              Pick one of your Owlbear images
            </button>
          </div>
        </>
      ) : (
        <>
          <canvas
            ref={view}
            width={VIEW}
            height={VIEW}
            className="ti-canvas"
            aria-label="Drag to move the picture"
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            onWheel={(e) => setCrop((c) => ({ ...c, zoom: Math.min(6, Math.max(1, c.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1))) }))}
          />
          <label className="ti-row">
            Zoom
            <input type="range" min={1} max={6} step={0.05} value={crop.zoom} aria-label="Zoom" onChange={(e) => setCrop({ ...crop, zoom: Number(e.target.value) })} />
          </label>
          <div className="ti-row">
            <span className="segmented" role="group" aria-label="Shape">
              {(["circle", "square"] as const).map((s) => (
                <button key={s} type="button" className={shape === s ? "selected" : ""} onClick={() => setShape(s)}>
                  {s === "circle" ? "Round" : "Square"}
                </button>
              ))}
            </span>
            <label>
              Border
              <select value={border} onChange={(e) => setBorder(Number(e.target.value))} aria-label="Border">
                <option value={0}>none</option>
                <option value={4}>thin</option>
                <option value={8}>thick</option>
              </select>
            </label>
            {border ? <input type="color" value={color} onChange={(e) => setColor(e.target.value)} aria-label="Border colour" /> : null}
          </div>
        </>
      )}
      <label className="ti-row">
        Size on the map
        <select value={cells} onChange={(e) => setCells(Number(e.target.value))} aria-label="Size on the map">
          {SIZES.map((n) => (
            <option key={n} value={n}>
              {n === 0.5 ? "½ square (tiny)" : n === 1 ? "1 square (small, medium)" : `${n} × ${n} squares${n === 2 ? " (large)" : n === 3 ? " (huge)" : " (gargantuan)"}`}
            </option>
          ))}
        </select>
      </label>
      {busy ? <p className="hint">{busy}</p> : null}
      <div className="ti-actions">
        {img ? (
          <>
            <button type="button" className="ghost" onClick={() => setImg(undefined)}>
              Back
            </button>
            <button type="button" className="primary" disabled={!!busy} onClick={() => void save()}>
              Save and use it
            </button>
          </>
        ) : (
          <button type="button" disabled={!!busy || cells === tokenCells(item)} onClick={() => void resizeOnly().catch(fail)}>
            Just change the size
          </button>
        )}
      </div>
      {img ? <p className="muted small">The picture goes to your Owlbear images (that needs an Owlbear account), then Owlbear's picker opens: choose it there.</p> : null}
    </div>
  );
}
