/** The rolls due for this player's characters, kept current, and making them. */
import { useEffect, useMemo, useState } from "react";
import { settleTodo } from "../dm/fightStore";
import { NoAnswer, THE_GM, ask } from "../obr/ask";
import { type DueRoll, type MyCharacter, dueRolls } from "../obr/myRolls";
import { resultOf } from "../sheet/rollJobs";
import type { CharacterStore } from "../sheet/store";
import { onStorageKey, readJSON, writeJSON } from "../storage";
import { type ClickKeys, useApp, useStore } from "./context";
import { useScene } from "./sceneStore";

/** A character as this browser has it saved, with the turn its last death save was for. */
export const asMine = (c: { id: string; name: string }): MyCharacter => ({ id: c.id, name: c.name, state: readJSON(`state.${c.id}`, {}), deathAt: readJSON<string | undefined>(`death.${c.id}`, undefined) });

/** `store`: the open sheet, for that character alone and as it is on this page. */
export function useDueRolls(store?: CharacterStore): DueRoll[] {
  const { player, characters } = useApp();
  const scene = useScene();
  const version = useStore(store);
  const [seen, setSeen] = useState(0);
  const list = useMemo(() => (store ? [{ id: store.id, name: store.sheet?.name ?? "Your character" }] : characters.map((c) => ({ id: c.id, name: c.name }))), [store, characters]);
  // Another page changed one of them: it was hurt while concentrating
  useEffect(() => {
    const again = () => setSeen((n) => n + 1);
    const stops = list.flatMap((c) => [onStorageKey(`state.${c.id}`, again), onStorageKey(`death.${c.id}`, again)]);
    return () => stops.forEach((s) => s());
  }, [list]);
  return useMemo(() => {
    void version;
    void seen;
    const mine = list.map((c) => ({ ...asMine(c), ...(store ? { state: store.state } : {}) }));
    return dueRolls(scene, player.id, mine, !!store);
  }, [scene, player.id, list, store, version, seen]);
}

type App = ReturnType<typeof useApp>;

export interface DueResult {
  text: string;
  good?: boolean;
}

/**
 * Make one of them with the character's own sheet, and tell the GM's browser
 * what it came to. Undefined: it wasn't rolled.
 */
export async function makeDue(app: App, store: CharacterStore, due: DueRoll, e?: ClickKeys): Promise<DueResult | undefined> {
  const { what } = due;
  const gm = app.player.role === "GM";
  const away = (total: number) => `You rolled ${total}, but the GM's browser didn't answer. Tell them.`;
  switch (what.kind) {
    case "call": {
      const { call } = what;
      const a = call.asked!;
      // Secret checks: the GM's browser rolls, and only the GM sees it
      if (app.visibility === "blind" && !gm) {
        const r = await ask(THE_GM, { op: "rolled", call: call.id, character: due.character, secret: true });
        if (!r.ok) throw new Error(r.text ?? "That isn't asked any more.");
        return { text: "Rolled in secret: the GM has it." };
      }
      const card = await app.roll(store, { kind: "against", ability: a.ability, check: a.kind === "check", skill: a.skill, or: a.or?.skill, dc: call.dc, name: call.title, adv: a.adv, plain: call.plain }, e);
      const r = resultOf(card);
      if (!r) return undefined;
      try {
        const answer = await ask(THE_GM, { op: "rolled", call: call.id, character: due.character, total: r.total, ok: r.ok });
        if (!answer.ok) return { text: `${r.total}. ${answer.text ?? ""}`.trim() };
      } catch (err) {
        if (!(err instanceof NoAnswer)) throw err;
        return { text: away(r.total) };
      }
      return { text: r.ok === undefined ? `${r.total}: the GM has it.` : `${r.total}: ${a.or ? (r.ok ? "you hold out" : "it gets you") : r.ok ? (call.plain ? "made it" : "saved") : call.plain ? "not enough" : "failed"}.`, good: r.ok };
    }
    case "rest": {
      const card = await app.roll(store, { kind: "rest", rest: what.rest }, e);
      if (!card) return undefined;
      await ask(THE_GM, { op: "rolled", call: what.call.id, character: due.character, ok: true }).catch(() => undefined);
      return { text: `${due.name} is rested.`, good: true };
    }
    case "again": {
      const card = await app.roll(store, { kind: "against", ability: what.ability, check: what.check, dc: what.todo.dc, name: what.todo.what.name, adv: what.adv }, e);
      const r = resultOf(card);
      if (!r) return undefined;
      if (gm) await settleTodo(what.todo.id, { ok: r.ok });
      else {
        try {
          const answer = await ask(THE_GM, { op: "saved", who: { combatant: due.combatant, character: due.character }, todo: what.todo.id, ok: r.ok, total: r.total });
          if (answer.text) return { text: `${r.total}: ${answer.text}`, good: r.ok };
        } catch (err) {
          if (!(err instanceof NoAnswer)) throw err;
          return { text: away(r.total) };
        }
      }
      return { text: r.ok === undefined ? `${r.total}: the GM says if that's enough.` : `${r.total}: ${r.ok ? "it's over." : "it goes on."}`, good: r.ok };
    }
    case "concentration": {
      const card = await app.roll(store, { kind: "concentration", dc: what.dc, name: what.spell }, e);
      const r = resultOf(card);
      return r && { text: `${r.total}: ${r.ok ? `you keep concentrating on ${what.spell}` : `you lose ${what.spell}`}.`, good: r.ok };
    }
    case "initiative": {
      const card = await app.roll(store, { kind: "initiative" }, e);
      const r = resultOf(card);
      return r && { text: `Initiative ${r.total}.`, good: true };
    }
    case "death": {
      const card = await app.roll(store, { kind: "deathSave" }, e);
      if (!card) return undefined;
      writeJSON(`death.${due.character}`, what.turn);
      const r = resultOf(card);
      return { text: r ? `${r.total}${r.ok === undefined ? "" : r.ok ? ": a success" : ": a failure"}.` : "Rolled.", good: r?.ok };
    }
  }
}
