/**
 * Background page: always running while the room is open.
 *  - keeps the table log: receives rolls and messages, shares history
 *  - adds the token context menu (link, open sheet, unlink)
 *  - keeps linked tokens' HP/AC in sync with the sheet, both ways
 *  - publishes this player's characters so the GM can see their sheets
 */
import OBR, { Item } from "@owlbear-rodeo/sdk";
import { getPlayer, PlayerInfo, whenReady, notify } from "./obr/env";
import { publishCard, startTableLog } from "./obr/rollLog";
import { type FrameMessage, onFrameMessage } from "./obr/frames";
import { offerBackground } from "./obr/tab";
import { DiceEar, type OrphanedRoll, ResumedRoller, type RollTicket, makeRollKeeper } from "./obr/rollKeeper";
import { initiativeTotal, makeRoll, pickRoller } from "./obr/makeRoll";
import { getLive } from "./dicecloud/live";
import { NothingToDo } from "./engine/executor";
import { planRoll } from "./sheet/rollJobs";
import { FIGHT_CHANNEL, LINK_KEY, TokenVitals, VITALS_KEY, pluginId, extensionPath, readLink } from "./obr/ids";
import { linkedTokens, readBubbles, unlinkTokens, writeInitiative, writeVitalsToTokens } from "./obr/tokens";
import { PartyCharacter, PartyInfo, publishParty } from "./obr/party";
import { startSheetSharing, startStateSharing } from "./obr/sheetShare";
import { loadAccount, loadCharacters, loadSettings, loadSnapshot, readJSON } from "./storage";
import { CharacterStore, Vitals } from "./sheet/store";
import type { LocalState } from "./sheet/state";
import { runWhileGm, setupCombatMenu, setupMonsterMenus } from "./dm/background";
import { MONSTER_KEY } from "./dm/instances";
import { findCombatant, readCombat } from "./dm/combat";
import { CONC_END_KEY, readFightMessage } from "./dm/fightStore";
import { FightSync, fromBroadcast, fromScene, sceneChanged } from "./dm/fightSync";
import { openSheet, restorePanels } from "./ui/panels";
import { pageAsked } from "./ui/showPage";
import { BUILD, announceVersion, onNewerVersion } from "./obr/version";
import { watchLayer } from "./ui/dragLayer";
import { startPlacing } from "./obr/placeToken";
import { watchScene } from "./obr/scene";

let player: PlayerInfo | undefined;

/** Last HP values we wrote to (or first saw on) each linked token. */
const lastSeen = new Map<string, { hp?: number; tempHp?: number }>();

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
  store.updateSettings(loadSettings());
  store.updateAccount(loadAccount());
  return store;
}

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
        lastSeen.delete(item.id);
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
  for (const c of loadCharacters().slice(0, 8)) {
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
      ...vitals,
      concentration: state.concentration?.name,
      fetchedAt: snap?.fetchedAt,
      updatedAt: state.updatedAt || c.addedAt || 0,
    });
  }
  const info: PartyInfo = { v: 1, characters, updatedAt: Date.now() };
  try {
    await publishParty(info);
  } catch (err) {
    console.warn("Couldn't share characters with the GM", err);
  }
}

/** The spell a character concentrates on (kept in this browser), for its token. */
function concentrationOf(characterId: string): { conc?: string; concAt?: number } {
  const c = readJSON<Partial<LocalState>>(`state.${characterId}`, {}).concentration;
  return c?.name ? { conc: c.name, concAt: c.since } : {};
}

const VITAL_KEYS = ["hp", "maxHp", "tempHp", "ac", "conc", "concAt", "init", "initAdv", "dex", "has"] as const;

function sameVitals(a: Partial<TokenVitals>, b: Partial<TokenVitals>): boolean {
  return VITAL_KEYS.every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));
}

async function handleVitals(characterId: string, vitals: Vitals) {
  vitalsCache.set(characterId, vitals);
  schedulePartyPublish();
  const settings = loadSettings();
  const tokens = (await linkedTokens(characterId)).filter(ownsLink);
  if (!tokens.length) return;
  const full: Omit<TokenVitals, "updatedAt"> = JSON.parse(JSON.stringify({ ...vitals, ...concentrationOf(characterId) }));
  const changed = tokens.filter((t) => {
    const b = readBubbles(t);
    const differs = (k: "hp" | "maxHp" | "tempHp") => vitals[k] !== undefined && b[k] !== vitals[k];
    if (settings.syncBubbles && (differs("hp") || differs("maxHp") || differs("tempHp"))) return true;
    const { updatedAt: _at, ...meta } = (t.metadata[VITALS_KEY] as TokenVitals | undefined) ?? { updatedAt: 0 };
    return !sameVitals(meta, full);
  });
  for (const t of tokens) lastSeen.set(t.id, { hp: vitals.hp, tempHp: vitals.tempHp });
  if (!changed.length) return;
  try {
    await writeVitalsToTokens(changed, full, settings.syncBubbles);
  } catch (err) {
    console.warn("Couldn't update linked tokens", err);
  }
}

