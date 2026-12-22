// @vitest-environment jsdom
/** An error on one page leaves the rest of the extension usable. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Safe } from "../src/ui/Safe";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let broken = true;
function Page({ name }: { name: string }) {
  if (broken) throw new Error(`no ${name}`);
  return h("p", null, `${name} is here`);
}

describe("an error while a page is drawn", () => {
  let root: Root;
  let box: HTMLElement;
  beforeEach(() => {
    broken = true;
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    box = document.body.appendChild(document.createElement("div"));
    root = createRoot(box);
  });
  afterEach(() => {
    act(() => root.unmount());
    box.remove();
    vi.restoreAllMocks();
  });
  const show = (page: string) =>
    act(() => root.render(h("div", null, h("nav", null, "pages"), h(Safe, { what: "The turn order", of: page, children: h(Page, { name: page }) }))));

  it("says so there, and keeps what's around it", () => {
    show("fight");
    expect(box.textContent).toContain("pages");
    expect(box.textContent).toContain("The turn order couldn't be shown.");
    expect(box.textContent).toContain("no fight");
  });

  it("goes away with Try again once it can be drawn", () => {
    show("fight");
    broken = false;
    const again = [...box.querySelectorAll("button")].find((b) => b.textContent === "Try again")!;
    act(() => again.click());
    expect(box.textContent).toContain("fight is here");
  });

  it("doesn't stick to another page", () => {
    show("fight");
    broken = false;
    show("log");
    expect(box.textContent).toContain("log is here");
    expect(box.textContent).not.toContain("couldn't be shown");
  });
});
