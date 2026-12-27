/**
 * Whose a character's tokens are. A token's link names the player whose
 * browser looks after it: their sheet keeps its hit points, they hear that
 * it's their turn, and they roll for it. Linked by the DM, or by a player
 * who's back with another Owlbear login, it names somebody else. The DM's
 * browser may change every token and knows from the party info who has which
 * character, so it hands the link over to the player who has it.
 *
 * A player who isn't here keeps their token, and of two who have the same
 * character neither gets it by themselves: then the DM is asked (a call with
 * `whose`), and can change it on the Party page at any time.
 */
import OBR, { type Item } from "@owlbear-rodeo/sdk";
import { inOwlbear, notify, whenReady } from "../obr/env";
import { LINK_KEY, type TokenLink, readLink, readVitals } from "../obr/ids";
import { leaveNote, newNoteId } from "../obr/inbox";
import { type PartyMember, getEveryone, hasCharacter } from "../obr/party";
import type { WhoseAsk } from "./calls";
import { askWhose } from "./callStore";
import { dmGet, dmSet, notifyDm } from "./store";
import { loadDmSettings } from "./tokens";

/** A player, by their Owlbear id. */
export type Player = Pick<PartyMember, "id" | "name">;

/** What the DM said about a character. It's kept in their browser. */
export interface Said {
  /** Whose it is. */
  keeper?: Player;
  /** Whose it isn't, after all: "from>to", by the players' ids. */
  not?: string[];
}

const KEY = "keepers";
export const loadSaid = async (): Promise<Record<string, Said>> => (await dmGet<Record<string, Said>>(KEY)) ?? {};

const player = ({ id, name }: Player): Player => ({ id, name });
const sameName = (a: string, b: string | undefined) => !!b?.trim() && a.trim().toLowerCase() === b.trim().toLowerCase();

/** Who a token goes to, or who the DM has to choose from. Undefined: it stays with whoever has it. */
export function whoseIs(link: TokenLink, everyone: readonly PartyMember[], said?: Said): { to: Player } | { ask: Player[] } | undefined {
  const has = (m: PartyMember) => hasCharacter(m, link.characterId);
  const now = everyone.find((m) => m.id === link.ownerId);
  if (said?.keeper) {
    const theirs = everyone.find((m) => m.id === said.keeper!.id);
    if (theirs && has(theirs)) return theirs.id === link.ownerId ? undefined : { to: player(theirs) };
    // It waits for them
    if (!theirs && now?.role === "GM") return undefined;
  }
  const have = everyone.filter((m) => m.role !== "GM" && has(m));
  // (A player's browser takes a moment to say what they have)
  if (have.some((m) => m.id === link.ownerId) || (now && now.role !== "GM" && !now.info)) return undefined;
  const could = have.filter((m) => !said?.not?.includes(`${link.ownerId}>${m.id}`));
  // The DM linked it for them, or it's the same player with another login
  const surely = now ? (now.role === "GM" ? could : []) : could.filter((m) => sameName(m.name, link.ownerName));
  if (surely.length === 1) return { to: player(surely[0]) };
  return could.length ? { ask: (surely.length ? surely : could).map(player) } : undefined;
}

/** For the Party page: whose sheet a character's tokens go by (`away`: they aren't here), and who else has it. Undefined: there's nothing to choose. */
export function choiceOf(character: string, links: readonly TokenLink[], everyone: readonly PartyMember[], said?: Said): { now?: Player; away?: boolean; could: Player[] } | undefined {
  const have = everyone.filter((m) => hasCharacter(m, character)).sort((a, b) => Number(a.role === "GM") - Number(b.role === "GM"));
  const [link] = links;
  const id = link?.ownerId ?? said?.keeper?.id;
  const here = everyone.find((m) => m.id === id);
  const now = here ? player(here) : link ? { id: link.ownerId, name: link.ownerName ?? "" } : said?.keeper;
  const strange = !!now && !have.some((m) => m.id === now.id);
  // A copy of the DM's own is no question as long as no token is about it
  if (!have.length || !(strange || (have.length > 1 && (now || have.filter((m) => m.role !== "GM").length > 1)))) return undefined;
  return { now, away: (!!now && !here) || undefined, could: have.map(player) };
}

