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
const RESULT_CHANNEL = `${PLUGIN_ID}/roll-result`;
const ERROR_CHANNEL = `${PLUGIN_ID}/roll-error`;

function randomId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

let readyCache: { value: boolean; at: number } | undefined;

/** Ask whether Dice+ is running for this player (cached for a minute). */
export async function isDicePlusReady(timeoutMs = 1200): Promise<boolean> {
  if (!inOwlbear) return false;
  if (readyCache && Date.now() - readyCache.at < 60_000) return readyCache.value;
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

const TARGETS: Record<Visibility, string> = { public: "everyone", gm: "dm", self: "self", blind: "dm" };

export class DicePlusRoller implements DiceRoller {
  readonly isLocal = false;
  constructor(
    private player: { id: string; name: string },
    private visibility: Visibility,
    private timeoutMs = 25_000,
  ) {}

  async rollBatch(requests: DiceRequest[], meta: RollMeta) {
    const notation = requestsToNotation(requests);
    if (!notation) return [];
    const rollId = randomId();
    const faces = await new Promise<Map<number, number[]>>((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error("Dice+ didn't answer in time"));
      }, this.timeoutMs);
      const stopResult = OBR.broadcast.onMessage(RESULT_CHANNEL, ({ data }) => {
        const d = data as DicePlusResult;
        if (d?.rollId !== rollId && d?.result?.rollId !== rollId) return;
        cleanup();
        const bySize = new Map<number, number[]>();
        for (const group of d.result?.groups ?? []) {
          for (const die of group.dice ?? []) {
            const size = Number(String(die.diceType ?? group.diceType ?? "").replace(/^d/i, ""));
            if (!Number.isFinite(size) || typeof die.value !== "number") continue;
            const list = bySize.get(size) ?? [];
            list.push(die.value);
            bySize.set(size, list);
          }
        }
        resolve(bySize);
      });
      const stopError = OBR.broadcast.onMessage(ERROR_CHANNEL, ({ data }) => {
        const d = data as { rollId?: string; error?: string; warning?: boolean };
        if (d?.rollId !== rollId || d.warning) return;
        cleanup();
        reject(new Error(d.error || "Dice+ couldn't roll"));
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
    // Hand the faces back in request order
    return requests.map((r) => {
      const pool = faces.get(r.diceSize) ?? [];
      return { diceSize: r.diceSize, values: pool.splice(0, r.number) };
    });
  }
}
