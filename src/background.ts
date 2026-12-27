/**
 * Background page: always running while the room is open.
 *  - keeps the table log: receives rolls and messages, shares history
 *  - adds the token context menu (link, open sheet, unlink)
 *  - keeps linked tokens' HP/AC in sync with the sheet, both ways
 *  - does what the turn order means for this player's characters, and what
 *    other browsers ask of their sheets (obr/myCharacters.ts)
 *  - publishes this player's characters so the GM can see their sheets
 */
import OBR, { Item } from "@owlbear-rodeo/sdk";
import { getPlayer, PlayerInfo, whenReady, notify } from "./obr/env";
import { publishCard, startTableLog } from "./obr/rollLog";
import { type FrameMessage, onFrameMessage } from "./obr/frames";
import { offerBackground } from "./obr/tab";
import { DiceEar, type OrphanedRoll, ResumedRoller, type RollTicket, makeRollKeeper } from "./obr/rollKeeper";
import { type RollAftermath, initiativeTotal, makeRoll, pickRoller } from "./obr/makeRoll";
import { getLive } from "./dicecloud/live";
import { NothingToDo } from "./engine/executor";
import type { RollCard } from "./engine/rollCard";
import { planRoll } from "./sheet/rollJobs";
import { LINK_KEY, pluginId, extensionPath, readLink } from "./obr/ids";
import { linkedTokens, unlinkTokens, writeInitiative } from "./obr/tokens";
import { alone } from "./obr/alone";
import { VitalsKeeper } from "./obr/vitals";
import { PartyCharacter, PartyInfo, publishParty } from "./obr/party";
import { startSheetSharing, startStateSharing } from "./obr/sheetShare";
import { loadAccount, loadCharacters, loadSettings, loadSnapshot, readJSON } from "./storage";
import { CharacterStore, Vitals } from "./sheet/store";
import type { LocalState } from "./sheet/state";
import { runWhileGm, setupCombatMenu, setupMonsterMenus } from "./dm/background";
import { MONSTER_KEY } from "./dm/instances";
import { type CombatState, fightView } from "./dm/combat";
import { answerAsks } from "./obr/ask";
import { type SheetNote, newNoteId } from "./obr/inbox";
import { lookAt } from "./obr/lookAt";
import { followMyCharacters, turnOf } from "./obr/myCharacters";
import { startTurnMarks } from "./obr/turnMarks";
import { conditionsByToken } from "./dm/conditionNames";
import { getSceneSnapshot, subscribeScene } from "./ui/sceneStore";
import { findDef } from "./rules";
import { situationOf } from "./sheet/onCharacter";
import { endAfter, endingsOf, followOf, putSelf, stoppedBy } from "./ui/effects/after";
import { openSheet, restorePanels } from "./ui/panels";
import { pageAsked } from "./ui/showPage";
import { BUILD, announceVersion, onNewerVersion } from "./obr/version";
import { watchLayer } from "./ui/dragLayer";
import { startRollPrompts } from "./obr/rollPrompt";
import { hearAsk, sentTo } from "./obr/playerAsks";
import { startTargetMenu } from "./obr/targetMenu";
import { setupEffectsMenu } from "./obr/effectsMenu";
import { startPlacing } from "./obr/placeToken";
import { watchScene } from "./obr/scene";

let player: PlayerInfo | undefined;

const stores = new Map<string, CharacterStore>();

async function storeFor(characterId: string): Promise<CharacterStore | undefined> {
  if (!loadCharacters().some((c) => c.id === characterId)) return undefined;
  let store = stores.get(characterId);
  if (!store) {
    store = new CharacterStore(characterId, { editable: true });
    stores.set(characterId, store);
    await store.load({ live: false });
  } else {
    // The sheet keeps getting newer copies while it's open
    await store.catchUp();
  }
  // Pick up logins and setting changes made in the sheet since
  const now = JSON.stringify([loadSettings(), loadAccount()]);
  if (setUp.get(characterId) !== now) {
    setUp.set(characterId, now);
    store.updateSettings(loadSettings());
    store.updateAccount(loadAccount());
  }
  return store;
}
/** The settings and login each store has. */
const setUp = new Map<string, string>();

function ownsLink(item: Item): boolean {
  const link = readLink(item.metadata);
  return !!link && !!player && link.ownerId === player.id;
}

