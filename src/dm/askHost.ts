/**
 * What players' browsers ask of the GM's: put this spell on those creatures,
 * my character attacked, I rolled the save, my turn is over. An effect on
 * the player's own character is put there right away; on anybody else it
 * waits for the DM's yes (requests.ts). What its targets could save against,
 * or an attack could miss, waits until that's known (callStore.ts): the DM
 * rolls for the monsters, and each player for their own character.
 */
import OBR from "@owlbear-rodeo/sdk";
import { type Answer, type Asker, type AskWhat, type Cast, THE_GM, type Whose, answerAsks } from "../obr/ask";
import { type Call, callTitle, decidesAnything, leavesNothing, outcomeText, partsOf, toRoll } from "./calls";
import { addToCall, answerCall, changeCall, findCall, openCall, rollCall } from "./callStore";
import { notify } from "../obr/env";
import { concentrationSeen } from "../obr/casters";
import { type TokenLink, pluginId, readLink, readVitals } from "../obr/ids";
import { getPartyMembers, hasCharacter, readParty } from "../obr/party";
import { heldBy, sameEffect } from "../rules";
import { characterConcentration, findCombatant } from "./combat";
import { advanceTurn, did, endEffect, freeFrom, loadCombat, noteRoll, putBack, setReaction, settleTodo, tryToEnd, whoIs } from "./fightStore";
import { readInstance } from "./instances";
import { needsConcentration, putEffect, putText } from "./placing";
import { type Side, askTheDm, effectOf, isAsked, takeBackRequest } from "./requests";
import { loadDmSettings } from "./tokens";

/** Somebody's creature as the scene and the turn order here have it. What a message says of it counts only for somebody who's in neither. */
async function lookUp(who: Whose): Promise<{ link?: TokenLink; whose: Whose }> {
  const state = await loadCombat();
  const c = state && whoIs(state, who.token ? { token: who.token } : who);
  const token = who.token ?? c?.tokenId;
  const [item] = token && (await OBR.scene.isReady()) ? await OBR.scene.items.getItems([token]) : [];
  const link = readLink(item?.metadata);
  return { link, whose: { ...who, combatant: c?.id, token, character: link?.characterId ?? (item || c ? c?.characterId : who.character) } };
}

const hasIt = (p: { metadata: Record<string, unknown> } | undefined, character: string) => hasCharacter({ info: readParty(p?.metadata) }, character);

/** Whose a creature is: the asker's own (a token linked to them, or a character their browser says it has), another player's character, or the DM's to decide about. */
async function sideOf(asker: Asker, { link, whose: { character } }: { link?: TokenLink; whose: Whose }): Promise<Side> {
  if (link?.ownerId === asker.id) return "own";
  if (!character) return "dm";
  const players = await OBR.party.getPlayers();
  const gms = [await OBR.player.getId(), ...players.filter((p) => p.role === "GM").map((p) => p.id)];
  // Linked by the GM, who has a copy of the sheet: it's the character of the player who has it here
  if (link && !gms.includes(link.ownerId)) return "player";
  if (hasIt(players.find((p) => p.id === asker.id), character)) return "own";
  // (Somebody the DM has a sheet for, and no player: that's one of the DM's)
  return players.some((p) => p.role !== "GM" && hasIt(p, character)) ? "player" : "dm";
}

/** Whether this creature is the asker's own. */
async function belongsTo(asker: Asker, who: Whose | undefined): Promise<boolean> {
  return asker.role === "GM" || (!!who && (await sideOf(asker, await lookUp(who))) === "own");
}

const NOT_YOURS: Answer = { ok: false, text: "That character isn't yours." };

