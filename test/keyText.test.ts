import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { draftOf, linksIn, nextNumber, pagesIn, placeLabel, placeName, readKeyText, textOf } from "../src/dm/keyText";
import { chosen, findCreatures, nameIndex } from "../src/dm/creatures";
import type { MonsterEntry } from "../src/dm/library";

const MILL = `# The Yard
**Description:** The wheel stands still, though the stream runs fast.
**Features:** Cart, DC 10 Investigation: cut to find something.
**Creatures:** 2x Bandit, one asleep under the cart
**Treasure:** 7 sp each
**Notes:** Talking works.
**Play:** [forest](https://youtu.be/xNN7iTA57jM). **In a fight:** [battle](https://youtu.be/fwW6DGYEw88)
**Page:** Mill 1. The Yard
`;

const parts = (text: string) => readKeyText(text).parts.map((p) => [p.kind, p.label, p.text]);

describe("reading a key's text", () => {
  it("takes the title and the parts with their names apart", () => {
    const k = readKeyText(MILL);
    expect(k.title).toBe("The Yard");
    expect(k.parts.map((p) => p.kind)).toEqual(["read", "features", "creatures", "treasure", "notes", "play", "page"]);
    expect(k.parts[0].text).toBe("The wheel stands still, though the stream runs fast.");
    expect(k.parts[1].text).toBe("Cart, DC 10 Investigation: cut to find something.");
  });

  it("reads other ways to write a part's name", () => {
    expect(parts("**Read aloud**: It's dark.\n__Loot:__ 5 gp\nMonsters: 2x Goblin\n## GM notes\nThey flee.\nAt night only.")).toEqual([
      ["read", "Read aloud", "It's dark."],
      ["treasure", "Loot", "5 gp"],
      ["creatures", "Monsters", "2x Goblin"],
      ["notes", "GM notes", "They flee.\nAt night only."],
    ]);
  });

  it("keeps parts it doesn't know apart from the text that's read aloud", () => {
    expect(parts("**Description:** A bridge.\n**Trap:** DC 15, the third plank.")).toEqual([
      ["read", "Description", "A bridge."],
      ["other", "Trap", "DC 15, the third plank."],
    ]);
    // In a text made of headings, a bold word at the start of a line belongs to its heading
    expect(parts("## Features\n**The cart:** DC 10\n**The mud:** DC 12\n## Description\nA yard.\n**Trap:** a pit")).toEqual([
      ["features", "Features", "**The cart:** DC 10\n**The mud:** DC 12"],
      ["read", "Description", "A yard."],
      ["other", "Trap", "a pit"],
    ]);
  });

  it("doesn't take a sentence with a colon for a part", () => {
    expect(parts("He says: run!\nThe rule: nobody talks.")).toEqual([["plain", "", "He says: run!\nThe rule: nobody talks."]]);
    expect(parts("Smells of goblin.")).toEqual([["plain", "", "Smells of goblin."]]);
    expect(parts("")).toEqual([]);
  });

  it("finds the parts of a text whose line breaks got lost", () => {
    const k = readKeyText("# The Yard **Description:** A cart. **Creatures:** 2x Bandit");
    expect([k.title, ...k.parts.map((p) => `${p.kind}: ${p.text}`)]).toEqual(["The Yard", "read: A cart.", "creatures: 2x Bandit"]);
  });

  it("lets music go on over several lines", () => {
    expect(parts("**Play:** [forest](https://youtu.be/xNN7iTA57jM)\n**In a fight:** [battle](https://youtu.be/fwW6DGYEw88)\n**In a fight:** they flee")).toEqual([
      ["play", "Play", "[forest](https://youtu.be/xNN7iTA57jM)\n**In a fight:** [battle](https://youtu.be/fwW6DGYEw88)"],
      ["other", "In a fight", "they flee"],
    ]);
  });

  it("reads a title with a lot of space in it at once", () => {
    const from = performance.now();
    expect(readKeyText(`# a${" ".repeat(20_000)}x\n**Notes:** b`).title.replace(/ +/g, " ")).toBe("a x");
    expect(readKeyText(`# a${"# ".repeat(10_000)}x`).title).toMatch(/^a/);
    expect(performance.now() - from).toBeLessThan(500);
    expect(readKeyText("## The Yard ##  \nA wheel.").title).toBe("The Yard");
  });

  it("doesn't mind Windows' line ends and texts without a title", () => {
    const k = readKeyText("# The Yard\r\n**Creatures:** 2x Bandit\r\n");
    expect([k.title, k.parts[0].text]).toEqual(["The Yard", "2x Bandit"]);
    expect(readKeyText("## Creatures\n2x Bandit").title).toBe("");
  });
});

