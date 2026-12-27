/**
 * What waits for somebody's yes, for players: what this one wants on others
 * and the GM hasn't decided yet; and while no GM is here, what this one asked
 * another player, and what another player wants on this one's character.
 */
import { useEffect, useMemo, useState } from "react";
import { NoAnswer, THE_GM, ask } from "../../obr/ask";
import { readOpenCalls } from "../../obr/openCalls";
import { type PlayerAsk, dropPlayerAsk, dropSent, onPlayerAsks, readPlayerAsks, readSent } from "../../obr/playerAsks";
import { titleOf } from "../../rules";
import type { CharacterStore } from "../../sheet/store";
import { useApp } from "../context";
import { Icon } from "../Icon";
import { useScene } from "../sceneStore";
import { useHere } from "./creatures";
import { onSheet } from "./place";
import { listNames, saysOf, sentences } from "./words";
import "./asked.css";

/** Something this player wants on others that somebody has to say yes to first. */
export interface Asked {
  id: string;
  title: string;
  /** Who it's for: their names, and their tokens or characters. */
  on: { n: string; t?: string; c?: string }[];
  /** Who decides: the GM, or the player with this id. */
  who: string;
  to: string;
}

/** What this player waits for. */
export function useAsked(): Asked[] {
  const { player } = useApp();
  const { metadata } = useScene();
  const sent = usePlayerAsks(readSent);
  return useMemo(
    () => [
      ...readOpenCalls(metadata).flatMap(({ id, title, waits }) => (player.id && waits?.p === player.id ? [{ id, title, on: waits.on, who: "the GM", to: THE_GM }] : [])),
      ...sent.map((s) => ({ id: s.id, title: s.title, on: [{ n: s.name, c: s.character }], who: s.who, to: s.to })),
    ],
    [metadata, player.id, sent],
  );
}

/** They don't want it any more. Returns what to say. */
export async function takeBackAsked({ id, title, who, to }: Asked): Promise<string> {
  const Who = who.replace(/^the /, "The ");
  try {
    const a = await ask(to, { op: "unask", call: id });
    if (to !== THE_GM) dropSent(id);
    if (!a.ok) throw new Error(a.text ?? `${Who} has decided already.`);
    return `${title} is taken back: ${who} isn't asked any more.`;
  } catch (err) {
    if (err instanceof NoAnswer) throw new Error(to === THE_GM ? "The GM's browser didn't answer. Try again in a moment." : `${Who} isn't here to hear that.`);
    throw err;
  }
}

/** A line for each of them. */
export function AskedOfOthers() {
  const app = useApp();
  const asked = useAsked();
  const [busy, setBusy] = useState<string>();
  const back = (call: Asked) => {
    setBusy(call.id);
    takeBackAsked(call)
      .then((text) => app.showToast(text), (err) => app.showToast((err as Error)?.message || String(err), "error"))
      .finally(() => setBusy(undefined));
  };
  return (
    <>
      {asked.map((c) => (
        <div key={c.id} className="asked" role="status">
          <Icon name="hourglass" size={16} />
          <span className="asked-what">
            Waiting for {c.who}: <b>{c.title}</b> on {listNames(c.on.map((x) => x.n))}
          </span>
          <button type="button" className="link-btn small" disabled={busy === c.id} onClick={() => back(c)}>
            Take it back
          </button>
        </div>
      ))}
    </>
  );
}

/** What other players want to put on this one's characters (or, with `readSent`, what this one asked them), kept current. */
export function usePlayerAsks(): PlayerAsk[];
export function usePlayerAsks<T>(read: () => T[]): T[];
export function usePlayerAsks(read: () => unknown[] = readPlayerAsks): unknown[] {
  const [list, setList] = useState(read);
  useEffect(() => onPlayerAsks(() => setList(read())), [read]);
  return list;
}

/** On a sheet: both. */
export function WaitsForYes({ store }: { store: CharacterStore }) {
  const asks = usePlayerAsks().filter((a) => a.character === store.id);
  return (
    <>
      {asks.map((a) => (
        <PlayerAskCard key={a.id} asked={a} store={store} />
      ))}
      <AskedOfOthers />
    </>
  );
}

/** One of them, with a yes and a no. The other player hears which. */
export function PlayerAskCard({ asked, store }: { asked: PlayerAsk; store: CharacterStore | undefined }) {
  const app = useApp();
  const { members } = useHere();
  const [busy, setBusy] = useState(false);
  const { cast, from, name } = asked;
  const title = titleOf(cast.name, cast.pick);
  const { lines, length } = saysOf(cast);
  const say = (yes: boolean) => {
    setBusy(true);
    (async () => {
      const r = yes ? await onSheet({ ...cast, targets: [{ character: asked.character, name }] }, store!) : { text: `${from.name} hears that ${title} isn't on ${name}.` };
      if ("failed" in r && r.failed) throw new Error(r.text);
      dropPlayerAsk(asked.id);
      app.showToast(r.text, "info", "undo" in r && r.undo ? { label: "Undo", run: r.undo, done: `${title} is off again.` } : undefined);
      void ask(from.id, { op: "told", about: asked.id, good: yes, text: yes ? `${app.player.name} put ${title} on ${name}.` : `${app.player.name} says no to ${title} on ${name}.` }).catch(() => undefined);
    })()
      .catch((err) => app.showToast((err as Error)?.message || String(err), "error"))
      .finally(() => setBusy(false));
  };
  return (
    <div className="asked-card" role="group" aria-label={`${from.name} asks: ${title} on ${name}`}>
      <div>
        <b>{from.name}</b> asks: <b>{title}</b> on <b>{name}</b>
      </div>
      <div className="small muted">
        {cast.source?.name ? `From ${cast.source.name} · ` : ""}
        {length}
      </div>
      {lines.length ? <p className="asked-does small">{sentences(lines)}</p> : null}
      <div className="asked-do">
        <button type="button" className="primary small" disabled={busy || !store?.sheet} onClick={() => say(true)}>
          {store?.sheet ? "Add" : "One moment…"}
        </button>
        <button type="button" className="small" disabled={busy} onClick={() => say(false)}>
          No
        </button>
        {members.length && !members.some((m) => m.role === "GM") ? <span className="small muted">The GM isn't here to decide it.</span> : null}
      </div>
    </div>
  );
}
