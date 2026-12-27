/** How the DM set the table up, put on the scene for players' browsers (obr/openCalls.ts), where it isn't the usual way. */
import OBR from "@owlbear-rodeo/sdk";
import { inOwlbear, whenReady } from "../obr/env";
import { TABLE_KEY, type TableRules, rulesToKeep } from "../obr/openCalls";
import { type DmSettings, loadDmSettings } from "./tokens";

type Told = "characterSaves" | "playerEffects" | "showDc" | "endTurn" | "askTargets" | "reactions" | "dropAt0" | "turnRing" | "downMarks";
export const rulesOf = (s: Pick<DmSettings, Told>): TableRules => ({ saves: s.characterSaves, effects: s.playerEffects, dc: s.showDc, endTurn: s.endTurn, targets: s.askTargets, reactions: s.reactions, at0: s.dropAt0, ring: s.turnRing, downs: s.downMarks });

export async function publishRules(): Promise<void> {
  if (!inOwlbear) return;
  await whenReady();
  if (!(await OBR.scene.isReady().catch(() => false))) return;
  const keep = rulesToKeep(rulesOf(await loadDmSettings()));
  const now = (await OBR.scene.getMetadata())[TABLE_KEY];
  if (JSON.stringify(now) === JSON.stringify(keep)) return;
  await OBR.scene.setMetadata({ [TABLE_KEY]: keep });
}
