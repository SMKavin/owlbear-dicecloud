import { describe, expect, it } from "vitest";
import { EXAMPLE, merged, planImport, readKeys } from "../src/dm/keyImport";
import type { LocationKey } from "../src/obr/locationKeys";

const first = async (text: string) => {
  const r = await readKeys(text);
  return r.errors[0] ? `${r.errors[0].line ?? "-"}: ${r.errors[0].text}` : `fine: ${r.keys.map((k) => k.name).join(", ")}`;
};
const warned = async (text: string) => (await readKeys(text)).warnings.map((w) => `${w.line ?? "-"}: ${w.text}`);

describe("reading a scene's keys", () => {
  it("reads Map Location Keys' import", async () => {
    const r = await readKeys(EXAMPLE);
    expect([r.errors, r.warnings]).toEqual([[], []]);
    expect(r.keys.map((k) => [k.name, k.line, k.shared])).toEqual([
      ["1", 1, undefined],
      ["2", 10, undefined],
    ]);
    expect(r.keys[0].description.split("\n")[0]).toBe("# The Yard");
    expect(r.keys[0].description).toContain("**Notes:** They'd rather talk than fight.");
    expect(r.keys[0].playerInfo).toBe("A silent mill with a cart across its gate.");
  });

  it("takes names as they're written", async () => {
    const r = await readKeys("- name: 1.10\n  description: x\n- name: 07\n  description: x\n- name: “7b”\n  description: x\n- name: yes\n  description: x\n- name: '3'\n  description: x\n");
    expect(r.keys.map((k) => k.name)).toEqual(["1.10", "07", "7b", "yes", "3"]);
  });

  it("reads an export, with its places and without its looks", async () => {
    const r = await readKeys(`- id: abc\n  name: "4"\n  description: |-\n    # Kitchen\n  playerInfo: ""\n  isPlayerVisible: true\n  isPlayerEditable: false\n  position:\n    x: 1200.5\n    y: -40\n  visible: true\n  style:\n    fillColor: red\n  textSize: { width: AUTO, height: AUTO }\n- name: "5"\n  description: x\n  isPlayerVisible: false\n  position: { x: a, y: 3 }\n  visible: false\n`);
    expect([r.errors, r.warnings]).toEqual([[], []]);
    expect(r.keys).toEqual([
      { name: "4", description: "# Kitchen", playerInfo: "", line: 1, shared: true, position: { x: 1200.5, y: -40 }, visible: true },
      { name: "5", description: "x", playerInfo: "", line: 15, shared: false, visible: false },
    ]);
  });

  it("takes what copying does to a text", async () => {
    expect(await first("Here are your keys:\n\n```yaml\n- name: \"1\"\n  description: |\n    # A\n```\nHave fun!")).toBe("fine: 1");
    expect(await first("\ufeff- name: \"1\"\r\n\u00a0\u00a0description: |\r\n\u00a0\u00a0\u00a0\u00a0# A\r\n")).toBe("fine: 1");
    expect(await first("- name: 1\n\tdescription: |\n\t\t# A\n\t\tb\n")).toBe("fine: 1");
    expect(await first('name: "1"\ndescription: |\n  # A\n')).toBe("fine: 1");
    expect(await first('[{"name":"1","description":"# A"},{"name":"2","description":"# B"}]')).toBe("fine: 1, 2");
    expect(await first('keys:\n  - name: "1"\n    description: x\n')).toBe("fine: 1");
    expect(await first('- name: "1"\n  description: x\n---\n- name: "2"\n  description: x\n')).toBe("fine: 1, 2");
    const r = await readKeys('The mill has two places: here they are.\n\n- name: "1"\n  description: x\n');
    expect([r.keys[0].line, r.warnings[0].text]).toEqual([3, "What stands before the first place is left out."]);
  });

  it("takes null for nothing: the players would read the word", async () => {
    const r = await readKeys('- name: "1"\n  description: null\n  playerInfo: ~\n- name: "2"\n  description: |\n    null\n  playerInfo: NULL\n  isPlayerVisible: true\n- name: "3"\n  description:\n  playerInfo: null and void\n');
    expect(r.keys.map((k) => [k.description, k.playerInfo])).toEqual([["", ""], ["null", ""], ["", "null and void"]]);
  });

  it("takes every code block of an answer that was copied whole", async () => {
    const block = (...names: string[]) => `\`\`\`yaml\n${names.map((n) => `- name: "${n}"\n  description: |\n    # Place ${n}`).join("\n")}\n\`\`\`\n`;
    const r = await readKeys(`Here are the first two:\n\n${block("1", "2")}\nAnd the others:\n\n${block("3", "4")}\nTell me: is that right?`);
    expect(r.keys.map((k) => k.name)).toEqual(["1", "2", "3", "4"]);
    expect(r.errors).toEqual([]);
    // One without keys in it, beside one that has them
    expect((await readKeys(`\`\`\`\nsome other thing\n\`\`\`\n${block("1")}`)).keys.map((k) => k.name)).toEqual(["1"]);
  });

  it("says which line is wrong, in plain words", async () => {
    expect(await first('- name: "1"\n  description: |\n    # A\n  **Creatures:** 2x Goblin\n  isPlayerVisible: false\n')).toMatch(/^4: This line has fewer spaces/);
    expect(await first('- name: "1"\n  description: |\n    # A\n    b\nmore text\n- name: "2"\n')).toMatch(/^5: This line has fewer spaces/);
    expect(await first('- name: "1"\n  description: # Title\n  playerInfo: A mill: silent\n')).toMatch(/^3: A text with signs like : or \*\* goes on the lines below\. Write playerInfo: \|/);
    expect(await first('- name: "1"\n  description: **Bold:** text\n')).toMatch(/^2: A text with signs/);
    expect(await first('- name: "1\n  description: x\n- name: "2"\n')).toMatch(/^1: The quotation mark/);
    expect(await first('name: "1"\ndescription: |\n  # A\nname: "2"\ndescription: |\n  # B\n')).toMatch(/^4: This place has the same line twice/);
    expect(await first('- name: "1"\n description: x\n')).toMatch(/^2: This line doesn't fit in here/);
    expect(await first("Nothing to see here")).toBe('-: There\'s no place in this text. The first one begins like this: - name: "1"');
    expect((await readKeys('- name: "1"\n  description: |\n    # A\n  **Creatures:** 2x Goblin\n')).errors[0].excerpt).toBe("**Creatures:** 2x Goblin");
    expect(await readKeys("  \n ")).toEqual({ keys: [], errors: [], warnings: [] });
  });

  it("leaves out a key without a name, and takes the others", async () => {
    const r = await readKeys('- name: "1"\n  description: x\n- description: |\n    # Lost\n- name: "3"\n  description: x\n- just words\n');
    expect(r.keys.map((k) => k.name)).toEqual(["1", "3"]);
    expect(r.errors.map((e) => e.line)).toEqual([3, 7]);
  });

  it("points out what looks like a slip", async () => {
    expect(await warned('- name: "1"\n  descripton: |\n    # A\n')).toEqual(["1: 1 has no text.", "2: “descripton” is left out: a place has name, description, playerInfo and isPlayerVisible."]);
    expect(await warned('- name: "7"\n  description: x\n- name: "7."\n  description: y\n')).toEqual(["3: 7. is there twice (it's on line 1 too). Both come in."]);
    expect(await warned('- name: "1"\n  description:\n    a: b\n')).toEqual(["1: 1 has no text.", "2: “description” isn't a text here, so it's left out. Write description: | and begin the text on the next line, a little further in."]);
  });

  it("reads 200 of them at once", async () => {
    const text = Array.from({ length: 200 }, (_, i) => `- name: "${i + 1}"\n  description: |\n${"    A line: with **signs** in it\n".repeat(20)}`).join("");
    const r = await readKeys(text);
    expect([r.keys.length, r.errors.length, r.keys[199].line]).toEqual([200, 0, 199 * 22 + 1]);
  });
});

describe("a pasted text against the keys on the map", () => {
  const on = (name: string, description: string, more: Partial<LocationKey> = {}): LocationKey => ({ id: `k-${name}`, name, description, playerInfo: "", playerVisible: false, hidden: true, position: { x: 0, y: 0 }, ...more });
  const plan = async (text: string, there: LocationKey[]) => planImport((await readKeys(text)).keys, there).map((p) => `${p.key.name} ${p.state}${p.on ? ` ${p.on.id}` : ""}`);

  it("finds them by their number", async () => {
    const text = '- name: "1"\n  description: |\n    # A\n- name: "2"\n  description: |\n    # B\n- name: "7B"\n  description: |\n    # C\n- name: "9"\n  description: |\n    # D\n';
    expect(await plan(text, [on("1", "# A\n"), on("2", "# Old"), on("7b", "# Old"), on("10", "# Mine"), on("9. The Barn", "# D")])).toEqual(["1 same k-1", "2 changed k-2", "7B changed k-7b", "9 same k-9. The Barn"]);
    expect(await plan(text, [])).toEqual(["1 new", "2 new", "7B new", "9 new"]);
  });

  it("says which place a text would write over, if it's another one", async () => {
    const text = ["The Quay", "The Yard!", "The Market", "", "The Barn"].map((t, i) => `- name: "${i + 1}"\n  description: |\n    ${t ? `# ${t}` : "**Notes:** a"}\n    New.\n`).join("");
    const there = [on("1", "# The Yard"), on("2", "# The yard\nOld."), on("3", "Old, without a title."), on("4", "# The Mill")];
    expect(planImport((await readKeys(text)).keys, there).map((p) => [p.state, p.instead])).toEqual([["changed", "The Yard"], ["changed", undefined], ["changed", undefined], ["changed", undefined], ["new", undefined]]);
  });

  it("pairs those with the same number in order", async () => {
    const text = '- name: "7"\n  description: a\n- name: "7"\n  description: b\n- name: "7"\n  description: c\n';
    expect(await plan(text, [on("7", "a", { id: "x" }), on("7", "z", { id: "y" })])).toEqual(["7 same x", "7 changed y", "7 new"]);
  });

  it("doesn't take away what the text doesn't say", () => {
    const key = { name: "1", description: "# New", playerInfo: "", shared: false, line: 1 };
    expect(merged(key, on("1", "# Old", { playerInfo: "A door.", playerVisible: true }))).toEqual({ description: "# New", playerInfo: "A door.", shared: true });
    expect(merged({ ...key, description: "", playerInfo: "A gate." }, on("1", "# Old"))).toEqual({ description: "# Old", playerInfo: "A gate.", shared: false });
  });
});