/** Whether somebody concentrates on this right now. */
async function holds(who: Whose, name: string): Promise<boolean> {
  const state = await loadCombat();
  const c = state && whoIs(state, who);
  const items = (await OBR.scene.isReady()) ? await OBR.scene.items.getItems() : [];
  const item = items.find((i) => i.id === (who.token ?? c?.tokenId));
  const monster = item && readInstance(item);
  const on = monster ? monster.concentration : c ? characterConcentration(c, readVitals(item?.metadata)) : who.character ? concentrationSeen(who.character, items, await getPartyMembers())?.on : undefined;
  return !!on && sameEffect(on, heldBy(name));
}

async function castFor(asker: Asker, cast: Cast): Promise<Answer> {
  if (!Array.isArray(cast?.targets) || !cast.targets.length || typeof cast.name !== "string") return { ok: false, text: "Nobody to put it on." };
  const theirs = !!cast.source && (await belongsTo(asker, cast.source));
  const on = await Promise.all(cast.targets.map(lookUp));
  const sides = asker.role === "GM" ? [] : await Promise.all(on.map((t) => sideOf(asker, t)));
  // What's on their own character is theirs to note, whoever it's from: nobody rolls for that any more
  const own = asker.role !== "GM" && sides.every((s) => s === "own");
  if (!theirs && !own && asker.role !== "GM") return cast.source ? NOT_YOURS : { ok: false, text: "Say which of your characters it's from." };
  // What only the DM knows of is the DM's to add
  const clean: Cast = { ...cast, secret: undefined, targets: on.map((t) => t.whose) };
  // It hangs on somebody else's concentration only if they do concentrate on it
  if (cast.source && !theirs && needsConcentration(clean) && !(await holds(cast.source, clean.name))) clean.conc = false;
  if (asker.role === "GM") return resolveCast(clean);
  if (own && !clean.fresh && !clean.dealt) {
    const put = await putEffect(clean);
    return { ok: put.on.length > 0, text: putText(clean, put) };
  }
  const player = { id: asker.id, name: asker.name };
  const parts = partsOf(clean);
  // Nothing to roll: on the asker's own it's on at once, for the others the DM is asked
  if (!decidesAnything(parts) && !leavesNothing(clean)) {
    const { playerEffects } = await loadDmSettings();
    const later = clean.targets.filter((_, i) => isAsked(playerEffects, sides[i]));
    if (later.length) {
      const now = clean.targets.filter((t) => !later.includes(t));
      const put = now.length ? await resolveCast({ ...clean, targets: now }, player) : undefined;
      const asked = await askTheDm({ ...clean, targets: later }, parts, player, !!put?.ok);
      return { ...asked, text: [put?.text, asked.text].filter(Boolean).join(" ") };
    }
  }
  return resolveCast(clean, player);
}

/**
 * A spell or a feature on these creatures: straight on them, or once it's
 * known who it got. `player`: who cast it, if it wasn't the DM.
 */
export async function resolveCast(cast: Cast, player?: { id: string; name: string }): Promise<Answer> {
  const parts = partsOf(cast);
  if (!decidesAnything(parts) && !parts.harm) {
    const put = await putEffect(cast);
    return { ok: put.on.length > 0, text: putText(cast, put) };
  }
  const title = callTitle(cast);
  const call = await openCall({
    ...parts,
    title,
    source: cast.source,
    player,
    dc: cast.dc,
    cast: leavesNothing(cast) ? undefined : effectOf(cast),
    secret: cast.secret,
    targets: cast.targets,
    quiet: !!player || undefined,
  });
  const { monsterSaves, tellPlayers } = await loadDmSettings();
  if (call.done) return { ok: true, about: call.id, text: player ? (tellPlayers ? outcomeText(call) : undefined) ?? "The GM has it." : call.done.lines.join(" ") };
  if (player) await changeCall(call.id, { quiet: undefined });
  const open = toRoll(call);
  const contest = !!call.asked?.or;
  const theirs = open.filter(({ w }) => !w.player).map(({ w }) => w.whose.name ?? "it");
  const players = open.filter(({ w }) => !!w.player).map(({ w }) => w.whose.name ?? "it");
  if (player) {
    const who = cast.source?.name ?? player.name;
    if (monsterSaves !== "caster" || !theirs.length) void notify(waitingText(call, who), "INFO");
    const text = !open.length ? "The GM sees how it goes." : [theirs.length ? (monsterSaves === "caster" ? `${listed(theirs)} ${theirs.length > 1 ? "have" : "has"} to save.` : `The GM rolls ${contest ? "" : theirs.length > 1 ? "the saves " : "the save "}for ${listed(theirs)}.`) : "", players.length ? `${listed(players)} ${contest ? (players.length > 1 ? "roll their own" : "rolls against it") : players.length > 1 ? "roll their own saves" : "rolls the save"}.` : ""].filter(Boolean).join(" ");
    return { ok: true, waits: true, text, about: call.id, call: monsterSaves === "caster" && theirs.length ? call.id : undefined };
  }
  return { ok: true, waits: true, call: call.id, about: call.id, text: "" };
}