async function setupContextMenu(me: PlayerInfo) {
  const linked = { key: ["metadata", LINK_KEY], value: undefined, operator: "!=" as const };
  const mine = { key: ["metadata", LINK_KEY, "ownerId"], value: me.id };

  // A token's picture and size: the GM's for any token, a player's for their own character's
  await OBR.contextMenu.create({
    id: pluginId("menu/token-image"),
    icons: [
      {
        icon: extensionPath("icons/picture.svg"),
        label: "Token picture and size",
        filter: { roles: ["GM"], every: [{ key: "layer", value: "CHARACTER", coordinator: "||" }, { key: "layer", value: "MOUNT" }], max: 1 },
      },
      {
        icon: extensionPath("icons/picture.svg"),
        label: "Token picture and size",
        filter: { roles: ["PLAYER"], every: [linked, mine], max: 1 },
      },
    ],
    onClick(context, elementId) {
      const item = context.items[0];
      if (!item) return;
      void OBR.popover.open({
        id: pluginId("token-image"),
        url: extensionPath(`index.html?view=token-image&item=${encodeURIComponent(item.id)}`),
        height: 620,
        width: 300,
        anchorElementId: elementId,
      });
    },
  });

  await OBR.contextMenu.create({
    id: pluginId("menu/link"),
    icons: [
      {
        icon: extensionPath("icons/link.svg"),
        label: "Link DiceCloud character",
        filter: {
          every: [
            { key: "layer", value: "CHARACTER" },
            { key: ["metadata", LINK_KEY], value: undefined },
            // A monster's token gets its stat block, not a character
            { key: ["metadata", MONSTER_KEY], value: undefined },
          ],
          max: 1,
        },
      },
    ],
    onClick(context, elementId) {
      const item = context.items[0];
      if (!item) return;
      void OBR.popover.open({
        id: pluginId("link-popover"),
        url: extensionPath(`index.html?view=link&item=${encodeURIComponent(item.id)}`),
        width: 320,
        height: 380,
        anchorElementId: elementId,
      });
    },
  });

  // The GM can open any linked token's sheet; players only their own
  await OBR.contextMenu.create({
    id: pluginId("menu/open"),
    icons: [
      {
        icon: extensionPath("icons/sheet.svg"),
        label: "Open DiceCloud sheet",
        filter: { roles: ["GM"], every: [linked], max: 1 },
      },
      {
        icon: extensionPath("icons/sheet.svg"),
        label: "Open DiceCloud sheet",
        filter: { roles: ["PLAYER"], every: [linked, mine], max: 1 },
      },
    ],
    onClick(context) {
      const item = context.items[0];
      const link = item && readLink(item.metadata);
      if (!link) return;
      void openSheet({ characterId: link.characterId, itemId: item.id, ownerId: link.ownerId });
    },
  });

  await OBR.contextMenu.create({
    id: pluginId("menu/unlink"),
    icons: [
      {
        icon: extensionPath("icons/unlink.svg"),
        label: "Unlink DiceCloud character",
        filter: { roles: ["GM"], every: [linked], max: 1 },
      },
      {
        icon: extensionPath("icons/unlink.svg"),
        label: "Unlink DiceCloud character",
        filter: { roles: ["PLAYER"], every: [linked, mine], max: 1 },
      },
    ],
    async onClick(context) {
      const item = context.items[0];
      if (!item) return;
      try {
        await unlinkTokens([item.id]);
        void notify("Token unlinked from its DiceCloud character");
      } catch {
        void notify("You don't have permission to change that token", "ERROR");
      }
    },
  });
}

// ---------------------------------------------------------------------------
// Party info for the GM
// ---------------------------------------------------------------------------

/** Latest HP/AC of each of this player's characters. */
const vitalsCache = new Map<string, Vitals>();
let partyTimer: ReturnType<typeof setTimeout> | undefined;

function schedulePartyPublish(delay = 700) {
  if (partyTimer) clearTimeout(partyTimer);
  partyTimer = setTimeout(() => {
    partyTimer = undefined;
    void publishPartyNow();
  }, delay);
}

