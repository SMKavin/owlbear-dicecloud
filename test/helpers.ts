import fixture from "./fixtures/character.json";
import { normalizeCharacter } from "../src/dicecloud/normalize";
import type { ApiCreatureResponse, CharacterData } from "../src/dicecloud/types";
import type { DiceRequest, DiceRoller } from "../src/engine/dice";
import { ActionExecutor, InputProvider } from "../src/engine/executor";
import type { PropView } from "../src/engine/scope";
import type { Situation } from "../src/engine/situation";

export function loadFixture(): CharacterData {
  return normalizeCharacter(JSON.parse(JSON.stringify(fixture)) as ApiCreatureResponse);
}

export function rawFixture(): ApiCreatureResponse {
  return JSON.parse(JSON.stringify(fixture)) as ApiCreatureResponse;
}

/** A "3D dice" roller that returns scripted faces in order, per die size. */
export class ScriptedRoller implements DiceRoller {
  readonly isLocal = false;
  calls: DiceRequest[][] = [];
  constructor(private faces: Record<number, number[]>) {}
  async rollBatch(requests: DiceRequest[]) {
    this.calls.push(requests);
    return requests.map((r) => {
      const list = this.faces[r.diceSize] ?? [];
      const values: number[] = [];
      for (let i = 0; i < r.number; i++) values.push(list.length ? list.shift()! : 1);
      return { diceSize: r.diceSize, values };
    });
  }
}

export function makeInput(opts: { advantage?: -1 | 0 | 1; choose?: string[] | ((ids: string[]) => string[]) } = {}): InputProvider {
  return {
    async advantage(suggested) {
      return opts.advantage ?? suggested;
    },
    async choose(options) {
      if (typeof opts.choose === "function") return opts.choose(options.map((o) => o.id));
      return opts.choose ?? [options[0].id];
    },
  };
}

export function makeExecutor(
  char: CharacterData,
  faces: Record<number, number[]>,
  opts: {
    advantage?: -1 | 0 | 1;
    choose?: string[] | ((ids: string[]) => string[]);
    view?: PropView;
    effectPending?: (templateId: string) => boolean;
    situation?: Situation;
  } = {},
) {
  const roller = new ScriptedRoller(faces);
  const exec = new ActionExecutor({
    char,
    view: opts.view ?? ((p) => p),
    roller,
    input: makeInput(opts),
    characterName: "Thorin",
    effectPending: opts.effectPending,
    situation: opts.situation,
  });
  return { exec, roller };
}

export function propByName(char: CharacterData, name: string, type?: string) {
  const p = char.props.find((x) => x.name === name && (!type || x.type === type));
  if (!p) throw new Error(`No prop named ${name}`);
  return p;
}