/** The sheet's concentration changed (in this browser): put it on the character's tokens. */
async function syncConcentration(characterId: string) {
  let vitals = vitalsCache.get(characterId);
  if (!vitals) {
    const store = await storeFor(characterId);
    vitals = store?.sheet ? store.vitals() : undefined;
  }
  if (vitals) await handleVitals(characterId, vitals);
}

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

/** Someone (usually the GM) changed HP on a linked token, in Stat Bubbles say: apply it to the sheet. */
async function applyTokenEdit(characterId: string, edit: { hp?: number; tempHp?: number }) {
  const store = await storeFor(characterId);
  if (!store?.sheet) return;
  const checksBefore = store.state.concentrationChecks?.length ?? 0;
  store.setVitals(edit);
  vitalsCache.set(characterId, store.vitals());
  schedulePartyPublish();
  const checks = store.state.concentrationChecks ?? [];
  if (checks.length > checksBefore && store.state.concentration) {
    const check = checks[checks.length - 1];
    void notify(
      `${store.sheet.name} took ${check.damage} damage: DC ${check.dc} Constitution save to keep concentrating on ${store.state.concentration.name}. Roll it from the sheet.`,
      "WARNING",
    );
  }
}

/** The GM ended a character's concentration from the turn order: end it on the sheet too. */
async function handleConcentrationEnded(item: Item, characterId: string) {
  const ended = item.metadata[CONC_END_KEY] as { name?: string; t?: number } | undefined;
  if (!ended || typeof ended !== "object") return;
  const key = `${item.id}:${ended.t}`;
  if (handledConcEnds.has(key)) return;
  handledConcEnds.add(key);
  const current = readJSON<Partial<LocalState>>(`state.${characterId}`, {}).concentration;
  if (current?.name && current.name === ended.name && (current.since ?? 0) < (ended.t ?? 0)) {
    const store = await storeFor(characterId);
    if (store?.sheet) {
      store.endConcentration();
      void notify(`The GM ended ${store.sheet.name}'s concentration on ${current.name}.`, "INFO");
    }
  }
  try {
    await OBR.scene.items.updateItems([item.id], (drafts) => {
      for (const d of drafts) delete d.metadata[CONC_END_KEY];
    });
  } catch {
    /* the GM's own copy goes away next time */
  }
  void syncConcentration(characterId);
}
const handledConcEnds = new Set<string>();

async function handleItemsChange(items: Item[]) {
  // Token HP only feeds back into the sheet while it's kept in sync with Stat Bubbles
  const syncOn = loadSettings().syncBubbles;
  for (const item of items) {
    if (!ownsLink(item)) continue;
    const link = readLink(item.metadata)!;
    if (item.metadata[CONC_END_KEY]) void handleConcentrationEnded(item, link.characterId);
    const b = readBubbles(item);
    const last = lastSeen.get(item.id);
    if (!last) {
      lastSeen.set(item.id, { hp: b.hp, tempHp: b.tempHp });
      // Newly linked (e.g. by the GM from the Party screen): show HP and AC on it now
      if (!item.metadata[VITALS_KEY]) {
        const store = await storeFor(link.characterId);
        if (store?.sheet) void handleVitals(link.characterId, store.vitals());
      }
      continue;
    }
    const hpChanged = b.hp !== undefined && b.hp !== last.hp;
    const tempChanged = b.tempHp !== undefined && b.tempHp !== last.tempHp;
    if (!hpChanged && !tempChanged) continue;
    lastSeen.set(item.id, { hp: b.hp, tempHp: b.tempHp });
    if (!syncOn) continue;
    await applyTokenEdit(link.characterId, { hp: hpChanged ? b.hp : undefined, tempHp: tempChanged ? b.tempHp : undefined });
  }
}

