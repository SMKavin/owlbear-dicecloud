// @vitest-environment jsdom
/** The small window on the map that asks for a roll: when it opens. */
import "fake-indexeddb/auto";
import OBR, { type Item } from "@owlbear-rodeo/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@owlbear-rodeo/sdk", () => import("./fakeOwlbear"));
const scene = vi.hoisted(() => ({ now: { ready: true, loaded: true, items: [] as unknown[], metadata: {} as Record<string, unknown> }, listeners: new Set<() => void>() }));
vi.mock("../src/ui/sceneStore", () => ({
  getSceneSnapshot: () => scene.now,
  subscribeScene: (f: () => void) => {
    scene.listeners.add(f);
    return () => scene.listeners.delete(f);
  },
}));
vi.mock("../src/ui/panels", () => ({ screenSize: async () => ({ width: 1280, height: 800 }) }));

import { LINK_KEY } from "../src/obr/ids";
import { CALLS_KEY } from "../src/obr/openCalls";
import { startRollPrompts, turnOff } from "../src/obr/rollPrompt";

const open = vi.fn(async () => undefined);
const asks = (...ids: string[]) => {
  scene.now = { ...scene.now, metadata: { [CALLS_KEY]: ids.map((id) => ({ id, at: 1, title: "Fireball", asked: { kind: "save", ability: "dexterity" }, who: [{ p: "p2", c: "ch-ben", n: "Ben" }] })) } };
  for (const f of scene.listeners) f();
};
let stop: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  localStorage.setItem("dcs.characters", JSON.stringify([{ id: "ch-ben", name: "Ben", addedAt: 1 }]));
  (OBR as unknown as { popover: unknown }).popover = { open };
  open.mockClear();
  const ben = { id: "ben", type: "IMAGE", name: "Ben", visible: true, layer: "CHARACTER", metadata: { [LINK_KEY]: { characterId: "ch-ben", name: "Ben", ownerId: "p2" } } } as unknown as Item;
  scene.now = { ready: true, loaded: true, items: [ben], metadata: {} };
  stop = startRollPrompts(() => ({ id: "p2", name: "Ben", color: "#00f", role: "PLAYER", roomId: "room-1" }));
});
afterEach(() => {
  stop();
  vi.useRealTimers();
});

describe("the window that asks for a roll", () => {
  it("opens once there's something to roll, and not for nothing", async () => {
    await vi.advanceTimersByTimeAsync(3000);
    expect(open).not.toHaveBeenCalled();
    asks("c1");
    await vi.advanceTimersByTimeAsync(500);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("opens again for the next one, even if the first was over in a moment", async () => {
    asks("c1");
    await vi.advanceTimersByTimeAsync(500);
    asks();
    await vi.advanceTimersByTimeAsync(400);
    asks("c2");
    await vi.advanceTimersByTimeAsync(400);
    // (The first one may still be opening)
    expect(open).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(3000);
    expect(open).toHaveBeenCalledTimes(2);
  });

  it("stays closed for what was closed", async () => {
    asks("c1");
    await vi.advanceTimersByTimeAsync(500);
    turnOff(["call:c1:ch-ben"]);
    await vi.advanceTimersByTimeAsync(5000);
    asks("c1");
    await vi.advanceTimersByTimeAsync(5000);
    expect(open).toHaveBeenCalledTimes(1);
  });
});
