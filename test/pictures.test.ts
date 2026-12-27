// @vitest-environment jsdom
/**
 * The pictures Condition Markers puts on a token for the effects its
 * creature keeps itself: they come and go with the effects.
 */
import type { Item } from "@owlbear-rodeo/sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@owlbear-rodeo/sdk", () => import("./fakeOwlbear"));

import { table } from "./fakeOwlbear";
import { CM_ID, CM_METADATA, MARKER_PREFIX } from "../src/dm/conditionNames";
import { setTokenCondition, showOwnEffects } from "../src/dm/conditions";
import { SHOWN_KEY, shownForEffects } from "../src/dm/instances";
import { resetMarkerCheck } from "../src/obr/conditionMarkers";
import { type OwnEffect, ownFrom } from "../src/sheet/ownEffects";

// Condition Markers, as far as it's asked here
table.obr.broadcast.onMessage(`${CM_ID}/api.request`, (e) => {
  const answer = (data: unknown) => table.say(`${CM_ID}/api.response`, data, table.me);
  const { action, data } = e.data as { action: string; data?: { tokenId: string; condition: string } };
  if (action === "getAvailableConditions") return answer({ action, success: true, data: { conditions: ["Blessed", "Prone"] } });
  const { tokenId, condition } = data!;
  const name = `${MARKER_PREFIX}${condition}`;
  if (action === "addCondition") {
    const marker = { id: `m-${Math.random()}`, type: "IMAGE", name, layer: "ATTACHMENT", attachedTo: tokenId, visible: true, metadata: { [CM_METADATA]: { enabled: true } } } as unknown as Item;
    table.setItems([...table.items, marker]);
  } else table.setItems(table.items.filter((i) => !(i.attachedTo === tokenId && i.name === name)));
  answer({ action, success: true, data });
});

/** The token: another one in each test, since the browser remembers what it put on them. */
let pc = "";
const bless = (): OwnEffect[] => [{ ...ownFrom({ name: "Bless" }), id: "e1", at: 1 }];
const show = async (effects: OwnEffect[]) => {
  await showOwnEffects(structuredClone(table.item(pc)), effects);
  await table.settle();
};
const pictures = () => table.items.filter((i) => i.attachedTo === pc).map((i) => i.name.slice(MARKER_PREFIX.length));
const noted = () => shownForEffects(table.item(pc).metadata);
const loseTheNote = () => table.edit(pc, (i) => delete i.metadata[SHOWN_KEY]);

beforeEach(() => {
  table.reset();
  resetMarkerCheck();
  pc = `pc-${Math.random()}`;
  table.setItems([{ id: pc, type: "IMAGE", name: "Thorin", layer: "CHARACTER", visible: true, metadata: {} } as unknown as Item]);
});

describe("pictures for a creature's own effects", () => {
  it("come and go with them", async () => {
    await show(bless());
    expect([pictures(), noted()]).toEqual([["Blessed"], ["blessed"]]);
    await show([]);
    expect([pictures(), noted()]).toEqual([[], []]);
  });

  it("stay off once somebody took them off there", async () => {
    await show(bless());
    await setTokenCondition(pc, "blessed", false);
    await show(bless());
    expect(pictures()).toEqual([]);
  });

  // Two browsers that write on one token at the same moment undo each other: Owlbear is sent all of its metadata
  it("go with the effect though the note about them got lost", async () => {
    await show(bless());
    expect(pictures()).toEqual(["Blessed"]);
    loseTheNote();
    await show([]);
    expect(pictures()).toEqual([]);
  });

  it("are noted once more when the note got lost", async () => {
    await show(bless());
    loseTheNote();
    await show(bless());
    expect([pictures(), noted()]).toEqual([["Blessed"], ["blessed"]]);
  });

  it("leave a condition alone that somebody else put on it", async () => {
    await setTokenCondition(pc, "prone", true);
    await show(bless());
    await show([]);
    await show([]);
    expect(pictures()).toEqual(["Prone"]);
  });
});