/** Tell a player when it's their character's turn. */
function watchTurns() {
  let last: string | undefined;
  let primed = false;
  let sync: FightSync = {};
  const check = async (next: FightSync) => {
    sync = next;
    const state = sync.fight;
    const key = state?.started && state.turn ? `${state.id}:${state.round}:${state.turn}` : undefined;
    if (primed && key === last) return;
    // Not on the first look: only when the turn moves on
    const announce = primed && key !== undefined;
    last = key;
    primed = true;
    if (!announce || !state) return;
    const c = findCombatant(state, state.turn);
    if (!c?.tokenId || c.kind !== "character") return;
    const [token] = await OBR.scene.items.getItems([c.tokenId]);
    const link = token && readLink(token.metadata);
    if (link && player && link.ownerId === player.id) void notify(`${c.name}: it's your turn!`, "INFO");
  };
  OBR.broadcast.onMessage(FIGHT_CHANNEL, (e) => {
    const m = readFightMessage(e.data);
    if (m) void check(fromBroadcast(sync, m)).catch(() => undefined);
  });
  OBR.scene.onMetadataChange((m) => void check(fromScene(sync, readCombat(m))).catch(() => undefined));
  watchScene(
    async (current) => {
      const metadata = await OBR.scene.getMetadata();
      if (current()) await check(fromScene(sceneChanged(sync), readCombat(metadata)));
    },
    () => {
      sync = sceneChanged(sync);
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
    const { card, needsDiceCloud } = await makeRoll({
      store,
      player: me,
      job: ticket.job,
      chosen: ticket.chosen,
      visibility: ticket.visibility,
      situation: ticket.situation,
      roller: new ResumedRoller(rollIds, ear, next),
      choose,
    });
    const total = initiativeTotal(ticket.job, card);
    if (total !== undefined) void handleInitiative(ticket.characterId, total);
    await publishCard(card, me);
    if (needsDiceCloud.length) void notify(`${[...new Set(needsDiceCloud)].join(", ")} wasn't applied: that needs a DiceCloud login that can edit this character.`, "WARNING");
  } catch (err) {
    if (err instanceof NothingToDo) void notify(err.message, "INFO");
    else throw err;
  }
}

async function abandonRoll(ticket: RollTicket) {
  void notify(`${await rollName(ticket)} wasn't rolled: the sheet was closed before you chose.`, "WARNING");
}

function onMessage(message: FrameMessage) {
  if (message.type === "vitals") {
    const { type: _type, characterId, name: _name, ...vitals } = message;
    void handleVitals(characterId, vitals);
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
  await setupMonsterMenus();
  await setupCombatMenu();
  watchTurns();

  // Share this player's characters with the GM, and keep it current
  schedulePartyPublish(1500);
  window.addEventListener("storage", (e) => {
    if (!e.key) return;
    if (e.key === "dcs.characters" || e.key.startsWith("dcs.state.") || e.key.startsWith("dcs.fetched.") || e.key.startsWith("dcs.art.")) {
      schedulePartyPublish();
    }
    // Concentration started or ended on a sheet: the turn order reads it from the token
    if (e.key.startsWith("dcs.state.")) {
      const id = e.key.slice("dcs.state.".length);
      const before = (() => {
        try {
          return (JSON.parse(e.oldValue || "{}") as Partial<LocalState>).concentration?.name;
        } catch {
          return undefined;
        }
      })();
      const after = concentrationOf(id).conc;
      if (before !== after) void syncConcentration(id);
    }
  });


  onFrameMessage(onMessage);

  watchScene(async (current) => {
    lastSeen.clear();
    // Remember current token HP so the first edit afterwards is noticed, and
    // pick up edits made while this player was away (e.g. the GM applying
    // damage): the HP on the token differs from what the sheet last wrote
    const syncOn = loadSettings().syncBubbles;
    const awayEdits: { characterId: string; hp?: number; tempHp?: number }[] = [];
    const linked = await linkedTokens();
    if (!current()) return;
    for (const item of linked) {
      if (!ownsLink(item)) continue;
      const b = readBubbles(item);
      lastSeen.set(item.id, { hp: b.hp, tempHp: b.tempHp });
      const stored = item.metadata[VITALS_KEY] as TokenVitals | undefined;
      if (!syncOn || !stored || typeof stored !== "object") continue;
      const hpEdited = b.hp !== undefined && typeof stored.hp === "number" && b.hp !== stored.hp;
      const tempEdited = b.tempHp !== undefined && typeof stored.tempHp === "number" && b.tempHp !== stored.tempHp;
      if (hpEdited || tempEdited) {
        awayEdits.push({ characterId: readLink(item.metadata)!.characterId, hp: hpEdited ? b.hp : undefined, tempHp: tempEdited ? b.tempHp : undefined });
      }
    }
    // Watched from here on: what changes while the edits are applied counts too
    const stop = OBR.scene.items.onChange((items) => void handleItemsChange(items));
    for (const edit of awayEdits) await applyTokenEdit(edit.characterId, { hp: edit.hp, tempHp: edit.tempHp });
    return stop;
  }, () => lastSeen.clear());
}

void main().catch((err) => console.error("DiceCloud Sheets background failed to start", err));
