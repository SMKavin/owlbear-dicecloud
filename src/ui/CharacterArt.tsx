/**
 * A character's art, chosen by its player: a full picture for the sheet,
 * and a token picture. Kept in the player's browser (only links, never the
 * pictures themselves); the GM gets the picture's link with the party list.
 * "Place my token" puts a linked token on the map where the player clicks.
 */
import { useEffect, useState } from "react";
import OBR from "@owlbear-rodeo/sdk";
import { useApp } from "./context";
import { Dialog } from "./components";
import { Icon } from "./Icon";
import { inOwlbear } from "../obr/env";
import { postFrameMessage } from "../obr/frames";
import { extensionPath, readLink } from "../obr/ids";
import { linkedTokens } from "../obr/tokens";
import { readJSON, writeJSON } from "../storage";
import type { CharacterStore } from "../sheet/store";

export interface ArtImage {
  url: string;
  width?: number;
  height?: number;
  mime?: string;
}

export interface CharacterArt {
  portrait?: ArtImage;
  token?: ArtImage;
  /** Grid squares the token covers. */
  cells?: number;
}

const key = (id: string) => `art.${id}`;

export function loadArt(characterId: string): CharacterArt {
  return readJSON<CharacterArt>(key(characterId), {});
}

export function saveArt(characterId: string, art: CharacterArt) {
  writeJSON(key(characterId), art.portrait || art.token || art.cells ? art : undefined);
  window.dispatchEvent(new CustomEvent("dcs-art", { detail: characterId }));
}

export function useArt(characterId: string | undefined): [CharacterArt, (art: CharacterArt) => void] {
  const [art, setArt] = useState<CharacterArt>(() => (characterId ? loadArt(characterId) : {}));
  useEffect(() => {
    if (!characterId) return;
    setArt(loadArt(characterId));
    const read = () => setArt(loadArt(characterId));
    const onStorage = (e: StorageEvent) => {
      if (e.key === `dcs.${key(characterId)}`) read();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("dcs-art", read);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("dcs-art", read);
    };
  }, [characterId]);
  return [art, (a) => characterId && saveArt(characterId, a)];
}

