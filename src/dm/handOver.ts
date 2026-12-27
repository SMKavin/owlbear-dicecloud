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
import { titleOf } from "../rules";
import { AT_ZERO } from "../sheet/store";
import type { WhoseAsk } from "./calls";
import { askWhose } from "./callStore";
import { appendFightLog } from "./fightLog";
import { loadCombat, whoIs } from "./fightStore";
import { dmGet, dmSet, notifyDm } from "./store";
import { loadDmSettings } from "./tokens";

/** A player, by their Owlbear id. */
export type Player = Pick<PartyMember, "id" | "name">;

/** What the DM said about a character. It's kept in their browser. */
export interface Said {
  /** Whose it is, and when that was said: another DM may have said something else since. */
  keeper?: Player;
  at?: number;
  /** Whose it isn't, after all: "from>to", by the players' ids. */
  not?: string[];
}

const KEY = "keepers";
export const loadSaid = async (): Promise<Record<string, Said>> => (await dmGet<Record<string, Said>>(KEY)) ?? {};

const player = ({ id, name }: Player): Player => ({ id, name });
const sameName = (a: string, b: string | undefined) => !!b?.trim() && a.trim().toLowerCase() === b.trim().toLowerCase();

/** Who a token goes to (`said`: when the DM said so), or who the DM has to choose from. Undefined: it stays with whoever has it. */
export function whoseIs(link: TokenLink, everyone: readonly PartyMember[], said?: Said): { to: Player; said?: number } | { ask: Player[] } | undefined {
  const has = (m: PartyMember) => hasCharacter(m, link.characterId);
  const now = everyone.find((m) => m.id === link.ownerId);
  const have = everyone.filter((m) => m.role !== "GM" && has(m));
  if (said?.keeper && (said.at ?? 0) >= (link.said ?? 0)) {
    // (By their name, if they're back with another login)
    const again = have.filter((m) => sameName(m.name, said.keeper!.name));
    const theirs = everyone.find((m) => m.id === said.keeper!.id) ?? (again.length === 1 ? again[0] : undefined);
    // (The DM may keep one without having its sheet)
    if (theirs && (has(theirs) || theirs.role === "GM")) return theirs.id === link.ownerId ? undefined : { to: player(theirs), said: said.at };
    // It waits for them
    if (!theirs && !again.length && now?.role === "GM") return undefined;
  }
  // (A player's browser takes a moment to say what they have)
  if (have.some((m) => m.id === link.ownerId) || (now && now.role !== "GM" && !now.info)) return undefined;
  const could = have.filter((m) => !said?.not?.includes(`${link.ownerId}>${m.id}`));
  // The DM linked it for them, or it's the same player with another login
  const surely = now ? (now.role === "GM" ? could : []) : could.filter((m) => sameName(m.name, link.ownerName));
  if (surely.length === 1) return { to: player(surely[0]) };
  return could.length ? { ask: (surely.length ? surely : could).map(player) } : undefined;
}

/** For the Party page: whose a character's tokens are (`away`: they aren't here), and who else has it. Undefined: there's nothing to choose. */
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

/** Whose a token is to be. `said`: when the DM said so, if they did. */
interface Change {
  link: TokenLink;
  to: Player;
  said?: number;
}

/** Another player's from now on, and what's different on it with that. */
interface Given extends Change {
  /** The hit points it had, by the sheet that kept them so far. */
  hp?: number;
  /** Effects without an end that were on it from another day. */
  old: string[];
}

/** What a token says of its character is from today's game for so long. */
const TODAY = 12 * 3600_000;

/** Make this the player whose token it is. On an Owlbear draft, of which nothing may be kept: it's gone afterwards. */
function giveTo(metadata: Record<string, unknown>, link: TokenLink, change: Change): Given {
  const { to, said = link.said } = change;
  metadata[LINK_KEY] = JSON.parse(JSON.stringify({ ...link, ownerId: to.id, ownerName: to.name, said })) as TokenLink;
  const v = readVitals(metadata);
  if (!v) return { ...change, old: [] };
  // Their sheet writes its own numbers there. What was on it so far is for that sheet to look at first: a spell from last month isn't on anybody now
  const today = Date.now() - v.updatedAt < TODAY;
  leaveNote(metadata, { id: newNoteId(), t: Date.now(), had: today ? { fx: v.fx, conc: v.conc ? { name: v.conc, at: v.concAt } : undefined } : {} });
  return { ...change, hp: v.hp, old: today ? [] : (v.fx ?? []).flatMap((e) => (e.left === undefined && !e.conc && e.id !== AT_ZERO ? [titleOf(e.name, e.pick)] : [])) };
}