async function publishPartyNow() {
  const characters: PartyCharacter[] = [];
  const all = loadCharacters();
  for (const c of all.slice(0, 8)) {
    const state = readJSON<Partial<LocalState>>(`state.${c.id}`, {});
    let vitals = vitalsCache.get(c.id);
    if (!vitals) {
      const store = await storeFor(c.id);
      vitals = store?.sheet ? store.vitals() : undefined;
      if (vitals) vitalsCache.set(c.id, vitals);
    }
    const snap = await loadSnapshot(c.id);
    characters.push({
      id: c.id,
      name: c.name,
      summary: c.summary,
      // The art the player chose for the sheet, else DiceCloud's picture
      picture: readJSON<{ portrait?: { url?: string } }>(`art.${c.id}`, {}).portrait?.url || c.picture,
      // Only what the list shows: this goes to every player, and there's little room
      hp: vitals?.hp,
      maxHp: vitals?.maxHp,
      tempHp: vitals?.tempHp,
      ac: vitals?.ac,
      passive: vitals?.passive,
      saves: vitals?.saves,
      concentration: state.concentration?.name,
      concAt: state.concAt ?? state.concentration?.since,
      fetchedAt: snap?.fetchedAt,
      updatedAt: state.updatedAt || c.addedAt || 0,
    });
  }
  const info: PartyInfo = { v: 1, characters, more: all.length > 8 ? all.slice(8).map((c) => c.id) : undefined, updatedAt: Date.now() };
  try {
    await publishParty(info);
  } catch (err) {
    console.warn("Couldn't share characters with the GM", err);
  }
}

/** Keeps characters' hit points the same on their sheets and tokens, whoever changes them. */
const keeper = new VitalsKeeper({
  me: () => player,
  storeFor,
  latest: (characterId, vitals) => {
    vitalsCache.set(characterId, vitals);
    schedulePartyPublish();
  },
  // Someone (usually the GM) changed them on the token
  changed: (store, { checks, ended }) => {
    const name = store.sheet?.name ?? "Your character";
    const last = store.state.concentrationChecks?.slice(-1)[0];
    if (checks && last && store.state.concentration) {
      void notify(`${name} took ${last.damage} damage: DC ${last.dc} Constitution save to keep concentrating on ${store.state.concentration.name}. Roll it from the sheet.`, "WARNING");
    } else if (ended) void notify(`${name} was hurt: an effect on it ended.`, "INFO");
  },
});

async function handleInitiative(characterId: string, total: number) {
  // The GM can roll for any character, from its sheet
  const tokens = (await linkedTokens(characterId)).filter((t) => player?.role === "GM" || ownsLink(t));
  if (!tokens.length) return;
  try {
    await writeInitiative(tokens, total, loadSettings().syncInitiative);
  } catch (err) {
    console.warn("Couldn't set initiative", err);
  }
}

/** Tell a player when it's their character's turn or when they're next, and take their map along if they like. */
function watchTurns() {
  let last: CombatState | undefined;
  let primed = false;
  subscribeScene(() => {
    const scene = getSceneSnapshot();
    if (!scene.loaded) return;
    const c = turnOf(last, scene.fight);
    last = scene.fight;
    // Not on the first look: only when the turn moves on
    const announce = primed;
    primed = true;
    if (!announce || !c || !player || !scene.fight) return;
    const settings = loadSettings();
    const token = c.tokenId ? scene.items.find((i) => i.id === c.tokenId) : undefined;
    if (settings.followTurn && token && (token.visible || player.role === "GM")) void lookAt(token.id, true);
    if (!settings.turnNotices) return;
    const link = token && readLink(token.metadata);
    if (c.kind === "character" && link?.ownerId === player.id) {
      void notify(`${c.name}: it's your turn!`, "INFO");
      return;
    }
    if (player.role === "GM") return;
    const view = fightView(scene.fight, { role: "PLAYER", tokens: new Map(scene.items.map((i) => [i.id, i])), conditions: conditionsByToken(scene.items) });
    const next = view.next !== scene.fight.turn ? view.rows.find((r) => r.id === view.next) : undefined;
    if (next?.owner === player.id) void notify(`${next.name} is next. Think of what you'll do.`, "INFO");
  });
}

/** Something for the sheet of one of this player's characters. */
async function noted(character: string, note: Omit<SheetNote, "id" | "t">) {
  const store = await storeFor(character);
  if (!store?.sheet) return;
  await alone(character, async () => {
    for (const s of store.takeNotes([{ ...note, id: newNoteId(), t: Date.now() }])) void notify(s, "INFO");
    await keeper.publishNow(character, store);
  });
}