/** Make this the player whose token it is. On an Owlbear draft. */
function giveTo(metadata: Record<string, unknown>, to: Player) {
  const link = readLink(metadata);
  if (!link || link.ownerId === to.id) return;
  metadata[LINK_KEY] = { ...link, ownerId: to.id, ownerName: to.name };
  // Their sheet writes its own numbers there. What was on it so far is for that sheet to look at first
  const v = readVitals(metadata);
  if (v) leaveNote(metadata, { id: newNoteId(), t: Date.now(), had: { fx: v.fx, conc: v.conc ? { name: v.conc, at: v.concAt } : undefined } });
}

/** Give tokens to players, unless somebody else has changed their links meanwhile. Returns those it did. */
async function giveTokens(to: ReadonlyMap<string, { link: TokenLink; to: Player }>): Promise<{ link: TokenLink; to: Player }[]> {
  const done = new Map<string, { link: TokenLink; to: Player }>();
  if (!to.size) return [];
  await OBR.scene.items.updateItems([...to.keys()], (drafts) => {
    for (const d of drafts) {
      const change = to.get(d.id)!;
      const link = readLink(d.metadata);
      if (link?.characterId !== change.link.characterId || link.ownerId !== change.link.ownerId) continue;
      giveTo(d.metadata, change.to);
      done.set(link.characterId, change);
    }
  });
  return [...done.values()];
}

const names = (list: readonly string[]) => (list.length < 2 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`);

/** Look at the tokens on the map: whoever has their characters gets them, and where nobody can tell, the DM is asked. */
export async function handOver(items: readonly Item[]): Promise<void> {
  const links = items.flatMap((i) => readLink(i.metadata) ?? []);
  const on = links.length > 0 && (await loadDmSettings()).handOver;
  const [everyone, said] = on ? await Promise.all([getEveryone(), loadSaid()]) : [[], {}];
  const to = new Map<string, { link: TokenLink; to: Player }>();
  const asks = new Map<string, WhoseAsk>();
  for (const i of on ? items : []) {
    const link = readLink(i.metadata);
    const verdict = link && whoseIs(link, everyone, said[link.characterId]);
    if (!verdict) continue;
    if ("to" in verdict) to.set(i.id, { link, to: verdict.to });
    else if (!asks.has(link.characterId)) {
      const now = everyone.find((m) => m.id === link.ownerId);
      const from = { id: link.ownerId, name: now?.name ?? link.ownerName, is: now?.role === "GM" ? ("dm" as const) : now ? ("without" as const) : ("away" as const) };
      asks.set(link.characterId, { character: link.characterId, name: link.name, from, to: verdict.ask });
    }
  }
  await askWhose([...asks.values()]);
  const given = await giveTokens(to);
  if (!given.length) return;
  const which = given.length === 1 ? `${given[0].link.name}'s token goes by ${given[0].to.name}'s sheet now, because ${given[0].to.name} has that character.` : `These tokens go by their players' sheets now: ${names(given.map((g) => `${g.link.name} (${g.to.name})`))}.`;
  void notify(`${which} You can change that on the Party page.`, "INFO");
}

async function say(character: string, change: (said: Said) => Said) {
  const all = await loadSaid();
  await dmSet(KEY, { ...all, [character]: change(all[character] ?? {}) });
}

/** The DM says whose a character is: its tokens on the map go to them now, and so do those the DM links from then on. */
export async function sayWhose(character: string, to: Player): Promise<void> {
  // (What was a no may be asked again: things have changed)
  await say(character, () => ({ keeper: player(to) }));
  if (inOwlbear) {
    await whenReady();
    const items = (await OBR.scene.isReady().catch(() => false)) ? await OBR.scene.items.getItems((i) => readLink(i.metadata)?.characterId === character) : [];
    await giveTokens(new Map(items.map((i) => [i.id, { link: readLink(i.metadata)!, to }])));
  }
  await askWhose([], character);
  notifyDm("keepers");
}

/** ...or that it's none of those they were asked about. */
export async function sayNot({ character, from, to }: WhoseAsk): Promise<void> {
  await say(character, (said) => ({ ...said, not: [...new Set([...(said.not ?? []), ...to.map((m) => `${from.id}>${m.id}`)])] }));
  await askWhose([], character);
  notifyDm("keepers");
}
