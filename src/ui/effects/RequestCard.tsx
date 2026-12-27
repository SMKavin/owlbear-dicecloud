/**
 * A player asks for an effect on somebody who isn't theirs: the DM's card
 * for it, among the rolls that wait (CallCards.tsx). It says who asks, for
 * what, on whom, from whom and for how long, and the DM adds it, changes it
 * first, or says no.
 */
import { useState } from "react";
import type { Call } from "../../dm/calls";
import { whoOf } from "../../dm/calls";
import { settleCall } from "../../dm/callStore";
import { conditionLabel } from "../../dm/conditionNames";
import { refuse } from "../../dm/requests";
import type { Cast } from "../../obr/ask";
import { concOf, condsOf, findDef, fxLines, lasts, lastsLine, linesOf, paramsOf } from "../../rules";
import { TokenPicture } from "../components";
import { useApp } from "../context";
import { type Creature, creatureOf } from "./creatures";
import { harmWords } from "./CallCards";
import { EffectWindow, startOf } from "./EffectWindow";
import { listNames } from "./words";
import "./request.css";

/** What it does, a line for each, and how long it lasts. */
export function saysOf(cast: Omit<Cast, "targets">): { lines: string[]; length: string } {
  const found = cast.own ? undefined : findDef(cast.name);
  const p = found && paramsOf(found.def, { ...cast, pick: cast.pick ?? found.pick });
  const conds = cast.conds ?? (found && p ? condsOf(found.def, p) : []);
  const gives = conds.filter((c) => c !== cast.name.toLowerCase()).map(conditionLabel);
  const does = found && p ? linesOf(found.def, p, cast.dc) : cast.own ? fxLines(cast.own) : [];
  const conc = cast.conc ?? (!!found && !!p && concOf(found.def, p));
  const time = cast.rounds !== undefined ? lasts(cast.rounds ?? undefined) : found && p ? lastsLine(found.def, p) : lasts(undefined);
  return { lines: [listNames(gives), ...does, cast.note ?? ""].filter(Boolean), length: conc ? `while ${cast.source?.name ?? "its caster"} concentrates${time === "until it's removed" ? "" : `, up to ${time}`}` : time };
}

const sentences = (list: readonly string[]) => list.filter(Boolean).map((x) => (/[.!?]$/.test(x) ? x : `${x}.`)).join(" ");

/** `onOpen`: the full window opens over the card, or closes, and needs its room. */
export function RequestCard({ call, creatures, onOpen }: { call: Call; creatures: readonly Creature[]; onOpen?: (open: boolean) => void }) {
  const app = useApp();
  const [busy, setBusy] = useState(false);
  const [changing, setChanging] = useState(false);
  const change = (open: boolean) => {
    setChanging(open);
    onOpen?.(open);
  };
  const run = (fn: () => Promise<unknown>) => {
    setBusy(true);
    void fn()
      .catch((err) => app.showToast((err as Error)?.message || String(err), "error"))
      .finally(() => setBusy(false));
  };
  const { lines, length } = saysOf(call.cast!);
  const harm = harmWords(call);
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
      <div className="call-do">
        <button type="button" className="primary small rq-yes" disabled={busy} onClick={() => run(() => settleCall(call.id))}>
          Add
        </button>
        <button type="button" className="small" disabled={busy} title="On somebody else, for another time, or something else" onClick={() => change(true)}>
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
          onClose={() => change(false)}
        />
      ) : null}
    </div>
  );
}
