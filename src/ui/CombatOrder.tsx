/** The turn order as players see it: a banner over the sheet, and the list. */
import { useState } from "react";
import { HEALTH_LABEL } from "../dm/instances";
import type { PublicCombat } from "../dm/combat";
import { usePublicCombat } from "./dm/hooks";

function cap(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function CombatOrderList({ combat, me }: { combat: PublicCombat; me?: string }) {
  return (
    <ol className="co-list">
      {combat.list.map((c) => {
        const turn = combat.started && combat.turn === c.id;
        return (
          <li key={c.id} className={`co-row ${turn ? "turn" : ""} ${c.health === "down" ? "out" : ""}`} aria-current={turn ? "step" : undefined}>
            <span className="ct-marker" aria-hidden>
              {turn ? "▶" : ""}
            </span>
            <span className="co-init">{c.init ?? "–"}</span>
            <span className="co-main">
              <span className="co-name">
                {c.name}
                {me && c.owner === me ? <span className="tag yours">you</span> : null}
                {c.health ? <span className={`tag health ${c.health}`}>{HEALTH_LABEL[c.health]}</span> : null}
              </span>
              {c.conditions.length || c.effects.length || c.concentration ? (
                <span className="ct-chips">
                  {c.conditions.map((x) => (
                    <span key={x} className="chip condition on small">
                      {cap(x)}
                    </span>
                  ))}
                  {c.effects.map((e, i) => (
                    <span key={i} className="chip effect small">
                      {e.name}
                      {e.left !== undefined ? ` ${e.left}` : ""}
                    </span>
                  ))}
                  {c.concentration ? <span className="chip concentration small">◆ {c.concentration}</span> : null}
                </span>
              ) : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** "Round 2 · Goblin 1's turn", over the sheet while there's a fight. Opens the order. */
export function TurnBanner({ me }: { me?: string }) {
  const combat = usePublicCombat();
  const [open, setOpen] = useState(false);
  if (!combat || !combat.list.length) return null;
  const current = combat.list.find((c) => c.id === combat.turn);
  const mine = current?.owner && current.owner === me;
  return (
    <div className={`turn-banner ${mine ? "mine" : ""}`}>
      <button type="button" className="turn-banner-head" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span>
          {combat.started ? (
            <>
              <b>Round {combat.round}</b>
              {current ? <> · {mine ? <b>your turn ({current.name})</b> : `${current.name}'s turn`}</> : null}
            </>
          ) : (
            <b>A fight is about to start: roll initiative</b>
          )}
        </span>
        <span className="muted small">{open ? "Hide" : "Turn order"}</span>
      </button>
      {open ? <CombatOrderList combat={combat} me={me} /> : null}
    </div>
  );
}
