/**
 * A roll from start to finish: the dice, what they change on the sheet, and
 * the card for the log. Used by the page the roll is made on and, when that
 * page is closed before the dice stop, by the background page.
 */
import type { DiceRoller } from "../engine/dice";
import { localRoller } from "../engine/dice";
import { ActionExecutor, type AttackTarget, type InputProvider, NothingToDo } from "../engine/executor";
import { type Advantage, type RollCard, type Visibility, newCardId } from "../engine/rollCard";
import type { Offer, Situation } from "../engine/situation";
import { propTitle } from "../dicecloud/normalize";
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
  /** What's on the character. */
  situation: Situation;
  /** Who its attacks are aimed at. */
  target?: AttackTarget;
  roller: DiceRoller;
  choose: InputProvider["choose"];
}

/** What a roll means for the effects on the character, and for others. */
export interface RollAftermath {
  /** What the player can still add to it. */
  offers: Offer[];
  /** Effects it used up (Helped, Mind Sliver). */
  used: { id: string; title: string }[];
  /** It was an attack. */
  attacked: boolean;
  /** The spell that was cast and at what level, or the action that was used; not if it couldn't be. */
  did?: { kind: "spell" | "action"; name: string; propId: string; level?: number };
  /** Effects DiceCloud puts on the character because of it, by name. */
  applied: string[];
}

export interface RollDone {
  card: RollCard;
  /** Things only DiceCloud can apply (Rage's buff), when nothing can be saved there. */
  needsDiceCloud: string[];
  after: RollAftermath;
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
    target: o.target,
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
  const prop = job.kind === "cast" || job.kind === "action" ? store.prop(job.propId) : undefined;
  const buffs = exec.changes.flatMap((c) => (c.kind === "applyProp" && store.char?.byId.get(c.propId)?.type === "buff" ? [c.propId] : []));
  const after: RollAftermath = {
    offers: exec.offers,
    used: exec.used,
    attacked: exec.attacked,
    did: prop && !exec.blocked ? { kind: job.kind === "cast" ? "spell" : "action", name: propTitle(prop), propId: prop._id, level: exec.castLevel } : undefined,
    applied: store.editable && store.canWrite ? buffs.filter((id) => store.countsAsEffect(id)).map((id) => propTitle(store.char!.byId.get(id)!)) : [],
  };
  return {
    needsDiceCloud,
    after,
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