/** Give tokens to players, unless somebody else has changed their links meanwhile. Returns those it did, each character once. */
async function giveTokens(to: ReadonlyMap<string, Change>): Promise<Given[]> {
  const done = new Map<string, Given>();
  if (!to.size) return [];
  await OBR.scene.items.updateItems([...to.keys()], (drafts) => {
    for (const d of drafts) {
      const change = to.get(d.id)!;
      const link = readLink(d.metadata);
      if (link?.characterId !== change.link.characterId || link.ownerId !== change.link.ownerId || link.ownerId === change.to.id) continue;
      done.set(link.characterId, giveTo(d.metadata, link, change));
    }
  });
  return [...done.values()];
}

const names = (list: readonly string[]) => (list.length < 2 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`);

/** Whose the tokens are now and what's different on them, for the DM. In a fight it's in the log as well. */
async function tell(given: readonly Given[], everyone: readonly PartyMember[], me?: string): Promise<string> {
  const hp = (g: Given) => {
    const now = everyone.find((m) => m.id === g.to.id)?.info?.characters.find((c) => c.id === g.link.characterId)?.hp;
    return now === undefined || g.hp === undefined || now === g.hp ? "" : `${now} instead of ${g.hp}`;
  };
  const said = (g: Given) => {
    const whose = g.to.id === me ? "is yours now, and your copy of the sheet" : `belongs to ${g.to.name} now, and ${g.to.name}'s sheet`;
    const old = g.old.length ? ` Not on it any more, from another day: ${names(g.old)}.` : "";
    return `${g.link.name}'s token ${whose} keeps its hit points${hp(g) ? `: ${hp(g)}` : ""}.${old}`;
  };
  const state = await loadCombat();
  const fighting = given.filter((g) => state && whoIs(state, { character: g.link.characterId }));
  if (state && fighting.length) await appendFightLog(state.id, state.round, fighting.map(said));
  if (given.length < 2) return given.map(said).join("");
  const old = given.flatMap((g) => (g.old.length ? [`${names(g.old)} (${g.link.name})`] : []));
  return `Tokens belong to their players now, and their sheets keep the hit points: ${names(given.map((g) => `${g.link.name} (${[g.to.name, hp(g)].filter(Boolean).join(", ")})`))}.${old.length ? ` Not on them any more, from another day: ${names(old)}.` : ""}`;
}

/** Look at the tokens on the map: whoever has their characters gets them, and where nobody can tell, the DM is asked. */
export async function handOver(items: readonly Item[]): Promise<void> {
  const links = items.flatMap((i) => readLink(i.metadata) ?? []);
  const on = links.length > 0 && (await loadDmSettings()).handOver;
  const [everyone, said] = on ? await Promise.all([getEveryone(), loadSaid()]) : [[], {}];
  const to = new Map<string, Change>();
  const asks = new Map<string, WhoseAsk>();
  for (const i of on ? items : []) {
    const link = readLink(i.metadata);
    const verdict = link && whoseIs(link, everyone, said[link.characterId]);
    if (!verdict) continue;
    if ("to" in verdict) to.set(i.id, { link, ...verdict });
    else if (!asks.has(link.characterId)) {
      const now = everyone.find((m) => m.id === link.ownerId);
      const from = { id: link.ownerId, name: now?.name ?? link.ownerName, is: now?.role === "GM" ? ("dm" as const) : now ? ("without" as const) : ("away" as const) };
      asks.set(link.characterId, { character: link.characterId, name: link.name, from, to: verdict.ask });
    }
  }
  await askWhose([...asks.values()]);
  const given = await giveTokens(to);
  if (given.length) void notify(`${await tell(given, everyone)} You can change that on the Party page.`, "INFO");
}

async function say(character: string, change: (said: Said) => Said) {
  const all = await loadSaid();
  await dmSet(KEY, { ...all, [character]: change(all[character] ?? {}) });
}

/** The DM says whose a character is: its tokens on the map go to them now, and so do those the DM links from then on. Returns what changed with that. */
export async function sayWhose(character: string, to: Player): Promise<string> {
  const at = Date.now();
  // (What was a no may be asked again: things have changed)
  await say(character, () => ({ keeper: player(to), at }));
  let text = "";
  if (inOwlbear) {
    await whenReady();
    const items = (await OBR.scene.isReady().catch(() => false)) ? await OBR.scene.items.getItems((i) => readLink(i.metadata)?.characterId === character) : [];
    const given = await giveTokens(new Map(items.map((i) => [i.id, { link: readLink(i.metadata)!, to, said: at }])));
    if (given.length) text = await tell(given, await getEveryone(), await OBR.player.getId());
  }
  await askWhose([], character);
  notifyDm("keepers");
  return text;
}

/** ...or that it's none of those they were asked about: it stays with whoever has it. */
export async function sayNot({ character, from, to }: WhoseAsk): Promise<void> {
  const mine = from.is === "dm" ? { keeper: { id: from.id, name: from.name ?? "" }, at: Date.now() } : {};
  await say(character, (said) => ({ ...said, ...mine, not: [...new Set([...(said.not ?? []), ...to.map((m) => `${from.id}>${m.id}`)])] }));
  await askWhose([], character);
  notifyDm("keepers");
}