/** Other browsers can put an effect on this player's characters, or end one. */
function startAnswering() {
  /** Effects another player took off a sheet here: they may put those back. */
  const ended = new Map<string, string>();
  answerAsks(
    () => player?.id,
    async (what, asker) => {
      if (what.op === "told") {
        // Only the GM's browser knows how somebody's spell went. Another player only answers what this one asked them
        const sent = asker.role === "GM" ? undefined : sentTo(what.about, asker.id);
        if ((asker.role !== "GM" && !sent) || typeof what.text !== "string") return undefined;
        void notify(what.text, what.good ? "SUCCESS" : "INFO");
        if (sent?.held && !what.good) await noted(sent.held.character, { conc: { name: null, was: sent.held.name } });
        return { ok: true };
      }
      if (what.op === "may") return hearAsk(what.cast, asker, async (id) => (await storeFor(id))?.sheet?.name);
      if (what.op !== "sheet") return undefined;
      const store = await storeFor(what.character);
      if (!store?.sheet) return { ok: false, text: "The character isn't in their browser." };
      if (asker.role !== "GM" && asker.id !== player?.id) {
        // What's from their own character is theirs to end or to change. The rest is for the GM to say, or for this player
        const { end, set: _set, add, ...rest } = what.note;
        if (Object.values(rest).some((x) => x !== undefined) || add?.some((e) => ended.get(e.id) !== asker.id)) return { ok: false, text: "That's for the GM to say, or for its player." };
        for (const id of end ?? []) ended.set(id, asker.id);
      }
      await noted(what.character, what.note);
      return { ok: true };
    },
  );
}

// ---------------------------------------------------------------------------
// Rolls whose sheet was closed before the dice stopped
// ---------------------------------------------------------------------------

const ear = new DiceEar();

/** What a roll was, for a message about it: "Stealth check". */
async function rollName(ticket: RollTicket): Promise<string> {
  const store = await storeForTicket(ticket).catch(() => undefined);
  return (store && planRoll(store, ticket.job)?.title) || "A roll";
}

async function storeForTicket(ticket: RollTicket): Promise<CharacterStore | undefined> {
  if (ticket.editable) return storeFor(ticket.characterId);
  // Someone else's character: the copy the page had, as its player had it then
  const store = new CharacterStore(ticket.characterId, { editable: false });
  await store.catchUp();
  store.setExternalState(ticket.state);
  return store;
}

async function finishRoll({ ticket, rollIds, choose }: OrphanedRoll) {
  const me = player;
  if (!me) return;
  const store = await storeForTicket(ticket);
  if (!store?.sheet) throw new Error("The character isn't here any more");
  const next = await pickRoller(me, ticket.visibility, loadSettings().use3dDice);
  try {
    const { card, needsDiceCloud, after } = await makeRoll({
      store,
      player: me,
      job: ticket.job,
      chosen: ticket.chosen,
      visibility: ticket.visibility,
      situation: ticket.situation,
      target: ticket.target,
      roller: new ResumedRoller(rollIds, ear, next),
      choose,
    });
    const total = initiativeTotal(ticket.job, card);
    if (total !== undefined) void handleInitiative(ticket.characterId, total);
    await publishCard(card, me);
    await followUp(store, card, after, me).catch((err) => console.warn("Couldn't put a spell's effect on somebody", err));
    if (ticket.editable) await keeper.publish(ticket.characterId, store);
    // (What the effects library knows was put on by followUp)
    const missed = [...new Set(needsDiceCloud)].filter((n) => !loadSettings().placeEffects || !findDef(n));
    if (missed.length) void notify(`${missed.join(", ")} wasn't applied: that needs a DiceCloud login that can edit this character.`, "WARNING");
  } catch (err) {
    if (err instanceof NothingToDo) void notify(err.message, "INFO");
    else throw err;
  }
}

/** What the sheet would do after the roll, had it not been closed: what ended, and the spell's own effect. */
async function followUp(store: CharacterStore, card: RollCard, after: RollAftermath, me: PlayerInfo) {
  const settings = loadSettings();
  const from = { role: me.role, store };
  const on = situationOf(store, getSceneSnapshot(), me.role, settings.fightEffects);
  const ended = await endAfter(endingsOf(after, card), [...after.used.map((u) => u.id), ...stoppedBy(after, store)], on, from);
  if (ended.length) void notify(`${ended.join(", ")} ended.`, "INFO");
  const follow = settings.placeEffects ? followOf(after, card, store) : undefined;
  if (!follow) return;
  if (follow.how === "ask") void notify(`Who is ${follow.title} on? Open the sheet and use "+ Effect".`, "INFO");
  else void notify((await putSelf(follow, { combatant: on.combatant, token: on.tokens[0], character: store.id, name: store.sheet?.name }, from)).text, "INFO");
}

