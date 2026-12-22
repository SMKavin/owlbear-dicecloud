/** The GM's say on players' spells: who saved against Hold Person, and whether the ray hit. */
import { useEffect, useState } from "react";
import { type Prompt, dropPrompt, loadPrompts, rollPrompt, settlePrompt } from "../../dm/askHost";
import { reachedBy } from "../../dm/casting";
import { putText } from "../../dm/placing";
import { onDm } from "../../dm/store";
import { titleOf } from "../../rules";
import { useApp } from "../context";
import { Icon } from "../Icon";
import { type Creature, creatureOf, useCreatures } from "./creatures";
import { listNames } from "./words";

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function usePrompts(): Prompt[] {
  const [prompts, setPrompts] = useState<Prompt[]>([]);
  useEffect(() => {
    let alive = true;
    const read = () => void loadPrompts().then((p) => alive && setPrompts(p), () => undefined);
    read();
    const stop = onDm("prompts", read);
    return () => {
      alive = false;
      stop();
    };
  }, []);
  return prompts;
}

/** How it is for one of the targets: whether it's on them, and how that's known. */
interface Verdict {
  on: boolean;
  /** "failed", "missed", "reached"; nothing: nobody has said yet. */
  word?: string;
  /** What was rolled. */
  total?: number;
}

/** What the numbers say already: the attack against its AC, or how far Sleep's hit points reach. */
export function verdictsOf(prompt: Pick<Prompt, "save" | "attack" | "pool" | "cast">, creatures: readonly (Pick<Creature, "ac" | "hp"> | undefined)[]): Verdict[] {
  const { rolled } = prompt.cast;
  const reach = prompt.pool && rolled?.pool !== undefined ? reachedBy(rolled.pool, creatures.map((c) => c?.hp)) : undefined;
  return creatures.map((c, i): Verdict => {
    if (reach && c?.hp !== undefined) return { on: reach[i], word: reach[i] ? "reached" : "not reached" };
    if (prompt.attack && rolled?.hit !== undefined && c?.ac !== undefined) {
      const hit = !!rolled.crit || rolled.hit >= c.ac;
      // Hit, and it still has a save to make
      return hit && prompt.save ? { on: true } : { on: hit, word: hit ? "hit" : "missed" };
    }
    return { on: true };
  });
}

function PromptRow({ prompt, creatures }: { prompt: Prompt; creatures: readonly Creature[] }) {
  const app = useApp();
  const { cast } = prompt;
  /** What was rolled here, or said by a click. */
  const [said, setSaid] = useState<Readonly<Record<number, Verdict>>>({});
  const [busy, setBusy] = useState(false);
  const title = titleOf(cast.name, cast.pick);
  const several = cast.targets.length > 1;
  const known = verdictsOf(
    prompt,
    cast.targets.map((t) => creatureOf(creatures, t)),
  );
  const verdicts = known.map((v, i) => said[i] ?? v);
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
  const settle = async (list: readonly Verdict[]) => {
    const targets = cast.targets.filter((_, i) => list[i].on);
    const put = await settlePrompt(prompt, targets);
    if (put) return putText(cast, put);
    if (prompt.pool) return `${title} reached nobody.`;
    if (!prompt.save || list.every((v) => v.word === "missed")) return `${title} missed.`;
    return `${several ? "Everyone" : (cast.targets[0].name ?? "The target")} saved against ${title}.`;
  };
  const roll = () =>
    run(async () => {
      // Whoever the attack missed needn't save
      const asked = cast.targets.flatMap((t, i) => (verdicts[i].word === "missed" ? [] : [{ t, i }]));
      const rolled = await rollPrompt(
        prompt,
        asked.map((a) => a.t),
      );
      const next = [...verdicts];
      for (const r of rolled) next[asked[r.at].i] = { on: !(r.ok ?? false), word: r.ok === undefined ? undefined : r.ok ? "saved" : "failed", total: r.total };
      setSaid(Object.fromEntries(next.map((v, i) => [i, v])));
      // Every one of them clear: nothing left to say
      return rolled.length === asked.length && rolled.every((r) => r.ok !== undefined) ? settle(next) : undefined;
    });
  const flip = (i: number) =>
    setSaid((s) => {
      const on = !verdicts[i].on;
      const words = prompt.pool ? ["reached", "not reached"] : prompt.save ? ["failed", "saved"] : ["hit", "missed"];
      return { ...s, [i]: { on, word: words[on ? 0 : 1], total: verdicts[i].total } };
    });
  const stuck = cast.targets.filter((_, i) => verdicts[i].on);
  const what = [
    prompt.attack ? (cast.rolled?.hit !== undefined ? `${cast.rolled.hit} to hit${cast.rolled.crit ? ", a critical hit" : ""}` : "did it hit?") : "",
    prompt.save ? `${capital(prompt.save)} save${cast.dc !== undefined ? `, DC ${cast.dc}` : ""}` : "",
    prompt.pool ? (cast.rolled?.pool !== undefined ? `${cast.rolled.pool} hit points of creatures` : "who does it reach?") : "",
  ].filter(Boolean);
  return (
    <div className="prompt">
      <div className="small">
        <b>{cast.source?.name ?? prompt.player}</b> cast <b>{title}</b> on {listNames(cast.targets.map((t) => t.name ?? "someone"))}: {what.join("; ")}
      </div>
      <div className="todo-do">
        {prompt.save ? (
          <button type="button" className="primary small" disabled={busy || verdicts.every((v) => v.word === "missed")} onClick={() => void roll()}>
            <Icon name="d20" size={13} /> Roll {several ? "the saves" : "the save"}
          </button>
        ) : null}
        <span className="small muted">{prompt.save ? "or click who saved:" : prompt.pool ? "Click who it doesn't reach:" : "Click if it missed:"}</span>
        {cast.targets.map((t, i) => {
          const v = verdicts[i];
          return (
            <button key={i} type="button" className={`chip small ${!v.on ? "good" : v.word ? "bad" : ""}`} aria-pressed={v.on} disabled={busy} title="Click to change it" onClick={() => flip(i)}>
              {t.name ?? "Someone"}
              {v.total !== undefined ? ` ${v.total}` : ""}
              {v.word ? `: ${v.word}` : ""}
            </button>
          );
        })}
        <button type="button" className={prompt.save ? "small" : "small primary"} disabled={busy} onClick={() => void run(() => settle(verdicts))}>
          {stuck.length ? `Put it on ${stuck.length === 1 ? (stuck[0].name ?? "them") : stuck.length === cast.targets.length ? (stuck.length === 2 ? "both" : `all ${stuck.length}`) : `${stuck.length} of them`}` : "It's on nobody"}
        </button>
        <button type="button" className="icon-btn small" title="Drop it: nothing happens" aria-label={`Drop ${title}`} disabled={busy} onClick={() => void run(async () => void (await dropPrompt(prompt.id)))}>
          <Icon name="close" size={13} />
        </button>
      </div>
    </div>
  );
}

function PromptList({ prompts }: { prompts: readonly Prompt[] }) {
  const creatures = useCreatures();
  return (
    <div className="prompts" role="group" aria-label="Players' spells waiting for you">
      {prompts.map((p) => (
        <PromptRow key={p.id} prompt={p} creatures={creatures} />
      ))}
    </div>
  );
}

export function Prompts() {
  const prompts = usePrompts();
  return prompts.length ? <PromptList prompts={prompts} /> : null;
}
