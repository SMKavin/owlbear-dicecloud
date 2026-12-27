/**
 * A player asks for an effect on somebody who isn't theirs: the DM's card
 * for it, among the rolls that wait (CallCards.tsx). It says who asks, for
 * what, on whom, from whom and for how long, and the DM adds it, changes it
 * first, or says no.
 */
import { useEffect, useState } from "react";
import type { Call } from "../../dm/calls";
import { whoOf } from "../../dm/calls";
import { settleCall } from "../../dm/callStore";
import { needsConcentration } from "../../dm/placing";
import { refuse } from "../../dm/requests";
import { heldBy, sameEffect } from "../../rules";
import { TokenPicture } from "../components";
import { useApp } from "../context";
import { useScene } from "../sceneStore";
import { type Creature, creatureOf, plainCreature, useHere } from "./creatures";
import { harmWords } from "./CallCards";
import { EffectWindow, startOf } from "./EffectWindow";
import { useImmunities } from "./immunities";
import { saysOf, sentences } from "./words";
import "./request.css";

/** `onOpen`: the full window opens over the card and needs its room, or it's gone again. */
export function RequestCard({ call, creatures: known, onOpen }: { call: Call; creatures: readonly Creature[]; onOpen?: (open: boolean) => void }) {
  const app = useApp();
  const [busy, setBusy] = useState(false);
  const [changing, setChanging] = useState(false);
  useEffect(() => {
    if (!changing) return;
    onOpen?.(true);
    return () => onOpen?.(false);
  }, [changing, onOpen]);
  const run = (fn: () => Promise<unknown>) => {
    setBusy(true);
    void fn()
      .catch((err) => app.showToast((err as Error)?.message || String(err), "error"))
      .finally(() => setBusy(false));
  };
  const { items } = useScene();
  const here = useHere();
  // (A token without a sheet or a stat block isn't among them, and can have a condition all the same)
  const creatures = [...known, ...call.who.flatMap(({ whose }) => (creatureOf(known, whose) ? [] : items.filter((i) => i.id === whose.token).map((i) => plainCreature(i, here))))];
  const { lines, conds, length } = saysOf(call.cast!);
  const cant = useImmunities(call.who.flatMap((w) => creatureOf(creatures, w.whose) ?? []))(conds);
  const harm = harmWords(call);
  const from = call.source && creatureOf(creatures, call.source);
  // (Cast from the sheet, it's the new one they concentrate on already)
  const drops = from?.concentration && needsConcentration(call.cast!) && !sameEffect(from.concentration, heldBy(call.cast!.name)) ? from.concentration : undefined;
  const pictures = [...new Map(call.who.map((w) => [w.whose.token ?? w.whose.character ?? w.whose.name, w.whose])).values()];
  return (
    <div className="call request" role="group" aria-label={`${call.player?.name} asks: ${call.title} on ${whoOf(call)}`}>
      <div className="rq-head">
        <span className="rq-pics">
          {pictures.slice(0, 3).map((w, i) => (
            <TokenPicture key={i} src={creatureOf(creatures, w)?.image} name={w.name ?? "?"} size={26} />
          ))}
        </span>
        <div>
          <div className="call-title">
            <b>{call.player?.name}</b> asks: <b>{call.title}</b> on <b>{whoOf(call)}</b>
          </div>
          <div className="small muted">
            {call.source?.name ? `From ${call.source.name} · ` : ""}
            {length}
          </div>
        </div>
      </div>
      {lines.length || harm ? <p className="rq-does small">{sentences([harm, ...lines])}</p> : null}
      {cant ? <p className="rq-does small warn-text">{cant}</p> : null}
      {drops ? <p className="rq-does small warn-text">{`If you add it, ${from!.name} stops concentrating on ${drops}.`}</p> : null}
      <div className="call-do">
        <button type="button" className="primary small rq-yes" disabled={busy} onClick={() => run(() => settleCall(call.id))}>
          Add
        </button>
        <button type="button" className="small" disabled={busy} title="On somebody else, for another time, or something else" onClick={() => setChanging(true)}>
          Change
        </button>
        <button type="button" className="small" disabled={busy} title={`It isn't put on, and ${call.player?.name} hears that`} onClick={() => run(() => refuse(call.id))}>
          No
        </button>
      </div>
      {changing ? (
        <EffectWindow
          request={call}
          creatures={creatures}
          targets={call.who.flatMap((w) => creatureOf(creatures, w.whose)?.key ?? [])}
          source={(call.source && creatureOf(creatures, call.source)?.key) ?? ""}
          start={startOf(call.cast!)}
          onClose={() => setChanging(false)}
        />
      ) : null}
    </div>
  );
}