async function abandonRoll(ticket: RollTicket) {
  void notify(`${await rollName(ticket)} wasn't rolled: the sheet was closed before you chose.`, "WARNING");
}

function onMessage(message: FrameMessage) {
  if (message.type === "vitals") {
    const { type: _type, characterId, name: _name, ...vitals } = message;
    void keeper.fromSheet(characterId, vitals);
  }
  if (message.type === "initiative") void handleInitiative(message.characterId, message.total);
  if (message.type === "show-page") pageAsked(message.page, message.room);
  if (message.type === "place-token") {
    const { link, image, cells } = message;
    void startPlacing({ link, image, cells }).catch((err) => void notify(`Couldn't start placing the token: ${(err as Error)?.message || err}`, "ERROR"));
  }
}

async function main() {
  await whenReady();
  player = await getPlayer();
  ear.start();
  /** Another tab of this browser has a newer version. */
  let outdated = false;
  offerBackground({
    build: BUILD,
    outdated: () => outdated,
    handle: (text) => onMessage(JSON.parse(text) as FrameMessage),
    rolls: makeRollKeeper({
      finish: (roll) =>
        finishRoll(roll).catch(async (err) => {
          console.warn("Couldn't finish a roll", err);
          void notify(`${await rollName(roll.ticket)} is missing from the log: its sheet was closed and it couldn't be finished (${(err as Error)?.message || err}). Roll it again.`, "ERROR");
        }),
      publish: async (card) => {
        if (player) await publishCard(card, player);
      },
      abandon: (ticket) => void abandonRoll(ticket),
    }),
    writer: (url) => getLive(url).hangUpWhenIdle(120_000),
  });
  // Panels that were popped out before a reload come back (first: nothing else needs to be set up for them)
  void restorePanels((key) => player?.role === "GM" || ["fight", "log", "sheet"].includes(key.split(":")[0]));
  watchLayer();
  // The DM's tools (monster HP under tokens, copied monsters) run only for the GM
  const dm = runWhileGm();
  dm.role(player.role);
  OBR.player.onChange((p) => {
    if (player) player = { ...player, name: p.name, color: p.color, role: p.role };
    dm.role(p.role);
  });
  // (Announced once this tab is in line for the DM's work: an older one's then goes to it)
  onNewerVersion(() => {
    outdated = true;
    dm.standBack();
  });
  announceVersion();

  startTableLog(() => player);
  startSheetSharing(() => player);
  startStateSharing(() => player);
  await setupContextMenu(player);
  await setupEffectsMenu();
  await setupMonsterMenus();
  await setupCombatMenu();
  watchTurns();
  startTurnMarks(() => player?.role === "GM");
  startAnswering();
  startRollPrompts(() => player);
  startTargetMenu(() => player);
  followMyCharacters({ me: () => player, storeFor, publish: (id, store) => keeper.publishNow(id, store) });

  // Share this player's characters with the GM, and keep it current
  schedulePartyPublish(1500);
  window.addEventListener("storage", (e) => {
    if (!e.key) return;
    if (e.key === "dcs.characters" || e.key.startsWith("dcs.state.") || e.key.startsWith("dcs.fetched.") || e.key.startsWith("dcs.art.")) {
      schedulePartyPublish();
    }
  });

  onFrameMessage(onMessage);

  watchScene(
    async (current) => {
      keeper.forget();
      const linked = await linkedTokens();
      if (!current()) return;
      // Watched from here on: what changes while the first look goes on counts too
      const stop = OBR.scene.items.onChange((items) => void keeper.itemsChanged(items).catch((err) => console.warn("Couldn't take over a token's hit points", err)));
      // With what was changed while this player was away (the GM applying damage)
      await keeper.itemsChanged(linked);
      return stop;
    },
    () => keeper.forget(),
  );
}

void main().catch((err) => console.error("DiceCloud Sheets background failed to start", err));