describe("writing a key's text", () => {
  const odd = "\n#  Under the Wheel \n\nSome words first.\n__Loot__: a boot\n\n**Creatures:** none **Notes:** quiet\n**Smell:** wet dog";
  it("gives back to the letter what wasn't changed", () => {
    for (const text of [MILL, odd, "", "Smells of goblin.", "He says: run!\r\n**Notes:** x\r\n", "# Only a title"]) expect(textOf(draftOf(text), text)).toBe(text);
  });

  it("changes only the part that was changed", () => {
    const d = draftOf(MILL);
    d.parts.find((p) => p.kind === "treasure")!.text = "9 sp each";
    expect(textOf(d, MILL)).toBe(MILL.replace("7 sp each", "9 sp each"));
    const o = draftOf(odd);
    o.parts.find((p) => p.kind === "notes")!.text = "loud";
    expect(textOf(o, odd)).toBe(odd.replace("**Notes:** quiet", "\n**Notes:** loud"));
  });

  it("writes a new key like Map Location Keys' template, and puts a new part where it belongs", () => {
    const d = draftOf("");
    d.title = "The Loft";
    const set = (kind: string, text: string) => (d.parts.find((p) => p.kind === kind)!.text = text);
    set("notes", "Nobody has been here.");
    set("read", "Dust and old sacks.");
    set("features", "- a rope\n- a hatch");
    expect(textOf(d)).toBe("# The Loft\n**Description:** Dust and old sacks.\n**Features:**\n- a rope\n- a hatch\n**Notes:** Nobody has been here.\n");
    const e = draftOf("# A\n**Description:** b\n**Notes:** c");
    e.parts.find((p) => p.kind === "creatures")!.text = "2x Goblin";
    expect(textOf(e, "# A\n**Description:** b\n**Notes:** c")).toBe("# A\n**Description:** b\n**Creatures:** 2x Goblin\n**Notes:** c");
  });

  it("takes out what was emptied, and the title too", () => {
    const d = draftOf(MILL);
    d.title = "";
    d.parts = d.parts.map((p) => (p.kind === "read" || p.kind === "notes" ? { ...p, text: " " } : p));
    const text = textOf(d, MILL);
    expect(text.startsWith("**Features:** Cart")).toBe(true);
    expect(text).not.toContain("Talking works");
  });
});

describe("numbers and names", () => {
  const label = (name: string, description = "") => placeLabel({ name, description });
  it("tells a number from a name", () => {
    expect(label("7b", "# Under the Wheel\nx")).toEqual({ number: "7b", title: "Under the Wheel" });
    expect(label("1. Guard room")).toEqual({ number: "1", title: "Guard room" });
    expect(label("A4 - Crypt")).toEqual({ number: "A4", title: "Crypt" });
    expect(label("1.10")).toEqual({ number: "1.10", title: "" });
    expect(label("B")).toEqual({ number: "B", title: "" });
    expect(label("A dark hall")).toEqual({ number: "A dark hall", title: "" });
    expect(label("Tavern", "# The Goat")).toEqual({ number: "Tavern", title: "The Goat" });
    expect(label("12th floor")).toEqual({ number: "12th floor", title: "" });
  });

  it("names a place by its number and its title", () => {
    expect(placeName({ name: "10", description: "# Guard Room\n**Notes:** x" })).toBe("10. Guard Room");
    expect(placeName({ name: "1. Guard room", description: "Smells of goblin." })).toBe("1. Guard room");
    expect(placeName({ name: "10", description: "Smells of goblin." })).toBe("10");
    expect(placeName({ name: "Tavern", description: "# The Goat" })).toBe("Tavern: The Goat");
  });

  it("knows the next number", () => {
    expect(nextNumber([])).toBe("1");
    expect(nextNumber(["2", "7", "7b", "10"])).toBe("11");
    expect(nextNumber(["A1", "A2"])).toBe("A3");
    expect(nextNumber(["Tavern"])).toBe("1");
  });
});

