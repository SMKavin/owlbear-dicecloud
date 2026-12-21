// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { DRAG_MARGIN, MIN_HEIGHT, MIN_WIDTH, clampGeom, clampMove, clampSize, defaultGeom, dragMargins, frameAround } from "../src/ui/panels";

const screen = { width: 1600, height: 900 };

describe("pop-out panels", () => {
  it("first open down the right side, clear of Owlbear's tools, one below another", () => {
    expect(defaultGeom("log", screen, 0)).toEqual({ left: 1600 - 360 - 72, top: 64, width: 360, height: 520 });
    expect(defaultGeom("log", screen, 1)).toEqual({ left: 1600 - 360 - 72 - 28, top: 92, width: 360, height: 520 });
    // A small screen: the panel shrinks to fit
    expect(defaultGeom("sheet", { width: 400, height: 500 }, 0)).toMatchObject({ width: 360, height: 400 });
  });

  it("stay on the screen, at least their title bar", () => {
    expect(clampGeom({ left: 5000, top: -50, width: 100, height: 4000 }, screen)).toEqual({ left: 1480, top: 0, width: MIN_WIDTH, height: 884 });
    expect(clampGeom({ left: -900, top: 2000, width: 400, height: 300 }, screen)).toEqual({ left: -280, top: 852, width: 400, height: 300 });
  });

  it("get a see-through margin while moved, as far as the screen allows", () => {
    const g = { left: 60, top: 300, width: 360, height: 520 };
    expect(dragMargins(g, screen, "move")).toEqual({ l: 60, t: DRAG_MARGIN, r: DRAG_MARGIN, b: 80 });
    expect(frameAround(g, dragMargins(g, screen, "move"))).toEqual({ left: 0, top: 160, width: 360 + 60 + DRAG_MARGIN, height: 520 + DRAG_MARGIN + 80 });
    // Resizing pulls only the bottom-right corner
    expect(dragMargins(g, screen, "size")).toEqual({ l: 0, t: 0, r: DRAG_MARGIN, b: 80 });
  });

  it("while moved, keep their frame on the screen", () => {
    const m = { l: 100, t: 100, r: 100, b: 100 };
    expect(clampMove({ left: -500, top: 5000, width: 360, height: 520 }, m, screen)).toEqual({ left: 100, top: 900 - 520 - 100, width: 360, height: 520 });
  });

  it("while resized, stay at least the smallest size and on the screen", () => {
    expect(clampSize({ left: 1400, top: 700, width: 10, height: 10 }, screen)).toEqual({ left: 1400, top: 700, width: MIN_WIDTH, height: MIN_HEIGHT });
    expect(clampSize({ left: 1000, top: 100, width: 900, height: 900 }, screen)).toEqual({ left: 1000, top: 100, width: 600, height: 800 });
  });
});
