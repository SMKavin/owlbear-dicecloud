/**
 * What effects ask for on somebody's turn: the save that ends Hold Person,
 * the damage of being on fire. The GM rolls it for monsters (or for anyone);
 * players roll for their own characters from the sheet.
 */
import { useState } from "react";
import type { CombatState, Todo } from "../../dm/combat";
import { aboutTodo, rollTodo, settleTodo } from "../../dm/fightStore";
import { THE_GM, ask } from "../../obr/ask";
import { giftLine, turnLine } from "../../rules";
import type { CharacterStore } from "../../sheet/store";
import { resultOf } from "../../sheet/rollJobs";
import { readRules } from "../../obr/openCalls";
import { useScene } from "../sceneStore";
import { type ClickKeys, useApp } from "../context";
import { Icon } from "../Icon";

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

interface Told {
  title: string;
  /** "Wisdom save, DC 15" */
  roll?: string;
  text: string;
  done: string;
  dc?: number;
}

/** What a thing to do is, in words. */
export function todoWords(t: Todo, own?: Parameters<typeof aboutTodo>[1]): Told {
  const { title, turn, again, asked, dc } = aboutTodo(t, own);
  const roll = asked ? `${capital(asked.ability)} ${asked.kind}${dc !== undefined ? `, DC ${dc}` : ""}` : undefined;
  const when = t.when === "hurt" ? "It was hurt" : t.when === "start" ? "Start of its turn" : "End of its turn";
  if (again) return { title, roll, dc, text: `${when}: ${asked?.kind === "check" ? "a check" : "a save"} ends it${again.times && again.times > 1 ? ` (${again.times} successes)` : ""}${asked?.adv ? ", with advantage" : ""}.`, done: "Settled" };
  if (turn) return { title, roll, dc, text: `${when}: ${lower(turnLine(turn).replace(/ at the (start|end) of each of its turns/, ""))}.`, done: turn.damage ? "No damage" : "Done" };
  return { title, text: `${when}.`, done: "Done" };
}
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** One thing to do, with its buttons. `store`: the sheet of the character it's for (a player's own). */
function TodoRow({ todo, name, state, store }: { todo: Todo; name: string; state: CombatState; store?: CharacterStore }) {
  const kind = state.combatants.find((c) => c.id === todo.who)?.kind;
  const app = useApp();
  const gm = app.player.role === "GM";
  const rules = readRules(useScene().metadata);
  const [busy, setBusy] = useState(false);
  const [total, setTotal] = useState<number | undefined>(todo.rolled);
  const own = state.effects.find((e) => e.id === todo.effect)?.own;
  const w = todoWords(todo, own);
  const { asked, turn } = aboutTodo(todo, own);
  const rolled = total ?? todo.rolled;

  const run = async (fn: () => Promise<string | undefined>) => {
    setBusy(true);
    try {
      const text = await fn();
      if (text) app.showToast(text);
    } catch (err) {
      app.showToast((err as Error)?.message || String(err), "error");
    } finally {
      setBusy(false);
    }
  };
  /** The result, wherever it's kept. */
  const settle = (ok: boolean | undefined, result?: number) =>
    run(async () => {
      if (gm) return (await settleTodo(todo.id, { ok }))?.notices.join(" ") || undefined;
      const a = await ask(THE_GM, { op: "saved", who: { combatant: todo.who, character: store?.id }, todo: todo.id, ok, total: result });
      if (!a.ok) throw new Error(a.text ?? "That isn't due any more.");
      return a.text;
    });
  const roll = async (e: ClickKeys) => {
    // From the sheet when it's open here: its own dice, bonuses and 3D dice
    if (store?.editable && asked) {
      const card = await app.roll(store, { kind: "against", ability: asked.ability, check: asked.kind === "check", dc: w.dc, name: w.title, adv: asked.adv === 1 ? 1 : undefined }, e);
      const r = resultOf(card);
      if (!r) return;
      if (r.ok === undefined) {
        setTotal(r.total);
        if (!gm) await settle(undefined, r.total);
        return;
      }
      await settle(r.ok, r.total);
      return;
    }
    await run(async () => {
      const r = await rollTodo(todo.id);
      if (!r) return undefined;
      if (r.outcome && r.outcome.ok === undefined) {
        setTotal(r.outcome.total);
        return `${r.outcome.name} rolled ${r.outcome.total}. There's no DC: say if that's enough.`;
      }
      return [r.outcome ? `${r.outcome.name} rolled ${r.outcome.total}${w.dc !== undefined ? ` against ${w.dc}` : ""}.` : "", ...r.notices].filter(Boolean).join(" ") || undefined;
    });
  };
  const damageOnly = !!turn?.damage && !asked;
  /** Hit points that are theirs to take: Twilight Sanctuary's, or something else instead. */
  const gift = turn && !asked ? giftLine(turn) : undefined;
  // On the turn order page a player's sheet isn't open: they roll it there, or say how it went
  const canRoll = gm || (!!store?.editable && rules.saves === "player");
  /** Its player rolls it: the DM can still do it for them. */
  const theirs = gm && !store && !!asked && rules.saves === "player" && kind === "character";
  return (
    <div className={`todo ${todo.old ? "old" : ""} ${todo.secret ? "secret" : ""}`}>
      <div className="todo-text small">
        <b>{name}</b> · {w.title}: {w.text}
      </div>
      <div className="todo-do">
        {asked && rolled === undefined && !canRoll ? <span className="small">{w.roll}:</span> : null}
        {asked && rolled === undefined && canRoll ? (
          <>
            {theirs ? <span className="small muted">{name}'s player rolls it.</span> : null}
            <button type="button" className={theirs ? "small ghost" : "primary small"} disabled={busy} onClick={(e) => void roll(e)} title={theirs ? "Roll it for them, with the bonus from their sheet" : "Shift: advantage, ctrl: disadvantage"}>
              <Icon name="d20" size={13} /> {theirs ? "Roll it yourself" : w.roll}
            </button>
          </>
        ) : null}
        {gm && damageOnly ? (
          <button type="button" className="primary small" disabled={busy} onClick={(e) => void roll(e)}>
            <Icon name="d20" size={13} /> Roll {turn!.damage}
            {turn!.type ? ` ${turn!.type}` : ""}
          </button>
        ) : null}
        {gift && (gm || !!store?.editable) ? (
          <button type="button" className="primary small" disabled={busy} onClick={() => void settle(true)}>
            {gift}
          </button>
        ) : null}
        {asked ? (
          rolled !== undefined && !gm ? (
            <span className="small muted">Rolled {rolled}: the GM says if that's enough.</span>
          ) : (
            <>
              {rolled !== undefined ? <span className="small">Rolled {rolled}:</span> : null}
              <button type="button" className={rolled !== undefined ? "small good" : "link-btn small"} disabled={busy} onClick={() => void settle(true)}>
                Saved
              </button>
              <button type="button" className={rolled !== undefined ? "small bad" : "link-btn small"} disabled={busy} onClick={() => void settle(false)}>
                Failed
              </button>
            </>
          )
        ) : null}
        {gm ? (
          <button
            type="button"
            className="icon-btn small"
            title={`${w.done}: nothing happens`}
            aria-label={`Dismiss: ${w.title} on ${name}`}
            disabled={busy}
            onClick={() => void run(async () => void (await settleTodo(todo.id, { skip: true })))}
          >
            <Icon name="close" size={13} />
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** Everything due now. `only`: for this one in the turn order. */
export function Todos({ state, only, store, names }: { state: CombatState; only?: string; store?: CharacterStore; names: ReadonlyMap<string, string> }) {
  const app = useApp();
  const gm = app.player.role === "GM";
  const list = (state.todo ?? []).filter((t) => (only ? t.who === only : true) && (gm || !t.secret) && names.has(t.who));
  if (!list.length) return null;
  return (
    <div className="todos" role="group" aria-label="Due now">
      {list.map((t) => (
        <TodoRow key={t.id} todo={t} name={names.get(t.who)!} state={state} store={store} />
      ))}
    </div>
  );
}