describe("music and pages in a key", () => {
  it("reads the links with what they're for", () => {
    expect(linksIn("[forest](https://youtu.be/xNN7iTA57jM). **In a fight:** [battle](https://youtu.be/fwW6DGYEw88), [boss](https://youtu.be/5IHApS5h1xE)")).toEqual([
      { group: "", name: "forest", url: "https://youtu.be/xNN7iTA57jM" },
      { group: "In a fight", name: "battle", url: "https://youtu.be/fwW6DGYEw88" },
      { group: "In a fight", name: "boss", url: "https://youtu.be/5IHApS5h1xE" },
    ]);
  });

  it("takes addresses without a name in brackets", () => {
    expect(linksIn("rain https://youtu.be/xNN7iTA57jM, and https://youtu.be/fwW6DGYEw88.")).toEqual([
      { group: "", name: "rain", url: "https://youtu.be/xNN7iTA57jM" },
      { group: "", name: "and", url: "https://youtu.be/fwW6DGYEw88" },
    ]);
    expect(linksIn("something quiet")).toEqual([]);
  });

  it("takes YouTube's addresses without https in front, and leaves out what isn't one yet", () => {
    expect(linksIn("[forest](youtu.be/xNN7iTA57jM), battle www.youtube.com/watch?v=fwW6DGYEw88")).toEqual([
      { group: "", name: "forest", url: "https://youtu.be/xNN7iTA57jM" },
      { group: "", name: "battle", url: "https://www.youtube.com/watch?v=fwW6DGYEw88" },
    ]);
    expect(linksIn("forest https://…, [battle](https://...) or https://[YouTube link] or [boss](https://)")).toEqual([]);
  });

  it("reads the names of pages", () => {
    expect(pagesIn("Mill 1. The Yard")).toEqual(["Mill 1. The Yard"]);
    expect(pagesIn("The Old Mill: the whole of it; [[Berta, the miller]]\n- **Radek**")).toEqual(["The Old Mill: the whole of it", "Berta, the miller", "Radek"]);
  });
});

