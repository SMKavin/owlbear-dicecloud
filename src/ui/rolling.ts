import type { AttackTarget, ChoiceOption } from "../engine/executor";
import type { Advantage, RollCard, Visibility } from "../engine/rollCard";
import { type Situation, combineAdvantage, d20Mods, describeMods } from "../engine/situation";
import { type RollJob, planRoll } from "../sheet/rollJobs";
import type { CharacterStore } from "../sheet/store";
import type { PlayerInfo } from "../obr/env";
import { tellBackground } from "../obr/frames";
import { type RollAftermath, initiativeTotal, makeRoll, pickRoller } from "../obr/makeRoll";
import type { RollTicket } from "../obr/rollKeeper";
import { publishCard, requestBlindRoll } from "../obr/rollLog";
import { background } from "../obr/tab";
import type { Settings } from "../storage";

export interface RollEnvironment {
  store: CharacterStore;
  player: PlayerInfo;
  settings: Settings;
  visibility: Visibility;
  /** Advantage the player asked for (shift/ctrl click or the header's toggle), or 0. */
  chosen: Advantage;
  /** What's on the character in the fight. */
  situation: Situation;
  /** Who its attacks are aimed at. */
  target?: AttackTarget;
  choose: (options: ChoiceOption[], title: string, quantity: [number, number]) => Promise<string[]>;
  /** Called with things only DiceCloud can apply (e.g. Rage's buff) when we can't write to it. */
  onNeedsDiceCloud?: (names: string[]) => void;
}

/** A roll that's done; `after`: what it means for effects (not for one the GM's browser makes in secret). */
export interface Performed {
  card: RollCard;
  after?: RollAftermath;
}

/**
 * Roll something from the sheet, apply its effects and share the result.
 * The background page knows about it from the start: if this page is closed
 * while the dice are rolling, it finishes the roll.
 */
export async function performRoll(env: RollEnvironment, job: RollJob): Promise<Performed | undefined> {
  const { store, player, visibility, chosen, situation, target } = env;
  const { char, sheet } = store;
  const plan = planRoll(store, job);
  if (!char || !sheet || !plan) return undefined;
  if (visibility === "blind" && plan.blind) {
    const b = plan.blind;
    const mods = d20Mods(situation, b);
    const advantage = chosen || combineAdvantage(b.own, mods);
    const card = await requestBlindRoll(
      {
        title: plan.title,
        subtitle: plan.subtitle,
        kind: b.kind,
        bonus: b.bonus,
        advantage,
        autoFail: b.autoFail || mods.fails.length > 0 || undefined,
        dice: mods.dice.length ? mods.dice.map(({ size, sign }) => ({ size, sign })) : undefined,
        flat: mods.bonus.length ? mods.bonus.map((x) => x.value) : undefined,
        note: describeMods(mods, b.own, advantage),
        character: { id: char.id, name: sheet.name, color: sheet.color },
        player: { id: player.id, name: player.name, color: player.color },
      },
      player,
    );
    return card && { card };
  }

  const keeper = background()?.rolls;
  const id = Math.random().toString(36).slice(2);
  const ticket: RollTicket = {
    id,
    characterId: store.id,
    job,
    chosen,
    visibility,
    situation: [...situation],
    target,
    editable: store.editable,
    state: store.editable ? undefined : store.state,
  };
  keeper?.open(JSON.stringify(ticket), window);
  try {
    const roller = await pickRoller(player, visibility, env.settings.use3dDice, (rollId) => keeper?.asked(id, rollId));
    const { card, needsDiceCloud, after } = await makeRoll({
      store,
      player,
      job,
      chosen,
      visibility,
      situation,
      target,
      roller,
      choose: async (options, title, quantity) => {
        keeper?.choosing(id);
        const answer = await env.choose(options, title, quantity);
        keeper?.chose(id, JSON.stringify(answer));
        return answer;
      },
    });
    keeper?.settled(id, JSON.stringify(card));
    const total = initiativeTotal(job, card);
    if (total !== undefined) tellBackground({ type: "initiative", characterId: store.id, total });
    if (needsDiceCloud.length) env.onNeedsDiceCloud?.(needsDiceCloud);
    return { card: await publishCard(card, player), after };
  } finally {
    keeper?.close(id);
  }
}
