/**
 * DiceCloud's switches and buttons on whatever they belong to: a feature's
 * own rolls on that feature, "Load Wizard Spells" with that list of spells
 * (sheet/places.ts says what belongs where).
 */
import { createContext, useContext } from "react";
import { propTitle } from "../dicecloud/normalize";
import type { DCProp } from "../dicecloud/types";
import { NOWHERE, type Places, isOn } from "../sheet/places";
import type { CharacterStore } from "../sheet/store";
import { useApp } from "./context";
import { Markdown, plainText } from "./Markdown";
import "./controls.css";

/** Where everything of the open sheet goes. */
export const PlacesContext = createContext<Places>(NOWHERE);

export function Switch({ store, toggle }: { store: CharacterStore; toggle: DCProp }) {
  const on = isOn(toggle);
  const flippable = !!toggle.enabled || !!toggle.disabled;
  return (
    <button
      type="button"
      className={`dc-switch ${on ? "on" : ""}`}
      role="switch"
      aria-checked={on}
      disabled={!store.canWrite || !flippable}
      title={!flippable ? "DiceCloud works out whether this is on" : store.canWrite ? `Turn it ${on ? "off" : "on"}` : store.editable ? "Log in to DiceCloud (in Settings) to switch this from Owlbear" : "Only its player can switch this"}
      onClick={() => store.flipToggle(toggle)}
    >
      <span className="mini-switch" aria-hidden />
      {propTitle(toggle)}
    </button>
  );
}

/** One of DiceCloud's buttons (an action of the kind "event"). */
export function EventButton({ store, event }: { store: CharacterStore; event: DCProp }) {
  const app = useApp();
  return (
    <button type="button" className="small" title={plainText(event.summary?.value || event.summary?.text) || undefined} onClick={(e) => void app.roll(store, { kind: "action", propId: event._id }, e)}>
      {propTitle(event)}
    </button>
  );
}

/** What a button's text works out for this character, if anything: "This omen's roll is: 14." */
export function workedOut(event: DCProp): string {
  const { text, value } = event.summary ?? {};
  const line = text?.split("\n").findIndex((l) => l.includes("{")) ?? -1;
  return line < 0 ? "" : plainText(value?.split("\n")[line]);
}

/** The switches and buttons that sit in something. */
export function Controls({ store, of }: { store: CharacterStore; of: DCProp }) {
  const held = useContext(PlacesContext).at.get(of._id);
  const buttons = store.editable ? (held?.buttons ?? []) : [];
  if (!held?.switches.length && !buttons.length) return null;
  return (
    <div className="dc-controls">
      {held?.switches.map((t) => <Switch key={t._id} store={store} toggle={t} />)}
      {buttons.map((e) => {
        const says = workedOut(e);
        if (!says) return <EventButton key={e._id} store={store} event={e} />;
        return (
          <div key={e._id} className="dc-says">
            <EventButton store={store} event={e} /> {says}
          </div>
        );
      })}
    </div>
  );
}

/** What only is to be read in it: with its description. */
export function Cards({ of }: { of: DCProp }) {
  const held = useContext(PlacesContext).at.get(of._id);
  if (!held?.cards.length) return null;
  return (
    <>
      {held.cards.map((c) => (
        <div key={c._id} className="dc-card">
          <b>{propTitle(c)}</b>
          <Markdown text={c.description?.value || c.description?.text} />
        </div>
      ))}
    </>
  );
}
