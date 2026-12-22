/**
 * A roll from start to finish: the dice, what they change on the sheet, and
 * the card for the log. Used by the page the roll is made on and, when that
 * page is closed before the dice stop, by the background page.
 */
import type { DiceRoller } from "../engine/dice";
import { localRoller } from "../engine/dice";
import { ActionExecutor, type InputProvider, NothingToDo } from "../engine/executor";
import { type Advantage, type RollCard, type Visibility, newCardId } from "../engine/rollCard";
import type { Situation } from "../engine/situation";
import { type RollJob, planRoll } from "../sheet/rollJobs";
import type { CharacterStore } from "../sheet/store";
import { DicePlusRoller, isDicePlusReady } from "./dicePlus";
import type { PlayerInfo } from "./env";

export interface RollInput {
  store: CharacterStore;
  player: Pick<PlayerInfo, "id" | "name" | "color">;
  job: RollJob;
  /** The advantage the player asked for, or 0. */
  chosen: Advantage;
  visibility: Visibility;
  /** What's on the character in the fight. */
  situation: Situation;
  roller: DiceRoller;
  choose: InputProvider["choose"];
}

export interface RollDone {
  card: RollCard;
  /** Things only DiceCloud can apply (Rage's buff), when nothing can be saved there. */
  needsDiceCloud: string[];
}

/** 3D dice are seen by everyone at the table, so they're only for rolls everyone may see. */
export async function pickRoller(
  player: PlayerInfo,
  visibility: Visibility,
  use3dDice: boolean,
  onAsk?: (rollId: string) => void,
): Promise<DiceRoller> {
  if (!use3dDice || visibility !== "public") return localRoller;
  try {
    if (await isDicePlusReady()) return new DicePlusRoller(player, visibility, { onAsk });
  } catch {
    /* the browser's own dice */
  }
  return localRoller;
}

/**
 * Make a roll. Once the last die is in, the sheet changes and the card is
 * made in one go: a page can't be closed halfway through that.
 */
export async function makeRoll(o: RollInput): Promise<RollDone> {
  const { store, job } = o;
  const plan = planRoll(store, job);
  const sheet = store.sheet;
  if (!plan || !store.char || !sheet) throw new Error("The character doesn't have this any more.");
  const exec = new ActionExecutor({
    char: store.char,
    view: store.view,
    roller: o.roller,
    input: { advantage: async (suggested) => o.chosen || suggested, choose: o.choose },
    characterName: sheet.name,
    effectPending: (id) => store.isApplying(id),
    situation: o.situation,
  });
  try {
    await plan.run(exec, o.chosen);
  } catch (err) {
    // Nothing happened, so there's no card to post (the caller shows why)
    if (err instanceof NothingToDo) throw err;
    exec.entries.push({ kind: "error", text: (err as Error)?.message || String(err) });
  }
  let needsDiceCloud: string[] = [];
  if (store.editable) {
    needsDiceCloud = store.apply(exec.changes);
    plan.settle?.();
  }
  return {
    needsDiceCloud,
    card: {
      v: 1,
      id: newCardId(),
      time: Date.now(),
      title: plan.title,
      subtitle: plan.subtitle,
      character: { id: store.id, name: sheet.name, color: sheet.color },
      player: { id: o.player.id, name: o.player.name, color: o.player.color },
      visibility: o.visibility,
      entries: exec.entries,
      physical: exec.physical || undefined,
    },
  };
}

/** The initiative a roll came to. */
export function initiativeTotal(job: RollJob, card: RollCard): number | undefined {
  if (job.kind !== "initiative") return undefined;
  const total = card.entries.find((e) => e.kind === "check")?.total;
  return typeof total === "number" ? total : undefined;
}
