/**
 * Rolls dice as 3D dice with the Dice+ extension (Missing Link Dev) when it's
 * installed in the room, using its extension integration API:
 *   dice-plus/isReady        ready check
 *   dice-plus/roll-request   ask Dice+ to roll a notation
 *   {source}/roll-result     the faces that came up
 *   {source}/roll-error      the roll couldn't be made
 */
import OBR from "@owlbear-rodeo/sdk";
import type { DiceRequest, DiceRoller, RollMeta } from "../engine/dice";
import { requestsToNotation } from "../engine/dice";
import type { Visibility } from "../engine/rollCard";
import { inOwlbear, whenReady } from "./env";
import { PLUGIN_ID } from "./ids";

const READY_CHANNEL = "dice-plus/isReady";
const REQUEST_CHANNEL = "dice-plus/roll-request";
export const DICE_RESULT_CHANNEL = `${PLUGIN_ID}/roll-result`;
export const DICE_ERROR_CHANNEL = `${PLUGIN_ID}/roll-error`;

function randomId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

let readyCache: { value: boolean; at: number } | undefined;

function forgetDicePlus() {
  readyCache = undefined;
}

/** Ask whether Dice+ is running for this player (the answer holds for a minute; ten if it's there). */
export async function isDicePlusReady(timeoutMs = 1200): Promise<boolean> {
  if (!inOwlbear) return false;
  if (readyCache && Date.now() - readyCache.at < (readyCache.value ? 600_000 : 60_000)) return readyCache.value;
  await whenReady();
  const requestId = randomId();
  const result = await new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      stop();
      resolve(false);
    }, timeoutMs);
    const stop = OBR.broadcast.onMessage(READY_CHANNEL, ({ data }) => {
      const d = data as { requestId?: string; ready?: boolean };
      if (d?.requestId === requestId && d.ready) {
        clearTimeout(timer);
        stop();
        resolve(true);
      }
    });
    OBR.broadcast
      .sendMessage(READY_CHANNEL, { requestId, timestamp: Date.now() }, { destination: "LOCAL" })
      .catch(() => {
        clearTimeout(timer);
        stop();
        resolve(false);
      });
  });
  readyCache = { value: result, at: Date.now() };
  return result;
}

interface DicePlusDie {
  diceType?: string;
  value?: number;
  kept?: boolean;
}

interface DicePlusResult {
  rollId?: string;
  result?: {
    rollId?: string;
    totalValue?: number;
    groups?: { diceType?: string; dice?: DicePlusDie[] }[];
  };
}

/** The faces that came up, by die size, in the order Dice+ lists them. */
export type Faces = Map<number, number[]>;

/** A result Dice+ sent, or undefined if this isn't one. */
export function readDiceResult(data: unknown): { rollId: string; faces: Faces } | undefined {
  const d = data as DicePlusResult | undefined;
  const rollId = d?.rollId ?? d?.result?.rollId;
  if (typeof rollId !== "string" || !d?.result) return undefined;
  const faces: Faces = new Map();
  for (const group of d.result.groups ?? []) {
    for (const die of group.dice ?? []) {
      const size = Number(String(die.diceType ?? group.diceType ?? "").replace(/^d/i, ""));
      if (!Number.isFinite(size) || typeof die.value !== "number") continue;
      const list = faces.get(size) ?? [];
      list.push(die.value);
      faces.set(size, list);
    }
  }
  return { rollId, faces };
}

/** Dice+ saying it couldn't roll (a warning isn't one). */
export function readDiceError(data: unknown): { rollId: string; error: string } | undefined {
  const d = data as { rollId?: string; error?: string; warning?: boolean } | undefined;
  if (typeof d?.rollId !== "string" || d.warning) return undefined;
  return { rollId: d.rollId, error: d.error || "Dice+ couldn't roll" };
}

/** Hand the faces back in the order the dice were asked for. */
export function dealFaces(requests: DiceRequest[], faces: Faces): { diceSize: number; values: number[] }[] {
  const pool = new Map([...faces].map(([size, list]) => [size, [...list]]));
  return requests.map((r) => ({ diceSize: r.diceSize, values: (pool.get(r.diceSize) ?? []).splice(0, r.number) }));
}

const TARGETS: Record<Visibility, string> = { public: "everyone", gm: "dm", self: "self", blind: "dm" };

export class DicePlusRoller implements DiceRoller {
  readonly isLocal = false;
  constructor(
    private player: { id: string; name: string },
    private visibility: Visibility,
    private opts: {
      timeoutMs?: number;
      /** Told each roll's id just before Dice+ is asked for it. */
      onAsk?: (rollId: string) => void;
    } = {},
  ) {}

  async rollBatch(requests: DiceRequest[], meta: RollMeta) {
    const notation = requestsToNotation(requests);
    if (!notation) return [];
    const rollId = randomId();
    this.opts.onAsk?.(rollId);
    const faces = await new Promise<Faces>((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        // It may have been removed from the room: ask again before the next roll
        forgetDicePlus();
        reject(new Error("Dice+ didn't answer in time"));
      }, this.opts.timeoutMs ?? 25_000);
      const stopResult = OBR.broadcast.onMessage(DICE_RESULT_CHANNEL, ({ data }) => {
        const r = readDiceResult(data);
        if (r?.rollId !== rollId) return;
        cleanup();
        resolve(r.faces);
      });
      const stopError = OBR.broadcast.onMessage(DICE_ERROR_CHANNEL, ({ data }) => {
        const r = readDiceError(data);
        if (r?.rollId !== rollId) return;
        cleanup();
        reject(new Error(r.error));
      });
      const cleanup = () => {
        clearTimeout(timer);
        stopResult();
        stopError();
      };
      OBR.broadcast
        .sendMessage(
          REQUEST_CHANNEL,
          {
            rollId,
            playerId: this.player.id,
            playerName: this.player.name,
            rollTarget: TARGETS[this.visibility],
            diceNotation: notation,
            showResults: false,
            timestamp: Date.now(),
            source: PLUGIN_ID,
            ...(meta.characterName ? { rollAs: meta.characterName.slice(0, 40) } : {}),
          },
          { destination: "LOCAL" },
        )
        .catch((err) => {
          cleanup();
          reject(err);
        });
    });
    return dealFaces(requests, faces);
  }
}