const listed = (names: readonly string[]) => {
  const all = [...new Set(names)];
  return all.length < 2 ? (all[0] ?? "") : `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}`;
};

/** What the DM is told when a player's spell or attack waits for them. */
function waitingText(call: Call, who: string): string {
  const names = listed(call.who.map((w) => w.whose.name ?? "someone"));
  const mine = toRoll(call).filter(({ w }) => !w.player);
  const what = mine.length ? (call.asked?.or ? "Roll against it" : `Roll the save${mine.length > 1 ? "s" : ""}`) : call.attack ? "See if it hit" : call.pool ? "See who it reaches" : "See how it goes";
  return `${who}: ${call.title} on ${names}. ${what} on the turn order page.`;
}

/** Who ended which effect, so they can put it back. */
const endedBy = new Map<string, string>();

async function handle(what: AskWhat, asker: Asker): Promise<Answer | undefined> {
  switch (what.op) {
    case "cast":
      return castFor(asker, what.cast);
    case "end": {
      const state = await loadCombat();
      const e = state?.effects.find((x) => x.id === what.effect);
      if (!state || !e) return { ok: true };
      const c = what.who && whoIs(state, what.who);
      const on = !!c && e.targets.includes(c.id);
      const cast = !!e.source && (await belongsTo(asker, { combatant: e.source }));
      if (!cast && !(on && (await belongsTo(asker, what.who)))) return NOT_YOURS;
      // Somebody else's spell on several: only the asker's own character is let off
      if (on && e.targets.length > 1 && !(cast && what.all !== false)) await freeFrom(e.id, c.id, "removed");
      else await endEffect(e.id, what.undone);
      endedBy.set(e.id, asker.id);
      return { ok: true };
    }
    case "unask":
      return (await takeBackRequest(what.call, asker.id)) ? { ok: true } : { ok: false, text: "The GM has decided already." };
    case "back": {
      if (endedBy.get(what.effect) !== asker.id) return { ok: false, text: "That's too long ago to put back." };
      endedBy.delete(what.effect);
      await putBack(what.effect);
      return { ok: true };
    }
    case "did": {
      if (!(await belongsTo(asker, what.who))) return NOT_YOURS;
      const ended = await did(what.who, what.what ?? [], what.used ?? []);
      return { ok: true, text: ended.join(", ") || undefined };
    }
    case "rolled": {
      if (!(await belongsTo(asker, { character: what.character }))) return NOT_YOURS;
      const r = await answerCall(what.call, what.character, { total: what.total, ok: what.ok, secret: what.secret }, asker.role === "GM" ? undefined : asker.id);
      if (!r) return { ok: false, text: "That isn't asked any more." };
      return { ok: true, waits: r.ok === undefined || undefined, text: r.ok === undefined ? "The GM has it." : undefined };
    }
    case "more": {
      const c = await addToCall(what.call, { toHit: what.toHit, dealt: what.dealt, title: what.title }, asker.role === "GM" ? undefined : asker.id);
      if (!c) return { ok: false, text: "That's too long ago." };
      return { ok: true, about: c.id, text: c.done && (await loadDmSettings()).tellPlayers && c.who.length ? outcomeText(c) : undefined };
    }
    case "rollfor": {
      const call = await findCall(what.call);
      if (!call || call.done) return { ok: false, text: "That's settled already." };
      if (asker.role !== "GM" && (call.player?.id !== asker.id || (await loadDmSettings()).monsterSaves !== "caster")) return { ok: false, text: "The GM rolls for them." };
      const rolled = await rollCall(what.call);
      if (!rolled.length) return { ok: false, text: "There's nothing left to roll." };
      const of = (ok: boolean) => listed(rolled.filter((w) => !!w.ok === ok).map((w) => w.whose.name ?? "it"));
      return { ok: true, text: [of(false) ? `${of(false)} failed.` : "", of(true) ? `${of(true)} saved.` : ""].filter(Boolean).join(" ") };
    }
    case "saved": {
      if (!(await belongsTo(asker, what.who))) return NOT_YOURS;
      const state = await loadCombat();
      const c = state && whoIs(state, what.who);
      if (what.todo) {
        const t = state?.todo?.find((x) => x.id === what.todo);
        if (!t || t.who !== c?.id) return { ok: false, text: "That isn't due any more." };
        if (what.ok === undefined) {
          await noteRoll(what.todo, Number(what.total) || 0);
          return { ok: true, waits: true, text: "The GM says whether that's enough." };
        }
        const r = await settleTodo(what.todo, { ok: what.ok });
        return { ok: true, text: r?.notices.join(" ") || undefined };
      }
      if (!what.effect || !c || what.ok === undefined) return { ok: false };
      const r = await tryToEnd(what.effect, c.id, { ok: what.ok });
      return { ok: true, text: r?.notices.join(" ") || undefined };
    }
    case "reaction": {
      if (!(await belongsTo(asker, what.who))) return NOT_YOURS;
      if (!(await loadDmSettings()).reactions) return { ok: false, text: "The GM doesn't keep track of reactions." };
      await setReaction(what.who, !!what.used);
      return { ok: true };
    }
    case "endturn": {
      if (!(await belongsTo(asker, what.who))) return NOT_YOURS;
      if (!(await loadDmSettings()).endTurn) return { ok: false, text: "The GM goes on with the turns here." };
      const state = await loadCombat();
      const c = state && whoIs(state, what.who);
      if (!state?.started || !c || state.turn !== c.id) return { ok: false, text: "It isn't their turn any more." };
      const r = await advanceTurn();
      const next = r && findCombatant(r.state, r.state.turn);
      void notify([`${c.name}'s turn is over${next && next.id !== c.id ? `: ${next.name} is up` : ""}.`, ...(r?.notices ?? [])].join(" "), "INFO");
      return { ok: true };
    }
    default:
      return undefined;
  }
}

/** On a GM's own player metadata: this tab does what one GM's browser does for all. */
const HOST_KEY = pluginId("host");

/**
 * The GM's one runner tab answers what players ask. With two GMs here (or
 * one on two computers), it's the one whose connection comes first: a spell's
 * damage must not be dealt twice. Returns a function that stops it.
 */
export function hostAsks(): () => void {
  let me: string | undefined;
  let first = true;
  const look = (players: readonly { role: string; connectionId: string; metadata: Record<string, unknown> }[]) => {
    first = !players.some((p) => p.role === "GM" && p.metadata[HOST_KEY] && !!me && p.connectionId < me);
  };
  void (async () => {
    me = await OBR.player.getConnectionId();
    await OBR.player.setMetadata({ [HOST_KEY]: true });
    look(await OBR.party.getPlayers());
  })().catch(() => undefined);
  const stopParty = OBR.party.onChange(look);
  const stop = answerAsks(() => (first ? THE_GM : undefined), handle);
  return () => {
    stop();
    stopParty();
    void OBR.player.setMetadata({ [HOST_KEY]: undefined }).catch(() => undefined);
  };
}
