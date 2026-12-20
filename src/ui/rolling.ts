import type { DiceRoller } from "../engine/dice";
import { localRoller } from "../engine/dice";
import { ActionExecutor, ChoiceOption, InputProvider, NothingToDo } from "../engine/executor";
import { RollCard, Visibility, Advantage, newCardId } from "../engine/rollCard";
import type { CharacterStore } from "../sheet/store";
import type { PlayerInfo } from "../obr/env";
import { DicePlusRoller, isDicePlusReady } from "../obr/dicePlus";
import { publishCard, requestBlindRoll } from "../obr/rollLog";
import type { Settings } from "../storage";

export interface RollRequest {
  title: string;
  subtitle?: string;
  /** Advantage chosen by the player (shift/ctrl click or the header toggle). */
  advantage?: Advantage;
  run: (exec: ActionExecutor) => Promise<void>;
  /**
   * A plain d20 check or save: with secret checks on, the GM's browser rolls
   * it from this instead (so the player never sees the dice).
   */
  blind?: { kind: "check" | "save"; bonus: number; advantage?: Advantage; autoFail?: boolean };
}

export interface RollEnvironment {
  store: CharacterStore;
  player: PlayerInfo;
  settings: Settings;
  visibility: Visibility;
  choose: (options: ChoiceOption[], title: string, quantity: [number, number]) => Promise<string[]>;
  /** Called with things only DiceCloud can apply (e.g. Rage's buff) when we can't write to it. */
  onNeedsDiceCloud?: (names: string[]) => void;
}

async function pickRoller(env: RollEnvironment): Promise<DiceRoller> {
  // 3D dice are seen by everyone: only for rolls everyone may see
  if (!env.settings.use3dDice || env.visibility !== "public") return localRoller;
  try {
    if (await isDicePlusReady()) return new DicePlusRoller(env.player, env.visibility);
  } catch {
    /* fall back to local dice */
  }
  return localRoller;
}

/** Roll something from the sheet, apply its effects and share the result. */
export async function performRoll(env: RollEnvironment, request: RollRequest): Promise<RollCard | undefined> {
  const { store } = env;
  const char = store.char;
  const sheet = store.sheet;
  if (!char || !sheet) return undefined;
  if (env.visibility === "blind" && request.blind) {
    const b = request.blind;
    return requestBlindRoll(
      {
        title: request.title,
        subtitle: request.subtitle,
        kind: b.kind,
        bonus: b.bonus,
        advantage: request.advantage || b.advantage || 0,
        autoFail: b.autoFail || undefined,
        character: { id: char.id, name: sheet.name, color: sheet.color },
        player: { id: env.player.id, name: env.player.name, color: env.player.color },
      },
      env.player,
    );
  }
  const roller = await pickRoller(env);
  const input: InputProvider = {
    async advantage(suggested) {
      if (request.advantage !== undefined && request.advantage !== 0) return request.advantage;
      return suggested;
    },
    choose: env.choose,
  };
  const exec = new ActionExecutor({
    char,
    view: store.view,
    roller,
    input,
    characterName: sheet.name,
    effectPending: (id) => store.isApplying(id),
  });
  try {
    await request.run(exec);
  } catch (err) {
    // Nothing happened, so there's no card to post (the caller shows why)
    if (err instanceof NothingToDo) throw err;
    exec.entries.push({ kind: "error", text: (err as Error)?.message || String(err) });
  }
  if (store.editable) {
    const needsDiceCloud = store.apply(exec.changes);
    if (needsDiceCloud.length) env.onNeedsDiceCloud?.(needsDiceCloud);
  }
  const card: RollCard = {
    v: 1,
    id: newCardId(),
    time: Date.now(),
    title: request.title,
    subtitle: request.subtitle,
    character: { id: char.id, name: sheet.name, color: sheet.color },
    player: { id: env.player.id, name: env.player.name, color: env.player.color },
    visibility: env.visibility,
    entries: exec.entries,
    physical: exec.physical || undefined,
  };
  return publishCard(card, env.player);
}
