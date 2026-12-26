/**
 * Time that passes outside a fight: an hour's walk takes an hour off every
 * effect. Characters' own effects are on their sheets, so their players'
 * browsers do it there; monsters' are on their tokens.
 */
import OBR from "@owlbear-rodeo/sdk";
import { ask } from "../obr/ask";
import { inOwlbear, whenReady } from "../obr/env";
import { readLink } from "../obr/ids";
import { getEveryone } from "../obr/party";
import { titleOf } from "../rules";
import { timePasses } from "../sheet/ownEffects";
import { loadCombat, tellSheet } from "./fightStore";
import { updateInstance } from "./instanceStore";
import { readInstance } from "./instances";

/** Let so many rounds go by for everybody here. Returns what to say about it. */
export async function letTimePass(rounds: number, label: string): Promise<string> {
  if (!inOwlbear) throw new Error("This works in an Owlbear room.");
  await whenReady();
  if ((await loadCombat())?.started) throw new Error("There's a fight on this scene: its rounds count the time.");
  const items = (await OBR.scene.isReady()) ? await OBR.scene.items.getItems() : [];
  const told = new Set<string>();
  const over: string[] = [];
  const say = `${label} went by`;
  for (const i of items) {
    const inst = readInstance(i);
    if (inst?.fx?.some((e) => e.left !== undefined)) {
      await updateInstance(i.id, (m) => {
        const { list, ended } = timePasses(m.fx ?? [], rounds);
        m.fx = list.length ? list : undefined;
        // What it held for others is over as well
        if (m.concentration && ended.some((e) => e.conc && !e.by && titleOf(e.name) === m.concentration)) m.concentration = undefined;
        over.push(...ended.map((e) => `${titleOf(e.name, e.pick)} on ${inst.name}`));
      });
    }
    const character = inst ? undefined : readLink(i.metadata)?.characterId;
    if (!character || told.has(character)) continue;
    told.add(character);
    await tellSheet(i.id, { pass: { rounds, say } });
  }
  // Characters of the party without a token here
  for (const m of await getEveryone()) {
    for (const c of m.info?.characters ?? []) {
      if (told.has(c.id)) continue;
      told.add(c.id);
      await ask(m.id, { op: "sheet", character: c.id, note: { pass: { rounds, say } } }).catch(() => undefined);
    }
  }
  return `${say}.${over.length ? ` Over: ${over.join(", ")}.` : ""}`;
}
