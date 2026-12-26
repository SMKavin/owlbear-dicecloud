/**
 * "Target" in a token's menu on the map: aim attacks at it without opening
 * anything. A player's go for their own character, the GM's for whoever's
 * turn it is.
 */
import OBR, { type Item } from "@owlbear-rodeo/sdk";
import { findCombatant } from "../dm/combat";
import { readInstance } from "../dm/instances";
import { loadCharacters, readJSON } from "../storage";
import { setAim } from "../ui/effects/aim";
import { getSceneSnapshot, subscribeScene } from "../ui/sceneStore";
import { type PlayerInfo, notify } from "./env";
import { extensionPath, pluginId, readLink } from "./ids";
import { readRules } from "./openCalls";

const MENU = pluginId("menu/target");

/** Whose attacks these are: their name, and what their aim is kept by (see aim.ts). */
export function aimerFor(me: Pick<PlayerInfo, "id" | "role">, scene = getSceneSnapshot(), mine = loadCharacters().map((c) => c.id), active = readJSON<string | undefined>("active", undefined)): { key: string; name: string; token?: string } | undefined {
  const { fight, items } = scene;
  const c = fight?.started ? findCombatant(fight, fight.turn) : undefined;
  const token = c?.tokenId ? items.find((i) => i.id === c.tokenId) : undefined;
  const link = readLink(token?.metadata);
  if (me.role === "GM") {
    if (!c || !token) return undefined;
    return { key: link?.characterId ?? token.id, name: readInstance(token)?.name ?? link?.name ?? c.name, token: token.id };
  }
  // On its turn, that one; else the character whose sheet is open
  if (link && link.ownerId === me.id && mine.includes(link.characterId)) return { key: link.characterId, name: link.name, token: token!.id };
  const own = items.flatMap((i) => {
    const l = readLink(i.metadata);
    return l && l.ownerId === me.id && mine.includes(l.characterId) ? [{ key: l.characterId, name: l.name, token: i.id }] : [];
  });
  return own.find((o) => o.key === active) ?? own[0];
}

export function startTargetMenu(me: () => PlayerInfo | undefined): () => void {
  let there = false;
  const look = () => {
    const want = !!me() && readRules(getSceneSnapshot().metadata).targets;
    if (want === there) return;
    there = want;
    if (!want) return void OBR.contextMenu.remove(MENU).catch(() => undefined);
    void OBR.contextMenu
      .create({
        id: MENU,
        icons: [{ icon: extensionPath("icons/target.svg"), label: "Target", filter: { every: [{ key: "layer", value: "CHARACTER", coordinator: "||" }, { key: "layer", value: "MOUNT" }], max: 1 } }],
        onClick(context) {
          const player = me();
          const item: Item | undefined = context.items[0];
          if (!player || !item) return;
          const by = aimerFor(player);
          if (!by) return void notify(player.role === "GM" ? "Nobody's turn yet: choose the target on the monster's sheet, over its actions" : "Put your character's token on the map first", "WARNING");
          const name = readInstance(item)?.name ?? readLink(item.metadata)?.name ?? item.name;
          if (by.token === item.id) return void notify(`That's ${by.name}`, "WARNING");
          setAim(by.key, { token: item.id, name });
          void notify(`${by.name}'s target: ${name}`, "INFO");
        },
      })
      .catch((err) => console.warn("Couldn't add Target to the menu", err));
  };
  const stop = subscribeScene(look);
  look();
  return stop;
}
