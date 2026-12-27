/**
 * The buttons that open a page of the DM's vault: from the "Page:" line of
 * a place, and "Notes" on a token or a map that GM Vault linked a page to.
 */
import { type KeyPart, linksIn, pagesIn, plainWords } from "../../dm/keyText";
import { linkKind } from "../../dm/links";
import { PLACES_VIEW } from "../../dm/placesKept";
import { type VaultPage, findPage } from "../../dm/vault";
import { linkedPage, pageLink } from "../../obr/gmVault";
import { writeJSON } from "../../storage";
import { useApp } from "../context";
import { useScene } from "../dm/hooks";
import { Icon } from "../Icon";
import { showPage } from "../showPage";
import { openPage, useVault } from "./vaultStore";
import "./places.css";

/** The view of Places where the vault's file is loaded. */
export function showVault() {
  writeJSON(PLACES_VIEW, { at: "vault", asked: Date.now() });
  void showPage("places");
}

/** Beside a page that GM Vault's window shows: the way to it when that window stays empty. */
function NewTab({ page, short, className }: { page?: VaultPage; short?: boolean; className?: string }) {
  if (!page?.url || linkKind(page.url) !== "tab") return null;
  return (
    <a className={className ?? "pl-page-tab"} href={page.url} target="_blank" rel="noopener noreferrer" title="Opens the page in a new tab: for when GM Vault's window stays empty" aria-label={`Open ${page.name} in a new tab`}>
      {short ? "↗" : "New tab ↗"}
    </a>
  );
}

export function PageButton({ page, children }: { page: VaultPage; children?: string }) {
  const app = useApp();
  return (
    <span className="pl-page">
      <button type="button" className="small" title={[...page.path, page.name].join(" / ")} onClick={() => void openPage(page).catch((err) => app.showToast(`Couldn't open it: ${(err as Error)?.message || err}`, "error"))}>
        <Icon name="sheet" size={14} /> {children ?? page.name}
      </button>
      <NewTab page={page} />
    </span>
  );
}

/** The "Page:" line of a place. */
export function PagesOf({ part, onVault }: { part: KeyPart; onVault: () => void }) {
  const { pages, vault, ready } = useVault();
  const links = linksIn(part.text);
  const whole = findPage(pages, plainWords(part.text));
  const wanted: { name: string; page?: VaultPage }[] = links.length
    ? links.map((l) => ({ name: l.name, page: { id: l.url, name: l.name || "Page", path: [], url: l.url } }))
    : whole
      ? [{ name: whole.name, page: whole }]
      : pagesIn(part.text).map((name) => ({ name, page: findPage(pages, name) }));
  if (!ready || !wanted.length) return null;
  const missing = wanted.filter((w) => !w.page);
  return (
    <div className="pl-pages">
      {wanted.map((w, i) => (w.page ? <PageButton key={i} page={w.page} /> : null))}
      {missing.length ? (
        <span className="small muted">
          <Icon name="sheet" size={13} /> {missing.map((w) => w.name).join(", ")}:{" "}
          <button type="button" className="link-btn small" onClick={onVault}>
            {vault ? "not among the pages you've loaded" : "load GM Vault's file to open it"}
          </button>
        </span>
      ) : null}
    </div>
  );
}

/** "Notes" for a token that GM Vault linked a page to. Nothing for the others. */
export function NotesButton({ tokenId, className }: { tokenId?: string; className?: string }) {
  const app = useApp();
  const { items } = useScene();
  const { pages, ready } = useVault();
  const item = tokenId ? items.find((i) => i.id === tokenId) : undefined;
  const link = item && pageLink(item);
  if (!link || !ready) return null;
  const page = linkedPage(link, pages);
  return (
    <span className="notes-btn">
      <button
        type="button"
        className={className}
        title={page ? `Open “${page.name}”` : "GM Vault linked a page to it. Load GM Vault's file in Places to open it from here"}
        onClick={() => {
          if (page) void openPage(page).catch((err) => app.showToast(`Couldn't open it: ${(err as Error)?.message || err}`, "error"));
          else showVault();
        }}
      >
        <Icon name="sheet" size={12} /> Notes
      </button>
      <NewTab page={page} short className={`${className ?? ""} notes-tab`} />
    </span>
  );
}

/** The pages linked to the open maps, for the top of Places. */
export function MapNotes({ onVault }: { onVault: () => void }) {
  const { items } = useScene();
  const { pages, ready } = useVault();
  if (!ready) return null;
  const links = items.filter((i) => i.layer === "MAP").flatMap((i) => pageLink(i) ?? []);
  if (!links.length) return null;
  const found = new Map(links.map((l) => linkedPage(l, pages)).flatMap((p) => (p ? [[p.id, p] as const] : [])));
  return (
    <div className="pl-pages pl-map-notes">
      <span className="small muted">This map's notes:</span>
      {[...found.values()].map((p) => (
        <PageButton key={p.id} page={p} />
      ))}
      {!found.size ? (
        <button type="button" className="link-btn small" onClick={onVault}>
          load GM Vault's file to open them
        </button>
      ) : null}
    </div>
  );
}
