// @vitest-environment jsdom
/** GM Vault's file, finding its pages, and cleaning a page's text. */
import { describe, expect, it } from "vitest";
import { type Vault, type VaultPage, findPage, readVault, searchPages } from "../src/dm/vault";
import { cleanPage, cleanStyle, markLinks } from "../src/dm/vaultHtml";
import { renderMarkdown } from "../src/ui/Markdown";
import { gmVaultUrl, linkedPage, pageLink } from "../src/obr/gmVault";

const page = (id: string, name: string, more: object = {}) => ({ type: "page", id, name, htmlContent: `<p>${name}</p>`, ...more });
const folder = (name: string, ...items: object[]) => ({ type: "category", id: `f-${name}`, name, items });
const file = (x: unknown) => JSON.stringify(x);
const names = (pages: VaultPage[]) => pages.map((p) => [...p.path, p.name].join(" / "));

describe("a file of GM Vault", () => {
  it("has folders in folders, and pages with a text or an address", () => {
    const { pages, texts } = readVault(
      file({
        categories: [
          folder("Low Ford", page("ford", "Low Ford"), folder("People", page("berta", "Berta"), { type: "page", id: "n1", name: "Radek", url: "https://www.notion.so/Radek-0123", visibleToPlayers: true, blockTypes: ["quote"] })),
          folder("Rules", { type: "page", id: "", name: "Resting", htmlContent: "<p>Eight hours.</p>" }),
        ],
        pages: [page("top", "Start here")],
      }),
    );
    expect(names(pages)).toEqual(["Start here", "Low Ford / Low Ford", "Low Ford / People / Berta", "Low Ford / People / Radek", "Rules / Resting"]);
    expect(texts.get("berta")).toBe("<p>Berta</p>");
    expect(pages[3]).toEqual({ id: "n1", name: "Radek", path: ["Low Ford", "People"], url: "https://www.notion.so/Radek-0123", blockTypes: ["quote"] });
    // Its texts aren't in the list, which is read all the time
    expect(JSON.stringify(pages)).not.toContain("Eight hours");
  });

  it("can have the older shape", () => {
    const { pages } = readVault(file({ categories: [{ name: "Town", pages: [{ name: "Inn", url: "https://www.notion.so/inn" }], categories: [{ name: "Shops", pages: [{ name: "Smith", url: "https://example.org/smith" }], categories: [] }] }] }));
    expect(names(pages)).toEqual(["Town / Inn", "Town / Shops / Smith"]);
    // An id that's the same when the file is loaded again
    expect(pages[1].id).toBe("page/Town/Shops/Smith");
  });

  it("leaves out what has no name or nothing to show, and tells two pages with one id apart", () => {
    const { pages, texts } = readVault(file({ categories: [folder("A", page("x", "One"), page("x", "Two"), page("y", " "), { type: "page", id: "z", name: "Empty" }, null as never, "text" as never)] }));
    expect(pages.map((p) => p.id)).toEqual(["x", "x/2"]);
    expect(texts.get("x/2")).toBe("<p>Two</p>");
  });

  it("takes no address that isn't one of the web", () => {
    const { pages } = readVault(file({ categories: [folder("A", { type: "page", id: "x", name: "Runs", url: "javascript:alert(1)" }, { type: "page", id: "y", name: "Inn", url: " https://www.notion.so/Inn " }, page("z", "Text", { url: "data:text/html,hi" }))] }));
    expect(pages.map((p) => [p.id, p.url])).toEqual([
      ["y", "https://www.notion.so/Inn"],
      ["z", undefined],
    ]);
  });

  it("gives nothing but its pages: settings, or a token that somebody left in it, aren't kept", () => {
    const read = readVault(file({ version: 3, settings: { notionToken: "made-up" }, token: "made-up", categories: [folder("A", page("x", "One", { token: "made-up" }))] }));
    expect(JSON.stringify([read.pages, [...read.texts]])).toBe('[[{"id":"x","name":"One","path":["A"]}],[["x","<p>One</p>"]]]');
  });

  it("says what's wrong with another file", () => {
    expect(() => readVault('- name: "1"\n  description: The Yard')).toThrow(/places of a scene/);
    expect(() => readVault("PK\u0003\u0004")).toThrow(/isn't a file of GM Vault/);
    expect(() => readVault('{"categories": [')).toThrow(/part of one/);
    expect(() => readVault('{"monsters": []}')).toThrow(/no pages in this file/);
    expect(() => readVault("[]")).toThrow(/no pages in this file/);
  });
});

describe("finding a page", () => {
  const pages: VaultPage[] = [
    ["mill", "🏚️ The Old Mill: the whole of it", "The Old Mill"],
    ["mill-1", "Mill 1. The Yard", "The Old Mill"],
    ["mill-10", "Mill 10. The Attic", "The Old Mill"],
    ["yard", "The Yard", "Castle"],
    ["yard2", "The Yard", "Harbour"],
    ["berta", "Berta, the miller", "People"],
  ].map(([id, name, path]) => ({ id, name, path: [path] }));

  it("goes by its name, however it's typed", () => {
    expect(findPage(pages, "mill 1.  the yard")?.id).toBe("mill-1");
    expect(findPage(pages, "The Old Mill, the whole of it")?.id).toBe("mill");
    expect(findPage(pages, "Berta the Miller")?.id).toBe("berta");
  });
  it("goes by the folder in front, where two have one name", () => {
    expect(findPage(pages, "Harbour / The Yard")?.id).toBe("yard2");
    expect(findPage(pages, "The Yard")?.id).toBe("yard");
  });
  it("takes the beginning of a name only if it can't be another", () => {
    expect(findPage(pages, "Berta")?.id).toBe("berta");
    expect(findPage(pages, "Mill 1")).toBeUndefined();
    expect(findPage(pages, "Radek")).toBeUndefined();
    expect(findPage(pages, "?")).toBeUndefined();
  });
  it("searches names first, then folders", () => {
    expect(searchPages(pages, "yard").map((p) => p.id)).toEqual(["mill-1", "yard", "yard2"]);
    expect(searchPages(pages, "castle yard").map((p) => p.id)).toEqual(["yard"]);
    expect(searchPages(pages, " ")).toEqual([]);
  });
});

describe("GM Vault's links on tokens and maps", () => {
  const vault: Vault = { file: "x.json", at: 0, pages: [{ id: "berta", name: "Berta", path: [] }] };
  const link = (metadata: Record<string, unknown>) => pageLink({ metadata });
  it("have a page's id, or the address in older ones", () => {
    expect(link({})).toBeUndefined();
    expect(linkedPage(link({ "com.dmscreen/pageId": "berta" })!, vault.pages)?.name).toBe("Berta");
    expect(linkedPage(link({ "com.dmscreen/pageId": "gone" })!, vault.pages)).toBeUndefined();
    expect(linkedPage(link({ "com.dmscreen/pageUrl": "https://www.notion.so/x", "com.dmscreen/pageName": "The Inn" })!, [])).toEqual({ id: "https://www.notion.so/x", name: "The Inn", path: [], url: "https://www.notion.so/x" });
  });
  it("aren't followed to an address that isn't one of the web", () => {
    expect(link({ "com.dmscreen/pageUrl": "javascript:alert(1)", "com.dmscreen/pageName": "The Inn" })).toBeUndefined();
  });
  it("open in its own window, with the address encoded twice", () => {
    const url = new URL(gmVaultUrl({ name: "Berta & Co", url: "https://www.notion.so/Berta-1?pvs=4&x=ä" }));
    expect(url.origin).toBe("https://owlbear-gm-vault.netlify.app");
    expect(url.searchParams.get("modal")).toBe("true");
    expect(decodeURIComponent(url.searchParams.get("url")!)).toBe("https://www.notion.so/Berta-1?pvs=4&x=ä");
    expect(decodeURIComponent(url.searchParams.get("name")!)).toBe("Berta & Co");
  });
});

describe("cleaning a page", () => {
  const clean = (html: string) => cleanPage(html, (id) => (id === "berta" ? { id } : id === "radek" ? { id, url: "https://www.notion.so/Radek-0123" } : undefined)).html;

  it("takes out everything that could run", () => {
    const dirty = `
      <p onclick="steal()">Hello <script>steal()</script><b onmouseover=steal()>there</b></p>
      <img src=x onerror=steal()><svg onload=steal()><script>steal()</script></svg>
      <a href="javascript:steal()">one</a><a href="JaVa\tScript:steal()">two</a><a href="data:text/html,<script>steal()</script>">three</a><a href="vbscript:steal()">four</a>
      <form action="https://evil.example"><input name="password"><button>Send</button></form>
      <object data="https://evil.example"></object><embed src="https://evil.example"><link rel="stylesheet" href="https://evil.example/x.css"><meta http-equiv="refresh" content="0;url=https://evil.example"><base href="https://evil.example">
      <style>* { display: none }</style><math><mtext><mglyph><style><img src=x onerror=steal()></style></mglyph></mtext></math>
      <iframe srcdoc="<script>steal()</script>"></iframe><iframe src="javascript:steal()"></iframe><details open ontoggle=steal()><summary>x</summary>y</details>`;
    const html = clean(dirty);
    expect(html).not.toMatch(/steal|evil|script|onerror|onload|onclick|ontoggle|<form|<object|<embed|<link|<meta|<base|<style|<svg|<iframe|password/i);
    expect(html).toContain("Hello");
    expect(html).toContain("there");
    expect(html).toContain("<details open");
  });

  it("keeps frames only if they're videos", () => {
    const html = clean(`<iframe src="https://www.youtube.com/embed/xNN7iTA57jM?autoplay=1"></iframe><iframe src="https://evil.example/embed/xNN7iTA57jM"></iframe><iframe src="https://www.youtube.com.evil.example/embed/xNN7iTA57jM"></iframe>`);
    const box = document.createElement("div");
    box.innerHTML = html;
    const frames = [...box.querySelectorAll("iframe")];
    expect(frames.map((f) => f.src)).toEqual(["https://www.youtube.com/embed/xNN7iTA57jM?rel=0"]);
    expect(frames[0].getAttribute("referrerpolicy")).toBe("strict-origin-when-cross-origin");
    // The others become a link to them
    expect([...box.querySelectorAll("a")].map((a) => a.textContent)).toEqual(["evil.example", "www.youtube.com.evil.example"]);
  });

  it("isn't stopped by a frame that leads nowhere", () => {
    expect(clean(`<p>a</p><iframe src="https://"></iframe><iframe src="https://[x]"></iframe><iframe></iframe><p>b</p>`)).toBe("<p>a</p><p>b</p>");
  });

  it("makes a picture one to click if it can be shown large", () => {
    const box = document.createElement("div");
    box.innerHTML = clean(`<img src="https://example.org/a.png"><img src="data:image/png;base64,iVBORw0KGgo="><a href="https://example.org"><img src="https://example.org/b.png"></a>`);
    expect([...box.querySelectorAll("img")].map((i) => i.getAttribute("role"))).toEqual(["button", null, null]);
  });

  it("keeps the colours, and nothing that could lie over the window or call home", () => {
    expect(cleanStyle("color:#ea9999;border-left:4px solid #ea9999;background:#ea99991f;border-radius:4px;padding:3px 10px;margin:22px 0 8px")).toBe(
      "color:#ea9999;border-left:4px solid #ea9999;background:#ea99991f;border-radius:4px;padding:3px 10px;margin:22px 0 8px",
    );
    expect(cleanStyle("position:fixed;inset:0;z-index:9;transform:scale(9);color:red")).toBe("color:red");
    expect(cleanStyle("background:url(https://evil.example/x);background-color:\\75rl(x);color:expression(steal());width:50%")).toBe("width:50%");
    expect(clean(`<p class="overlay notion-callout dialog" id="root" style="position:absolute">x</p>`)).toBe(`<p class="notion-callout">x</p>`);
  });

  it("keeps tables and lists as they are", () => {
    const html = `<table class="notion-table"><tbody><tr><td colspan="2">a</td></tr></tbody></table><ol start="3"><li>b</li></ol>`;
    expect(clean(html)).toBe(html);
    expect(clean(`<input type="checkbox" checked onclick="steal()"> done`)).toBe(`<input type="checkbox" checked="" disabled=""> done`);
  });

  it("turns links to pages into ours, and says which page is missing", () => {
    const mention = (id: string, name: string) => `<span class="notion-mention notion-mention--link" role="button" tabindex="0" data-mention-page-id="${id}" data-mention-page-name="${name}">${name}</span>`;
    const box = document.createElement("div");
    box.innerHTML = clean(mention("berta", "Berta") + mention("nobody", "Nobody"));
    const [berta, nobody] = [...box.querySelectorAll<HTMLElement>("span")];
    expect([berta.dataset.page, berta.className, berta.tabIndex]).toEqual(["berta", "vp-page-link", 0]);
    expect([nobody.dataset.page, nobody.className]).toEqual([undefined, "vp-gone"]);
    expect(nobody.title).toMatch(/isn't among/);
    // One that only has an address opens in GM Vault's window: beside it is the way for when that doesn't work
    box.innerHTML = clean(mention("radek", "Radek"));
    expect([...box.children].map((e) => [e.className, e.getAttribute("href"), e.getAttribute("target")])).toEqual([
      ["vp-page-link", null, null],
      ["vp-tab", "https://www.notion.so/Radek-0123", "_blank"],
    ]);
  });

  it("says of other links where they lead", () => {
    const box = document.createElement("div");
    box.innerHTML = clean(`<a href="https://youtu.be/xNN7iTA57jM">forest</a><a href="https://example.org/map.PNG?x=1">map</a><a href="https://example.org">site</a>`);
    expect([...box.querySelectorAll("a")].map((a) => [a.className, a.title, a.rel, a.target])).toEqual([
      ["to-link to-video", "Plays over the map", "noopener noreferrer", "_blank"],
      ["to-link to-picture", "Shows it large", "noopener noreferrer", "_blank"],
      ["to-link to-tab", "Opens a new tab", "noopener noreferrer", "_blank"],
    ]);
  });

  it("notices colours that are made for a dark page", () => {
    const dark = (html: string) => cleanPage(html, () => undefined).dark;
    expect(dark(`<h2 style="color:#c3cbdc">A</h2><p style="color:#ffd966">B</p><p style="color:#a00">C</p>`)).toBe(true);
    expect(dark(`<p style="color:#7a1f1f">C</p><p>D</p>`)).toBe(false);
    expect(dark(`<p>Plain</p>`)).toBe(false);
  });
});

describe("the text of a place, or a message in the log", () => {
  it("can't lie over the window, play something by itself or look like a part of it", () => {
    const html = renderMarkdown(`**Hello** <div class="picture-viewer" id="root">there</div><audio autoplay loop src="https://evil.example/a.mp3"></audio><video autoplay><source src="https://evil.example/a.mp4"></video><dialog open>x</dialog><a href="https://example.org">site</a>`);
    expect(html).toContain("<strong>Hello</strong>");
    expect(html).toContain("there");
    expect(html).toContain(`href="https://example.org"`);
    expect(html).not.toMatch(/class=|id=|<audio|<video|<source|<dialog|evil/);
  });

  it("has links that lead out of our own site, or none", () => {
    const box = document.createElement("div");
    box.innerHTML = renderMarkdown("[forest](youtu.be/xNN7iTA57jM) [rules](www.example.org) [map](maps.example.org/mill) [nowhere](background.html) [there](#there) [mail](mailto:a@example.org)");
    markLinks(box);
    expect([...box.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["https://youtu.be/xNN7iTA57jM", "https://www.example.org", "https://maps.example.org/mill", null, null, "mailto:a@example.org"]);
    expect(box.querySelector("a")!.className).toContain("to-video");
  });
});
