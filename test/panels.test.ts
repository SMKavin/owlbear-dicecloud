// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { EDGE, MIN_HEIGHT, MIN_WIDTH, besideGeom, clampGeom, clampMove, defaultGeom, layerGeom, onScreen, resizeGeom } from "../src/ui/panels";

const screen = { width: 1600, height: 900 };

describe("pop-out panels", () => {
  it("first open down the right side, clear of Owlbear's tools, one below another", () => {
    expect(defaultGeom("log", screen, 0)).toEqual({ left: 1600 - 360 - 72, top: 64, width: 360, height: 520 });
    expect(defaultGeom("log", screen, 1)).toEqual({ left: 1600 - 360 - 72 - 28, top: 92, width: 360, height: 520 });
    // A small screen: the panel shrinks to fit
    expect(defaultGeom("sheet", { width: 400, height: 500 }, 0)).toMatchObject({ width: 360, height: 400 });
  });

  it("a page of the vault and the small player open beside what's there, not on it", () => {
    const laptop = { width: 1536, height: 735 };
    const notes = clampGeom(defaultGeom("notes", laptop, 0), laptop);
    expect(besideGeom("notes", laptop, [])).toEqual(notes);
    // Between the window behind the extension's button and a page, also when the page comes later
    const music = besideGeom("music", laptop, []);
    expect(besideGeom("music", laptop, [notes])).toEqual(music);
    expect(music.top).toBe(64);
    expect(music.left).toBeGreaterThanOrEqual(456);
    expect(music.left + music.width).toBeLessThanOrEqual(notes.left);
    // Places popped out: the page to the left of it
    const places = clampGeom(defaultGeom("places", screen, 0), screen);
    const page = besideGeom("notes", screen, [places]);
    expect(page.left + page.width).toBeLessThanOrEqual(places.left);
    // Under a short panel on a tall screen
    const log = { left: 456, top: 40, width: 700, height: 400 };
    expect(besideGeom("music", { width: 1600, height: 1200 }, [log])).toMatchObject({ left: 1148, top: 864 });
    // No room anywhere: still on the screen
    const small = { width: 700, height: 500 };
    const tight = besideGeom("music", small, [{ left: 0, top: 0, width: 700, height: 500 }]);
    expect(tight.left).toBeGreaterThanOrEqual(0);
    expect(tight.left + tight.width).toBeLessThanOrEqual(small.width);
  });

  it("are where Owlbear puts them: Owlbear moves a frame that would go off the screen back onto it", () => {
    // The panel in your room that looked like it jumped: asked for at 190, Owlbear had it at 69
    expect(onScreen({ left: 688, top: 190 }, { width: 378, height: 666 }, { width: 1536, height: 735 })).toEqual({ left: 688, top: 69 });
    expect(onScreen({ left: -40, top: 20 }, { width: 300, height: 300 }, screen)).toEqual({ left: 0, top: 20 });
  });

  it("are dragged over a layer that stays put at the top-left, as big as Owlbear allows", () => {
    expect(layerGeom(screen)).toEqual({ left: EDGE, top: EDGE, width: 1600 - 2 * EDGE, height: 900 - 2 * EDGE });
    // Owlbear's popovers can't be bigger than the window less 32 px
    expect(layerGeom(screen).width).toBe(1600 - 32);
  });

  it("are put wholly on that layer, at a size Owlbear can show", () => {
    const area = layerGeom(screen);
    expect(clampGeom({ left: 5000, top: -50, width: 100, height: 4000 }, screen)).toEqual({ left: area.left + area.width - MIN_WIDTH, top: area.top, width: MIN_WIDTH, height: area.height });
    expect(clampGeom({ left: -900, top: 2000, width: 400, height: 300 }, screen)).toEqual({ left: EDGE, top: area.top + area.height - 300, width: 400, height: 300 });
    expect(clampGeom({ left: 600, top: 200, width: 360, height: 520 }, screen)).toEqual({ left: 600, top: 200, width: 360, height: 520 });
  });

  it("while moved, stay on the layer", () => {
    const f = layerGeom(screen);
    expect(clampMove({ left: -500, top: 5000, width: 360, height: 520 }, f)).toEqual({ left: f.left, top: f.top + f.height - 520, width: 360, height: 520 });
    expect(clampMove({ left: 700, top: 250, width: 360, height: 520 }, f)).toEqual({ left: 700, top: 250, width: 360, height: 520 });
  });

  it("resize from any edge or corner, no smaller than the smallest size, on the layer", () => {
    const start = { left: 600, top: 200, width: 360, height: 520 };
    const f = layerGeom(screen);
    expect(resizeGeom(start, { r: true, b: true }, 40, 60, f)).toEqual({ left: 600, top: 200, width: 400, height: 580 });
    // The left edge moves the panel's left side, keeping its right side where it was
    expect(resizeGeom(start, { l: true }, -100, 0, f)).toEqual({ left: 500, top: 200, width: 460, height: 520 });
    expect(resizeGeom(start, { l: true }, 500, 0, f)).toEqual({ left: 960 - MIN_WIDTH, top: 200, width: MIN_WIDTH, height: 520 });
    expect(resizeGeom(start, { b: true }, 0, -900, f)).toEqual({ left: 600, top: 200, width: 360, height: MIN_HEIGHT });
    // Pulled past the layer: as far as it goes
    expect(resizeGeom(start, { r: true }, 5000, 0, f)).toEqual({ left: 600, top: 200, width: f.left + f.width - 600, height: 520 });
    expect(resizeGeom(start, { l: true }, -5000, 0, f)).toEqual({ left: f.left, top: 200, width: 960 - f.left, height: 520 });
    // Half pixels (pointers move in them) don't move the side that wasn't pulled
    for (const dx of [-3.5, -2.5, 0.5, 7.25]) {
      const g = resizeGeom(start, { l: true }, dx, 0, f);
      expect(g.left + g.width).toBe(960);
    }
    // Never bigger than the layer
    const r = resizeGeom({ left: f.left, top: f.top, width: 400, height: 400 }, { r: true, b: true }, 5000, 5000, f);
    expect(r).toEqual({ left: f.left, top: f.top, width: f.width, height: f.height });
  });
});
