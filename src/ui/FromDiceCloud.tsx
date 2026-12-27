/**
 * The way to the character's own sheet in DiceCloud, and what it has there
 * that belongs nowhere on this one (a library's introduction, a switch of a
 * homemade one). Behind the cloud at the top and in one quiet line at the
 * end: whoever needs it finds it, and what a player never uses can be hidden.
 */
import { useEffect, useState } from "react";
import { characterUrl } from "../dicecloud/api";
import { propTitle } from "../dicecloud/normalize";
import type { DCProp } from "../dicecloud/types";
import type { CharacterStore } from "../sheet/store";
import { onStorageKey, readJSON, writeJSON } from "../storage";
import { Dialog } from "./components";
import { Cards, Controls, EventButton, Switch } from "./Controls";
import { useApp } from "./context";
import { Icon } from "./Icon";
import { Markdown } from "./Markdown";
import "./fromDiceCloud.css";

/** What a player has hidden there, the same in both places. */
export interface Hidden {
  ids: readonly string[];
  set: (id: string, hidden: boolean) => void;
}

export function useHidden(characterId: string): Hidden {
  const key = `hidden.${characterId}`;
  const [, redraw] = useState(0);
  // (Another page may have the same sheet open)
  useEffect(() => onStorageKey(key, () => redraw((n) => n + 1)), [key]);
  const ids = readJSON<string[]>(key, []);
  return {
    ids,
    set: (id, hidden) => {
      const next = [...ids.filter((x) => x !== id), ...(hidden ? [id] : [])];
      writeJSON(key, next.length ? next : undefined);
      redraw((n) => n + 1);
    },
  };
}

function OpenThere({ store }: { store: CharacterStore }) {
  const app = useApp();
  return (
    <a className="open-there" href={characterUrl(store.id, app.settings.dicecloudUrl)} target="_blank" rel="noopener noreferrer">
      Open in DiceCloud <Icon name="expand" size={13} />
    </a>
  );
}

const titleFor = (store: CharacterStore) => `Also on ${store.editable ? "your" : "the"} DiceCloud sheet`;

/** Each with what's in it, and a button to hide it. */
function Others({ store, others, hide }: { store: CharacterStore; others: readonly DCProp[]; hide: Hidden }) {
  const [all, setAll] = useState(false);
  const away = others.filter((o) => hide.ids.includes(o._id));
  const shown = all ? others : others.filter((o) => !away.includes(o));
  return (
    <>
      <p className="hint">These belong to nothing else on this sheet. Hide what you never use.</p>
      {shown.length ? (
        <ul className="others">
          {shown.map((o) => {
            const hidden = away.includes(o);
            const text = o.description?.value || o.description?.text || o.summary?.value || o.summary?.text;
            return (
              <li key={o._id} className={hidden ? "off" : ""}>
                <div className="other-head">
                  <b>{propTitle(o)}</b>
                  <button type="button" className="link-btn small" onClick={() => hide.set(o._id, !hidden)}>
                    {hidden ? "Show again" : "Hide"}
                  </button>
                </div>
                {text ? <Markdown text={text} /> : null}
                {o.type === "toggle" ? <Switch store={store} toggle={o} /> : null}
                {o.type === "action" && store.editable ? <EventButton store={store} event={o} /> : null}
                <Cards of={o} />
                <Controls store={store} of={o} />
              </li>
            );
          })}
        </ul>
      ) : null}
      {away.length ? (
        <button type="button" className="link-btn small" onClick={() => setAll(!all)}>
          {all ? "Leave out what's hidden" : `${away.length} hidden. Show`}
        </button>
      ) : null}
    </>
  );
}

/** One line at the end of the sheet, which opens. */
export function FromDiceCloud({ store, others, hide }: { store: CharacterStore; others: readonly DCProp[]; hide: Hidden }) {
  const [open, setOpen] = useState(false);
  const left = others.filter((o) => !hide.ids.includes(o._id)).length;
  return (
    <section className="from-dc" aria-label="From DiceCloud">
      <div className="from-dc-head">
        {others.length ? (
          <button type="button" className="from-dc-fold" aria-expanded={open} onClick={() => setOpen(!open)}>
            <Icon name="chevron" size={14} /> {titleFor(store)} {left ? <span className="muted">({left})</span> : null}
          </button>
        ) : (
          <span className="muted">This sheet comes from DiceCloud.</span>
        )}
        <OpenThere store={store} />
      </div>
      {open && others.length ? <Others store={store} others={others} hide={hide} /> : null}
    </section>
  );
}

/** Behind the cloud at the top. `status`: how the sheet and DiceCloud keep together now. */
export function DiceCloudDialog({ store, others, hide, status, onClose }: { store: CharacterStore; others: readonly DCProp[]; hide: Hidden; status: string; onClose: () => void }) {
  return (
    <Dialog
      title="DiceCloud"
      onClose={onClose}
      actions={
        <button type="button" onClick={() => void store.refresh()}>
          <Icon name="refresh" size={15} /> Get the latest
        </button>
      }
    >
      <p className="dc-status">
        <Icon name={store.status.live === "live" ? "cloud" : "cloudOff"} size={16} /> {status}
      </p>
      <p>
        <OpenThere store={store} />
      </p>
      {others.length ? (
        <>
          <h3 className="others-title">{titleFor(store)}</h3>
          <Others store={store} others={others} hide={hide} />
        </>
      ) : null}
    </Dialog>
  );
}