/** The size of a picture at a link. */
function measure(url: string): Promise<ArtImage> {
  return new Promise((resolve, reject) => {
    const img = new window.Image();
    img.onload = () => resolve({ url, width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => reject(new Error("That link didn't open as a picture."));
    img.src = url;
  });
}

function mimeOf(url: string): string {
  const ext = url.split("?")[0].split(".").pop()?.toLowerCase();
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "webp") return "image/webp";
  if (ext === "gif") return "image/gif";
  if (ext === "svg") return "image/svg+xml";
  return "image/png";
}

/** Pick a picture from the player's Owlbear images. */
async function pickFromOwlbear(): Promise<ArtImage | undefined> {
  const [picked] = await OBR.assets.downloadImages(false, undefined, "CHARACTER");
  if (!picked) return undefined;
  return { url: picked.image.url, width: picked.image.width, height: picked.image.height, mime: picked.image.mime };
}

/** The picture a character's token uses: its token art, else its portrait, else DiceCloud's. */
export function tokenPicture(art: CharacterArt, fallback?: string): ArtImage | undefined {
  return art.token ?? art.portrait ?? (fallback ? { url: fallback } : undefined);
}

/** Put a linked token on the map: the background page makes the click-to-place tool. */
export async function placeToken(store: CharacterStore, player: { id: string; name: string }, art: CharacterArt): Promise<void> {
  const sheet = store.sheet;
  if (!sheet) throw new Error("The character hasn't loaded yet.");
  const pic = tokenPicture(art, sheet.picture) ?? { url: new URL(extensionPath("tokens/humanoid.png"), window.location.href).href };
  const image = pic.width && pic.height ? pic : await measure(pic.url);
  postFrameMessage({
    type: "place-token",
    link: { characterId: store.id, name: sheet.name, ownerId: player.id, ownerName: player.name },
    image: { url: image.url, width: image.width || 256, height: image.height || 256, mime: image.mime || mimeOf(image.url) },
    cells: art.cells ?? 1,
  });
}

/** Use the token picture on the character's tokens already on the map. */
async function applyToTokens(characterId: string, playerId: string, pic: ArtImage, cells: number): Promise<number> {
  const image = pic.width && pic.height ? pic : await measure(pic.url);
  const tokens = (await linkedTokens(characterId)).filter((t) => readLink(t.metadata)?.ownerId === playerId);
  if (!tokens.length) return 0;
  await OBR.scene.items.updateItems(
    tokens.map((t) => t.id),
    (drafts) => {
      for (const d of drafts) {
        if (d.type !== "IMAGE") continue;
        const img = d as typeof d & { image: { url: string; width: number; height: number; mime: string }; grid: { dpi: number; offset: { x: number; y: number } }; scale: { x: number; y: number } };
        const w = image.width || 256;
        const h = image.height || 256;
        img.image = { url: image.url, width: w, height: h, mime: image.mime || mimeOf(image.url) };
        img.grid = { dpi: Math.max(1, w / cells), offset: { x: w / 2, y: h / 2 } };
        img.scale = { x: Math.sign(img.scale.x || 1), y: Math.sign(img.scale.y || 1) };
      }
    },
  );
  return tokens.length;
}

function LinkInput({ onPick }: { onPick: (url: string) => void }) {
  const [text, setText] = useState("");
  return (
    <form
      className="art-link"
      onSubmit={(e) => {
        e.preventDefault();
        const url = text.trim();
        if (/^https:\/\/\S+$/i.test(url)) {
          onPick(url);
          setText("");
        }
      }}
    >
      <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Or paste a picture's link (https://…)" aria-label="Picture link" />
      <button type="submit" disabled={!/^https:\/\/\S+$/i.test(text.trim())}>
        Use
      </button>
    </form>
  );
}

export function ArtDialog({ store, onClose }: { store: CharacterStore; onClose: () => void }) {
  const app = useApp();
  const [art, setArt] = useArt(store.id);
  const [busy, setBusy] = useState<string>();
  const sheet = store.sheet;
  const cells = art.cells ?? 1;
  const fail = (err: unknown) => app.showToast((err as Error)?.message || String(err), "error");
  const set = (patch: Partial<CharacterArt>) => setArt({ ...art, ...patch });
  const choose = async (which: "portrait" | "token") => {
    setBusy("Choose the picture in Owlbear's window…");
    try {
      const pic = await pickFromOwlbear();
      if (pic) set({ [which]: pic });
    } catch (err) {
      fail(err);
    } finally {
      setBusy(undefined);
    }
  };
  const fromLink = async (which: "portrait" | "token", url: string) => {
    setBusy("Opening the picture…");
    try {
      set({ [which]: { ...(await measure(url)), mime: mimeOf(url) } });
    } catch (err) {
      fail(err);
    } finally {
      setBusy(undefined);
    }
  };
  const token = tokenPicture(art, sheet?.picture);
  return (
    <Dialog title={`${sheet?.name ?? "Character"}'s art`} onClose={onClose} className="art-dialog">
      <section className="art-section">
        <h3>Character art</h3>
        <p className="hint small">A full picture of your character, shown at the top of your sheet (and to the GM).</p>
        <div className="art-preview portrait">{art.portrait ? <img src={art.portrait.url} alt="" /> : sheet?.picture ? <img src={sheet.picture} alt="" className="faded" /> : <span className="muted small">No picture yet</span>}</div>
        <div className="row gap wrap">
          {inOwlbear ? (
            <button type="button" onClick={() => void choose("portrait")} disabled={!!busy}>
              <Icon name="picture" size={14} /> From my Owlbear images
            </button>
          ) : null}
          {art.portrait ? (
            <button type="button" className="ghost" onClick={() => set({ portrait: undefined })}>
              Remove
            </button>
          ) : null}
        </div>
        <LinkInput onPick={(url) => void fromLink("portrait", url)} />
      </section>
      <section className="art-section">
        <h3>Token</h3>
        <div className="row gap">
          <div className="art-preview token">{token ? <img src={token.url} alt="" /> : <span className="muted small">None</span>}</div>
          <div className="art-token-side">
            <div className="row gap wrap">
              {inOwlbear ? (
                <button type="button" onClick={() => void choose("token")} disabled={!!busy}>
                  <Icon name="picture" size={14} /> From my Owlbear images
                </button>
              ) : null}
              {art.token ? (
                <button type="button" className="ghost" onClick={() => set({ token: undefined })}>
                  Same as the art
                </button>
              ) : null}
            </div>
            <label className="small">
              Size{" "}
              <select value={cells} onChange={(e) => set({ cells: Number(e.target.value) })} aria-label="Token size">
                <option value={0.5}>Tiny (half a square)</option>
                <option value={1}>Small or Medium (1 square)</option>
                <option value={2}>Large (2 × 2)</option>
                <option value={3}>Huge (3 × 3)</option>
                <option value={4}>Gargantuan (4 × 4)</option>
              </select>
            </label>
          </div>
        </div>
        <LinkInput onPick={(url) => void fromLink("token", url)} />
        <p className="hint small">To crop a picture into a round token with a border, right-click your token and choose “Token picture and size”.</p>
      </section>
      {inOwlbear ? (
        <div className="art-actions">
          <button
            type="button"
            className="primary"
            disabled={!sheet || !!busy}
            onClick={() =>
              void placeToken(store, app.player, art)
                .then(onClose)
                .catch(fail)
            }
          >
            <Icon name="place" size={14} /> Place my token on the map
          </button>
          <button
            type="button"
            disabled={!token || !!busy}
            onClick={() =>
              void applyToTokens(store.id, app.player.id, token!, cells)
                .then((n) => app.showToast(n ? `Updated ${n === 1 ? "your token" : `${n} tokens`}.` : "None of your tokens on this map is linked to this character yet."))
                .catch(fail)
            }
          >
            Use it on my tokens
          </button>
        </div>
      ) : null}
      {busy ? <p className="muted small">{busy}</p> : null}
    </Dialog>
  );
}

/** The character's art across the top of the sheet. */
export function ArtBanner({ store, onEdit }: { store: CharacterStore; onEdit?: () => void }) {
  const [art] = useArt(store.id);
  const [big, setBig] = useState(false);
  if (!art.portrait) return null;
  return (
    <>
      <div className="art-banner">
        <button type="button" className="art-banner-img" onClick={() => setBig(true)} title="See the whole picture">
          <img src={art.portrait.url} alt={`${store.sheet?.name ?? "Character"}'s art`} />
        </button>
        {onEdit ? (
          <button type="button" className="art-banner-edit icon-btn" onClick={onEdit} title="Change the art" aria-label="Change the art">
            <Icon name="edit" size={14} />
          </button>
        ) : null}
      </div>
      {big ? (
        <div className="art-lightbox" role="dialog" aria-label="Character art" onClick={() => setBig(false)}>
          <img src={art.portrait.url} alt="" />
        </div>
      ) : null}
    </>
  );
}
