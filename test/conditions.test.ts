// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import type { Item } from "@owlbear-rodeo/sdk";
import {
  CM_METADATA,
  conditionKey,
  conditionLabel,
  conditionsByToken,
  hasConcentratingMarker,
  markerFor,
  markerName,
  markersByToken,
  normalizeMarkerName,
  sortConditions,
  tokenConditions,
} from "../src/dm/conditionNames";
import { CONDITIONS_KEY } from "../src/obr/ids";

const CM = ["Blinded", "Concentrating", "Exhausted", "Prone", "Blessed", "Hunters Mark", "Incapacitated"];

function marker(id: string, on: string, name: string): Item {
  return { id, type: "IMAGE", name: `Condition Marker - ${name}`, layer: "ATTACHMENT", attachedTo: on, visible: true, metadata: { [CM_METADATA]: { enabled: true } } } as unknown as Item;
}
function token(id: string, stored: string[] = []): Item {
  return { id, type: "IMAGE", name: id, layer: "CHARACTER", visible: true, metadata: stored.length ? { [CONDITIONS_KEY]: stored } : {} } as unknown as Item;
}

describe("Condition Markers' names", () => {
  it("drops apostrophes and hyphens the way its API does", () => {
    expect(normalizeMarkerName("Concen-trating")).toBe("Concentrating");
    expect(normalizeMarkerName("Hunter's Mark")).toBe("Hunters Mark");
    expect(normalizeMarkerName("Bleeding_Out")).toBe("Bleeding Out");
    expect(markerName({ name: "Condition Marker - Un-conscious" } as Item)).toBe("Unconscious");
  });

  it("maps markers to conditions and back", () => {
    expect(conditionKey("Exhausted")).toBe("exhaustion");
    expect(conditionKey("Hunters Mark")).toBe("hunters mark");
    expect(markerFor("exhaustion", CM)).toBe("Exhausted");
    expect(markerFor("prone", CM)).toBe("Prone");
    expect(markerFor("petrified", CM)).toBeUndefined();
    expect(markerFor("prone", undefined)).toBeUndefined();
    expect(conditionLabel("hunters mark")).toBe("Hunter's Mark");
    expect(conditionLabel("prone")).toBe("Prone");
  });
});

describe("a token's conditions", () => {
  const items = [
    token("orc", ["poisoned"]),
    marker("m1", "orc", "Prone"),
    marker("m2", "orc", "Concen-trating"),
    marker("m3", "orc", "Blessed"),
    token("elf"),
    marker("m4", "elf", "Exhausted"),
    { ...marker("x", "orc", "Stunned"), metadata: {} } as unknown as Item,
  ];

  it("are the ones kept on it plus its markers, concentration aside", () => {
    const markers = markersByToken(items);
    expect(markers.get("orc")).toEqual(["Prone", "Concentrating", "Blessed"]);
    expect(tokenConditions(items[0], markers)).toEqual(["poisoned", "prone", "blessed"]);
    expect(hasConcentratingMarker("orc", markers)).toBe(true);
    expect(conditionsByToken(items).get("elf")).toEqual(["exhaustion"]);
  });

  it("list the 5e ones first, in their usual order", () => {
    expect(sortConditions(["blessed", "prone", "blinded", "prone"])).toEqual(["blinded", "prone", "blessed"]);
  });
});
