/**
 * The small window on the map (obr/rollPrompt.ts): what this player's
 * characters have to roll, what another player asks while no DM is here, and
 * for the DM, players' spells and effects that wait. It grows and shrinks
 * with what's in it, and closes when nothing is left.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import OBR from "@owlbear-rodeo/sdk";
import { inOwlbear } from "../../obr/env";
import type { DueRoll } from "../../obr/myRolls";
import type { PlayerAsk } from "../../obr/playerAsks";
import { ASK_WINDOW, asksOff, markAsking, needsTheDm, turnOff } from "../../obr/rollPrompt";
import { cardsInSight } from "../cardsInSight";
import { IconButton } from "../components";
import { useApp } from "../context";
import { DueRow } from "../DueRow";
import { type DueResult, useDueRolls } from "../dueRolls";
import { PlayerAskCard, usePlayerAsks } from "../effects/Asked";
import { CallCard, useCalls } from "../effects/CallCards";
import { useCharacterStore } from "../hooks";
import { screenSize } from "../panels";
import { useScene } from "../sceneStore";
import "../effects/filled.css";

/** How long a result stays before it goes, and a settled spell with its Undo. */
const SHOW_MS = 5000;
const DONE_MS = 8000;
const MOST_HEIGHT = 520;
/** With the full window for an effect in it. */
const FULL_HEIGHT = 600;

function Due({ due, onResult }: { due: DueRoll; onResult: (r: DueResult) => void }) {
  const store = useCharacterStore(due.character, true);
  return <DueRow due={due} store={store} name onResult={onResult} />;
}

function Asks({ asked }: { asked: PlayerAsk }) {
  return <PlayerAskCard asked={asked} store={useCharacterStore(asked.character, true)} />;
}

export function AskView() {
  const app = useApp();
  const scene = useScene();
  const gm = app.player.role === "GM";
  const all = useDueRolls();
  const calls = useCalls();
  const [off, setOff] = useState<ReadonlySet<string>>(asksOff);
  const [results, setResults] = useState<readonly { due: DueRoll; result: DueResult }[]>([]);
  /** Spells the DM settled here: shown a moment longer, with their Undo. */
  const [shown, setShown] = useState<Readonly<Record<string, number>>>({});
  const [elsewhere, setElsewhere] = useState(false);
  const [full, setFull] = useState(false);
  const [now, setNow] = useState(Date.now);
  const root = useRef<HTMLDivElement>(null);
  const due = all.filter((d) => !off.has(d.key) && !results.some((r) => r.due.key === d.key));
  const open = gm && !elsewhere ? calls.filter((c) => needsTheDm(c) && !off.has(`dm:${c.id}`)) : [];
  const waiting = gm && !elsewhere ? calls.filter((c) => !open.includes(c) && shown[c.id] !== undefined && !off.has(`dm:${c.id}`) && (!c.done || now - c.done.at < DONE_MS)) : [];
  const asks = usePlayerAsks().filter((a) => !off.has(`ask:${a.id}`));
  const rows = due.length + results.length + asks.length + open.length + waiting.length;

  useEffect(() => {
    markAsking(true);
    return () => markAsking(false);
  }, []);

  // The turn order was opened: it has them too
  useEffect(() => {
    if (!gm) return;
    const look = () => void cardsInSight().then(setElsewhere);
    look();
    const timer = setInterval(look, 700);
    return () => clearInterval(timer);
  }, [gm]);

  const ids = open.map((c) => c.id).join();
  useEffect(() => {
    if (ids) setShown((s) => ({ ...s, ...Object.fromEntries(ids.split(",").map((id) => [id, Date.now()])) }));
  }, [ids]);

  // What's done is shown a while, and then it goes
  const doneAt = Math.min(...waiting.flatMap((c) => c.done?.at ?? []));
  useEffect(() => {
    if (!Number.isFinite(doneAt)) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, doneAt + DONE_MS - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [doneAt]);

  // As tall as what's in it
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || !inOwlbear) return;
    const tall = async () => (full ? Math.min(FULL_HEIGHT, (await screenSize()).height - 90) : Math.min(MOST_HEIGHT, Math.max(60, Math.ceil(el.offsetHeight))));
    const fit = () => void tall().then((h) => OBR.popover.setHeight(ASK_WINDOW, h)).catch(() => undefined);
    fit();
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(fit);
    observer?.observe(el);
    return () => observer?.disconnect();
  }, [full]);

  // Nothing left: it closes (not before it has looked, and not between two rays)
  const ready = scene.loaded && !!app.player.id;
  useEffect(() => {
    if (!ready || rows) return;
    const timer = setTimeout(() => {
      markAsking(false);
      if (inOwlbear) void OBR.popover.close(ASK_WINDOW);
    }, 700);
    return () => clearTimeout(timer);
  }, [ready, rows]);

  const close = () => {
    const keys = [...due.map((d) => d.key), ...asks.map((a) => `ask:${a.id}`), ...open.map((c) => `dm:${c.id}`), ...waiting.map((c) => `dm:${c.id}`)];
    turnOff(keys);
    setOff(asksOff());
    setResults([]);
  };

  return (
    <div className={`ask-window ${full ? "fills" : ""}`} ref={root}>
      <div className="ask-head">
        <span className="small">{due.length || results.length ? "Your roll" : "Waiting for you"}</span>
        <IconButton icon="close" label="Not now: it stays on your sheet and in the turn order" size={15} onClick={close} />
      </div>
      <div className="ask-body">
        {results.map(({ due: d, result }) => (
          <div key={d.key} className={`due-result ${result.good === undefined ? "" : result.good ? "good" : "bad"}`} role="status">
            <b>{d.name}</b> {result.text}
          </div>
        ))}
        {due.map((d) => (
          <Due
            key={d.key}
            due={d}
            onResult={(result) => {
              setResults((list) => [...list, { due: d, result }]);
              setTimeout(() => setResults((list) => list.filter((r) => r.due.key !== d.key)), SHOW_MS);
            }}
          />
        ))}
        {asks.map((a) => (
          <Asks key={a.id} asked={a} />
        ))}
        {[...open, ...waiting].map((c) => (
          <CallCard key={c.id} call={c} onOpen={setFull} />
        ))}
        {!rows ? <p className="small muted">Nothing to roll any more.</p> : null}
      </div>
    </div>
  );
}