describe("creatures in a key", () => {
  const file = JSON.parse(readFileSync(new URL("../public/monsters/index.json", import.meta.url), "utf8"));
  const entries: MonsterEntry[] = file.list.map(([id, name, cr, type, size, hp, ac, src]: any[]) => ({ id, name, cr, type, size, hp, ac, source: file.sources[src].id }));
  const mine: MonsterEntry = { id: "custom:1", name: "Bugbear", cr: 1, type: "humanoid", size: "medium", hp: 27, ac: 16, source: "custom", custom: true };
  const all = [mine, ...entries];
  const index = nameIndex(all);
  const find = (text: string) => findCreatures(readKeyText(text), index);
  const said = (text: string) => find(text).creatures.map((c) => `${c.count} ${c.name}${c.found.length ? "" : "?"}${c.note ? ` (${c.note})` : ""}${c.where ? ` in ${c.where}` : ""}`);

  it("finds them by their name, one or many", () => {
    expect(said("**Creatures:** 2x Goblin")).toEqual(["2 Goblin"]);
    expect(said("**Creatures:** 2x Goblins, 3 × Wolves and 1x mummy")).toEqual(["2 Goblin", "3 Wolf", "1 Mummy"]);
    expect(said("**Creatures:** 2 Harpies; four giant rats; an ogre; Owlbear")).toEqual(["2 Harpy", "4 Giant Rat", "1 Ogre", "1 Owlbear"]);
    expect(said("**Creatures:** Goblin x2, Goblin Boss, Skeletons (3)")).toEqual(["2 Goblin", "1 Goblin Boss", "3 Skeleton"]);
    expect(said("**Creatures:** 2x Swarm of Rats, 2x Swarms of Bats, 1x Will-o’-Wisp, 1x Saber-Toothed Tiger, 2x Svirfneblin")).toEqual(["2 Swarm of Rats", "2 Swarm of Bats", "1 Will-o'-Wisp", "1 Saber-Toothed Tiger", "2 Deep Gnome (Svirfneblin)"]);
  });

  it("keeps what else is said of them", () => {
    expect(said("**Creatures:** 2x Bandit, one asleep under the cart")).toEqual(["2 Bandit (one asleep under the cart)"]);
    expect(said("**Creatures:** 1x Thug (Radek)")).toEqual(["1 Thug (Radek)"]);
    expect(said("**Creatures:** 2x Giant Rat in the ropes, 1x Constrictor Snake")).toEqual(["2 Giant Rat (in the ropes)", "1 Constrictor Snake"]);
    expect(said("**Creatures:**\n- **2x Goblin:** behind the barrels\n- 1x Bugbear (Klarg)")).toEqual(["2 Goblin (behind the barrels)", "1 Bugbear (Klarg)"]);
    expect(said("**Creatures:** On the roof: 2x Goblin")).toEqual(["2 Goblin (On the roof)"]);
  });

  it("says which ones the library doesn't have", () => {
    expect(said("**Creatures:** 1x Flour Wisp")).toEqual(["1 Flour Wisp?"]);
    expect(said("**Creatures:** 2x Flour Wisps in the cellar, 1x Lord of the Mill (asleep), 1x wheel ghost")).toEqual(["2 Flour Wisps? (in the cellar)", "1 Lord of the Mill? (asleep)", "1 wheel ghost?"]);
  });

  it("doesn't take other words for creatures", () => {
    expect(said("**Creatures:** none")).toEqual([]);
    expect(find("**Creatures:** The mayor and his wife. They guard the gate.")).toEqual({ creatures: [], rest: "The mayor and his wife. They guard the gate." });
    expect(said("**Creatures:** 2x Goblin, one of them a spy for 2")).toEqual(["2 Goblin (one of them a spy for 2)"]);
    expect(said("**Creatures:** 1d4 Goblins")).toEqual([]);
    expect(said("**Notes:** 2x per day the priest rings. 3x as loud. A guard sleeps. 10 wolves of stone.")).toEqual([]);
  });

  it("doesn't take the numbers of a stat block or a check for creatures", () => {
    expect(said("**Creatures:** 1x Ogre (AC 11, 59 HP), 2x Goblin (AC 15, 7 HP)")).toEqual(["1 Ogre (AC 11, 59 HP)", "2 Goblin (AC 15, 7 HP)"]);
    expect(said("**Creatures:** 2x Goblin, 50 XP each")).toEqual(["2 Goblin (50 XP each)"]);
    expect(said("**Creatures:** 2x Goblin, 7 HP each")).toEqual(["2 Goblin (7 HP each)"]);
    expect(said("**Creatures:** 2x Goblin behind the crates, DC 12 Perception to notice them")).toEqual(["2 Goblin (behind the crates, DC 12 Perception to notice them)"]);
    expect(said("**Creatures:** 1x Bandit Captain with 30 GP")).toEqual(["1 Bandit Captain (with 30 GP)"]);
    expect(said("**Creatures:** 1x Ghost, only after 12 Midnight")).toEqual(["1 Ghost (only after 12 Midnight)"]);
    expect(said("**Creatures:** Reinforcements after 3 Rounds: 2x Bugbear")).toEqual(["2 Bugbear (Reinforcements after 3 Rounds)"]);
    expect(said("**Creatures:** a level 3 Priest, CR 2 Ogre")).toEqual([]);
    // Written like the others, an unknown one is still said
    expect(said("**Creatures:** 2 Flour Wisps, 1 Ogre and 3 Mill Ghosts (asleep)")).toEqual(["2 Flour Wisps?", "1 Ogre", "3 Mill Ghosts? (asleep)"]);
  });

  it("doesn't take what somebody carries for a creature", () => {
    expect(said("**Creatures:** 2x Goblin with a wolf pelt")).toEqual(["2 Goblin (with a wolf pelt)"]);
    expect(said("**Creatures:** 4x Skeleton, one with a guard's helmet")).toEqual(["4 Skeleton (one with a guard's helmet)"]);
    expect(said("**Creatures:** 1x Cultist and a mage’s staff")).toEqual(["1 Cultist (a mage’s staff)"]);
    expect(said("**Creatures:** 2x Goblin with a wolf, an ogre sleeping by the door, a mage in red and an owlbear")).toEqual(["2 Goblin", "1 Wolf", "1 Ogre (sleeping by the door)", "1 Mage (in red)", "1 Owlbear"]);
  });

  it("finds 2x Goblin anywhere in the key", () => {
    expect(said("# Hall\n**Creatures:** 1x Thug\n**Notes:** After two rounds 2x Goblins come from 3.")).toEqual(["1 Thug", "2 Goblin in Notes"]);
    expect(said("2x Goblin sit here.")).toEqual(["2 Goblin in the text"]);
  });

  it("takes the DM's own first, then the 2014 rules, and another one when it was picked", () => {
    const [bugbear] = find("**Creatures:** 1x Bugbear").creatures;
    expect(chosen(bugbear, {}, all)?.id).toBe("custom:1");
    const [goblin] = find("**Creatures:** 1x Goblin").creatures;
    expect(goblin.found.length).toBeGreaterThan(2);
    expect(chosen(goblin, {}, all)?.source).toBe("srd-2014");
    const other = goblin.found[goblin.found.length - 1];
    expect(chosen(goblin, { goblin: other.id }, all)?.id).toBe(other.id);
    const [wisp] = find("**Creatures:** 1x Flour Wisp").creatures;
    expect(chosen(wisp, {}, all)).toBeUndefined();
    expect(chosen(wisp, { "flour wisp": "srd-2014:will-o-wisp" }, all)?.name ?? "").toBe("Will-o'-Wisp");
  });
});
