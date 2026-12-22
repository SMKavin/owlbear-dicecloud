/** What's on a character on the open scene, for a roll made now. */
import type { On } from "../engine/situation";
import { situationOf } from "../sheet/onCharacter";
import type { CharacterStore } from "../sheet/store";
import { getSceneSnapshot } from "./sceneStore";

export * from "../sheet/onCharacter";
export { ignoredFor as ignoredOn, setIgnored } from "../sheet/store";

export function situationNow(store: CharacterStore, role: "GM" | "PLAYER", count: boolean): On[] {
  return situationOf(store, getSceneSnapshot(), role, count).counted;
}
