// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { FRAME_GAP, MIN_HEIGHT, MIN_WIDTH, PANEL_GAP, clampGeom, clampMove, defaultGeom, dragFrame, onScreen, resizeGeom } from "../src/ui/panels";

const screen = { width: 1600, height: 900 };

describe("pop-out panels", () => {
  it("first open down the right side, clear of Owlbear's tools, one below another", () => {
    expect(defaultGeom("log", screen, 0)).toEqual({ left: 1600 - 360 - 72, top: 64, width: 360, height: 520 });
    expect(defaultGeom("log", screen, 1)).toEqual({ left: 1600 - 360 - 72 - 28, top: 92, width: 360, height: 520 });
    // A small screen: the panel shrinks to fit
    expect(defaultGeom("sheet", { width: 400, height: 500 }, 0)).toMatchObject({ width: 360, height: 400 });
  });

  it("are where Owlbear puts them: wholly on the screen, a little smaller than it", () => {
    expect(clampGeom({ left: 5000, top: -50, width: 100, height: 4000 }, screen)).toEqual({ left: 1600 - MIN_WIDTH, top: 0, width: MIN_WIDTH, height: 900 - PANEL_GAP });
    expect(clampGeom({ left: -900, top: 2000, width: 400, height: 300 }, screen)).toEqual({ left: 0, top: 600, width: 400, height: 300 });
    // The panel in your room that looked like it jumped: asked for at 190, Owlbear had it at 69
    expect(onScreen({ left: 688, top: 190 }, { width: 378, height: 666 }, { width: 1536, height: 735 })).toEqual({ left: 688, top: 69 });
  });

  it("are dragged in the biggest frame Owlbear allows, which takes in the panel where it is", () => {
    const f = dragFrame({ left: 600, top: 200, width: 360, height: 520 }, screen);
    expect(f).toEqual({ left: FRAME_GAP / 2, top: FRAME_GAP / 2, width: 1600 - FRAME_GAP, height: 900 - FRAME_GAP });
    // Against an edge, the frame shifts to take the panel in
    expect(dragFrame({ left: 1240, top: 0, width: 360, height: 900 - PANEL_GAP }, screen)).toMatchObject({ left: FRAME_GAP, top: 0 });
    expect(dragFrame({ left: 0, top: 900 - 520, width: 360, height: 520 }, screen)).toMatchObject({ left: 0, top: FRAME_GAP });
    // Pulling an edge, the frame reaches the screen's edge on that side (where the pointer is going)
    const mid = { left: 600, top: 200, width: 360, height: 520 };
    expect(dragFrame(mid, screen, { r: true, b: true })).toMatchObject({ left: FRAME_GAP, top: FRAME_GAP });
    expect(dragFrame(mid, screen, { l: true })).toMatchObject({ left: 0, top: FRAME_GAP / 2 });
    // ...as far as it can while still taking in the panel
    expect(dragFrame({ left: 10, top: 200, width: 360, height: 520 }, screen, { r: true })).toMatchObject({ left: 10 });
    // The frame is always bigger than any panel, so the page can tell the two apart
    const biggest = clampGeom({ left: 0, top: 0, width: 9999, height: 9999 }, screen);
    const big = dragFrame(biggest, screen);
    expect(big.width - biggest.width).toBeGreaterThanOrEqual(8);
    expect(big.height - biggest.height).toBeGreaterThanOrEqual(8);
  });

  it("while moved, stay inside that frame", () => {
    const f = dragFrame({ left: 600, top: 200, width: 360, height: 520 }, screen);
    expect(clampMove({ left: -500, top: 5000, width: 360, height: 520 }, f)).toEqual({ left: f.left, top: f.top + f.height - 520, width: 360, height: 520 });
    expect(clampMove({ left: 700, top: 250, width: 360, height: 520 }, f)).toEqual({ left: 700, top: 250, width: 360, height: 520 });
  });

  it("resize from any edge or corner, no smaller than the smallest size, inside the frame", () => {
    const start = { left: 600, top: 200, width: 360, height: 520 };
    const f = dragFrame(start, screen);
    expect(resizeGeom(start, { r: true, b: true }, 40, 60, f, screen)).toEqual({ left: 600, top: 200, width: 400, height: 580 });
    // The left edge moves the panel's left side, keeping its right side where it was
    expect(resizeGeom(start, { l: true }, -100, 0, f, screen)).toEqual({ left: 500, top: 200, width: 460, height: 520 });
    expect(resizeGeom(start, { l: true }, 500, 0, f, screen)).toEqual({ left: 960 - MIN_WIDTH, top: 200, width: MIN_WIDTH, height: 520 });
    expect(resizeGeom(start, { b: true }, 0, -900, f, screen)).toEqual({ left: 600, top: 200, width: 360, height: MIN_HEIGHT });
    // Pulled past the frame: as far as the frame goes
    expect(resizeGeom(start, { r: true }, 5000, 0, f, screen)).toEqual({ left: 600, top: 200, width: f.left + f.width - 600, height: 520 });
    expect(resizeGeom(start, { l: true }, -5000, 0, f, screen)).toEqual({ left: f.left, top: 200, width: 960 - f.left, height: 520 });
    // Half pixels (pointers move in them) don't move the side that wasn't pulled
    for (const dx of [-3.5, -2.5, 0.5, 7.25]) {
      const g = resizeGeom(start, { l: true }, dx, 0, f, screen);
      expect(g.left + g.width).toBe(960);
    }
    // Never as big as the frame itself
    const r = resizeGeom({ left: f.left, top: f.top, width: 400, height: 400 }, { r: true, b: true }, 5000, 5000, f, screen);
    expect(r.width).toBe(1600 - PANEL_GAP);
    expect(r.height).toBe(900 - PANEL_GAP);
  });
});
