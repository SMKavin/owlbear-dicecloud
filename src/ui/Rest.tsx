/**
 * Resting: a short rest or a long one, each with what it gives back to this
 * character, and the other moments its library knows ("Midnight").
 */
import type { MouseEvent } from "react";
import { propTitle } from "../dicecloud/normalize";
import type { DCProp } from "../dicecloud/types";
import { signed } from "../engine/format";
import { propFromVariable } from "../sheet/model";
import { type RestGives, restGives } from "../sheet/resting";
import type { CharacterStore } from "../sheet/store";
import { Dialog } from "./components";
import { useApp } from "./context";
import { Icon } from "./Icon";
import "./rest.css";

const RESTS: { kind: "shortRest" | "longRest"; name: string; icon: string; time: string }[] = [
  { kind: "shortRest", name: "Short rest", icon: "coffee", time: "at least 1 hour" },
  { kind: "longRest", name: "Long rest", icon: "moon", time: "at least 8 hours" },
];

/** Those for this character: who made it can leave them out in DiceCloud. */
const restsOf = (store: CharacterStore) => (store.char?.creature.settings?.hideRestButtons ? [] : RESTS);

/** The way there, beside the hit points. */
export function RestButton({ store, moments, onOpen }: { store: CharacterStore; moments: readonly DCProp[]; onOpen: () => void }) {
  if (!store.editable || !(restsOf(store).length || moments.length)) return null;
  return (
    <button type="button" className="small rest-open" onClick={onOpen} title="A short or a long rest, with what each gives back">
      <Icon name="moon" size={13} /> Rest
    </button>
  );
}

/** (Names from DiceCloud keep their capitals: "Lay on Hands") */
const list = (names: readonly string[]) => names.map((n, i) => (i && n === "Spell slots" ? n.toLowerCase() : n)).join(", ");

/** What comes back, a line for each, and what's full already. */
function Gives({ gives, nothing }: { gives: RestGives; nothing: string }) {
  return (
    <div className="rest-gives">
      {gives.back.map((r) => (
        <div className="rest-line" key={r.name}>
          {r.name}
          <b>{r.now === undefined ? "ready again" : `${r.now} → ${r.then}`}</b>
        </div>
      ))}
      {gives.full.length ? <div className="rest-more">Full already: {list(gives.full)}</div> : null}
      {!gives.back.length && !gives.full.length ? <div className="rest-more">{nothing}</div> : null}
      {gives.ends.length ? <div className="rest-more">Ends {gives.ends.join(", ")}</div> : null}
    </div>
  );
}

export function RestDialog({ store, moments, onClose }: { store: CharacterStore; moments: readonly DCProp[]; onClose: () => void }) {
  const app = useApp();
  const dice = store.sheet!.hitDice;
  const con = Number(propFromVariable(store.char!, store.view, "constitution")?.modifier) || 0;
  const pass = (m: DCProp, e: MouseEvent) => {
    onClose();
    void app.roll(store, { kind: "action", propId: m._id }, e);
  };
  return (
    <Dialog title="Rest" onClose={onClose} className="rest-dialog">
      {restsOf(store).map((r) => {
        const spend = r.kind === "shortRest" ? dice : [];
        return (
          <section key={r.kind} className="rest-choice" aria-label={r.name}>
            <div className="rest-name">
              <Icon name={r.icon} size={17} /> {r.name} <span className="rest-time">{r.time}</span>
            </div>
            {spend.map((hd) => {
              const left = Number(hd.value) || 0;
              return (
                <div className="rest-line dice" key={hd._id}>
                  <span>
                    Spend Hit Dice to heal{" "}
                    <span className="muted small">
                      ({left} of {Number(hd.total) || 0} left)
                    </span>
                  </span>
                  <button type="button" className="small" disabled={left <= 0} title={`Spend one: roll ${hd.hitDiceSize} ${signed(con)} and heal`} onClick={(e) => void app.roll(store, { kind: "hitDie", propId: hd._id }, e)}>
                    {hd.hitDiceSize} {signed(con)}
                  </button>
                </div>
              );
            })}
            <Gives gives={restGives(store, r.kind)} nothing={spend.length ? "Nothing else comes back with it." : "Nothing on this character comes back then."} />
            <button
              type="button"
              className="primary rest-take"
              onClick={() => {
                onClose();
                void app.roll(store, { kind: "rest", rest: r.kind });
              }}
            >
              Take a {r.name.toLowerCase()}
            </button>
          </section>
        );
      })}
      {moments.map((m) => (
        <section key={m._id} className="rest-choice" aria-label={propTitle(m)}>
          <div className="rest-name">
            <Icon name="hourglass" size={17} /> {propTitle(m)}
          </div>
          <div className="rest-more">Some things come back at this time instead of with a rest.</div>
          <Gives gives={restGives(store, m.variableName!, m)} nothing="Nothing on this character comes back then." />
          <button type="button" className="rest-take" onClick={(e) => pass(m, e)}>
            {propTitle(m)}
          </button>
        </section>
      ))}
    </Dialog>
  );
}
