/**
 * A player asks for an effect on somebody who isn't theirs: the DM's card
 * for it, among the rolls that wait (CallCards.tsx). It says who asks, for
 * what, on whom, from whom and for how long, and the DM adds it, changes it
 * first, or says no.
 */
import { useState } from "react";
import type { Call } from "../../dm/calls";
import { whoOf } from "../../dm/calls";
import { dropCall, settleCall } from "../../dm/callStore";
import { conditionLabel } from "../../dm/conditionNames";
import type { Cast } from "../../obr/ask";
import { concOf, condsOf, findDef, fxLines, lasts, lastsLine, linesOf, paramsOf } from "../../rules";
import { TokenPicture } from "../components";
import { useApp } from "../context";
import { type Creature, creatureOf } from "./creatures";
import { harmWords } from "./CallCards";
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

export function RequestCard({ call, creatures }: { call: Call; creatures: readonly Creature[] }) {
  const app = useApp();
  const [busy, setBusy] = useState(false);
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
        <button type="button" className="small" disabled={busy}>
          Change
        </button>
        <button type="button" className="small" disabled={busy} onClick={() => run(() => dropCall(call.id))}>
          No
        </button>
      </div>
    </div>
  );
}
