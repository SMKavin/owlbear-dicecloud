/**
 * What GM Vault, another extension, leaves for others to see: the page it
 * linked to a token or a map, whether it's in the room, and its own window
 * that shows a page of Notion. Read from its code (2.2.0, MIT licence).
 */
import OBR, { type Item } from "@owlbear-rodeo/sdk";
import { webUrl } from "../dm/links";
import type { VaultPage } from "../dm/vault";
import { inOwlbear } from "./env";
import { pluginId } from "./ids";

const SITE = "https://owlbear-gm-vault.netlify.app/";
const LINK = "com.dmscreen";
/** It writes the player's name here as long as it's in the room. */
const PROFILE = `${LINK}/playerProfile`;

export const GM_VAULT_STORE = "https://extensions.owlbear.rodeo/gm-vault";
export const LOCATION_KEYS_STORE = "https://extensions.owlbear.rodeo/map-location-keys";

export interface PageLink {
  /** The page's id in the vault. */
  id?: string;
  /** Older links have the address itself, and a name. */
  url?: string;
  name?: string;
}

/** The page linked to a token or a map ("Link page" in GM Vault's menu). */
export function pageLink(item: Pick<Item, "metadata">): PageLink | undefined {
  const of = (key: string) => {
    const v = item.metadata[`${LINK}/${key}`];
    return typeof v === "string" && v.trim() ? v.trim() : undefined;
  };
  const link = { id: of("pageId"), url: webUrl(of("pageUrl")), name: of("pageName") };
  return link.id || link.url ? link : undefined;
}

/** The page behind a link: from the DM's file, or by the address that an older link has. */
export function linkedPage(link: PageLink, pages: readonly VaultPage[]): VaultPage | undefined {
  const page = pages.find((p) => (link.id ? p.id === link.id : p.url === link.url));
  return page ?? (link.url ? { id: link.url, name: link.name ?? "Linked page", path: [], url: link.url } : undefined);
}

/** Tell whether GM Vault is in the room, now and when that changes. */
export function onGmVault(listener: (there: boolean) => void): () => void {
  if (!inOwlbear) return () => undefined;
  void OBR.player
    .getMetadata()
    .then((m) => listener(PROFILE in m))
    .catch(() => undefined);
  return OBR.player.onChange((p) => listener(PROFILE in p.metadata));
}

/** GM Vault's own address for one page: it finds the DM's vault by itself. (It reads both parts decoded twice.) */
export function gmVaultUrl(page: Pick<VaultPage, "name" | "url" | "blockTypes">): string {
  const url = new URL("index.html", SITE);
  url.searchParams.set("modal", "true");
  url.searchParams.set("url", encodeURIComponent(page.url ?? ""));
  url.searchParams.set("name", encodeURIComponent(page.name));
  if (page.blockTypes?.length) url.searchParams.set("blockTypes", encodeURIComponent(JSON.stringify(page.blockTypes)));
  return url.toString();
}

/** Show a page that isn't in the DM's file in GM Vault's window, over the map. */
export async function openInGmVault(page: Pick<VaultPage, "name" | "url" | "blockTypes">): Promise<void> {
  await OBR.modal.open({ id: pluginId("gm-vault"), url: gmVaultUrl(page), width: 1200, height: 800 });
}
