/** What a web address leads to. */
import { describe, expect, it } from "vitest";
import { linkKind, pictureUrl, playerUrl, videoOf } from "../src/dm/links";

describe("links", () => {
  const ID = "xNN7iTA57jM";
  it("knows YouTube's addresses, with the time and the list in them", () => {
    for (const url of [`https://youtu.be/${ID}`, `https://www.youtube.com/watch?v=${ID}`, `https://m.youtube.com/watch?feature=x&v=${ID}`, `https://music.youtube.com/watch?v=${ID}`, `https://www.youtube.com/shorts/${ID}`, `https://www.youtube.com/live/${ID}?si=x`, `https://www.youtube-nocookie.com/embed/${ID}`])
      expect(videoOf(url), url).toEqual({ id: ID, start: 0 });
    expect(videoOf(`https://youtu.be/${ID}?t=1m30s`)?.start).toBe(90);
    expect(videoOf(`https://youtu.be/${ID}?t=1h2m3s`)?.start).toBe(3723);
    expect(videoOf(`https://www.youtube.com/watch?v=${ID}&t=95`)?.start).toBe(95);
    expect(videoOf(`https://www.youtube.com/watch?v=${ID}#t=40s`)?.start).toBe(40);
    expect(videoOf("https://www.youtube.com/playlist?list=PLabcdefghijklmnop")).toEqual({ list: "PLabcdefghijklmnop", start: 0 });
    expect(videoOf(`https://www.youtube.com/watch?v=${ID}&list=PLabcdefghijklmnop`)).toEqual({ id: ID, list: "PLabcdefghijklmnop", start: 0 });
    // A mix YouTube made up can't be played elsewhere
    expect(videoOf(`https://www.youtube.com/watch?v=${ID}&list=RD${ID}`)).toEqual({ id: ID, start: 0 });
  });
  it("isn't taken in by others", () => {
    for (const url of ["https://www.youtube.com/@somebody", "https://www.youtube.com/watch", `https://youtube.com.evil.example/watch?v=${ID}`, `https://evil.example/?u=https://youtu.be/${ID}`, "youtu.be", "javascript:alert(1)", "https://youtu.be/short"]) expect(videoOf(url), url).toBeUndefined();
  });
  it("plays music round and round, and a video in a page once and when it's started", () => {
    expect(playerUrl({ id: ID, start: 0 }, true)).toBe(`https://www.youtube.com/embed/${ID}?autoplay=1&loop=1&playlist=${ID}&rel=0`);
    expect(playerUrl({ id: ID, start: 90 }, false)).toBe(`https://www.youtube.com/embed/${ID}?start=90&rel=0`);
    expect(playerUrl({ list: "PLabcdefghijklmnop", start: 0 }, true)).toBe("https://www.youtube.com/embed/videoseries?list=PLabcdefghijklmnop&autoplay=1&loop=1&rel=0");
    expect(playerUrl({ id: ID, list: "PLabcdefghijklmnop", start: 0 }, true)).toBe(`https://www.youtube.com/embed/${ID}?list=PLabcdefghijklmnop&autoplay=1&loop=1&rel=0`);
  });
  it("tells pictures from the rest", () => {
    expect(linkKind(`https://youtu.be/${ID}`)).toBe("video");
    expect(linkKind("https://cdn.example.org/a/map%20of%20the%20mill.webp?ex=1&width=900")).toBe("picture");
    // A browser doesn't show it in a page of ours
    expect(linkKind("http://example.org/mill.png")).toBe("tab");
    expect(linkKind("https://example.org/gallery")).toBe("tab");
    expect(linkKind("https://example.org/%E0%A4%A")).toBe("tab");
    expect(linkKind("not an address")).toBe("tab");
  });
  it("a picture sent to the players' browsers is one on the web, and nothing else", () => {
    expect(pictureUrl("https://cdn.example.org/mill.png?ex=1")).toBe("https://cdn.example.org/mill.png?ex=1");
    for (const x of ["javascript:alert(1)", "data:text/html,<b>x</b>", "http://example.org/a.png", "file:///c:/a.png", "mill.png", "", null, { show: "x" }, `https://example.org/${"a".repeat(3000)}`]) expect(pictureUrl(x)).toBeUndefined();
  });
});
