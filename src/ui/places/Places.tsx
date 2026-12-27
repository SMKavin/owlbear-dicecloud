/**
 * Places: every location key of the open map, for the DM at the table. A
 * list with a search; one that's open keeps the numbers of the others along
 * the top, so the next room is one click away. The keys themselves are Map
 * Location Keys' (see obr/locationKeys.ts), on the map and nowhere else.
 */
import { useEffect, useState } from "react";
import { inOwlbear } from "../../obr/env";
import { changeKeys } from "../../obr/placeItems";
import { placeName } from "../../dm/keyText";
import { plural } from "../../engine/format";
import { onStorageKey, readJSON, writeJSON } from "../../storage";
import { Empty } from "../components";
import { useApp } from "../context";
import { useScene } from "../dm/hooks";
import { Icon } from "../Icon";
import { KeyForm, forgetDraft } from "./KeyForm";
import { PlaceCard } from "./PlaceCard";
import { type Place, type Places as PlacesOf, matchPlace, usePlaces } from "./usePlaces";
import "./places.css";

/** Where the page is: it's there again when the window was closed in between. */
type View = { at: "list" } | { at: "key"; id: string } | { at: "edit"; id: string; what?: "players" };

const VIEW = "places.view";
/** What a key's own menu on the map asks for: { id, at }. */
export const SHOW_PLACE = "places.show";

function asked(): string | undefined {
  const show = readJSON<{ id: string; at: number } | null>(SHOW_PLACE, null);
  return show && Date.now() - show.at < 10_000 ? show.id : undefined;
}

function Marks({ place }: { place: Place }) {
  const status = place.encounters.map((e) => e.status);
  return (
    <span className="pl-marks">
      {status.includes("fighting") ? (
        <span className="pl-mark fight">
          <Icon name="swords" size={13} /> in the fight
        </span>
      ) : status.includes("hidden") || status.includes("partly") ? (
        <span className="pl-mark" title="Its creatures are on the map, hidden from players">
          <Icon name="eye-off" size={13} /> hidden
        </span>
      ) : null}
      {place.key.playerVisible ? (
        <span className="pl-mark shared" title="The players may read their part">
          <Icon name="eye" size={13} /> shared
        </span>
      ) : null}
      {place.music.length ? <Icon name="note" size={13} title="It has music" /> : null}
      {place.pages.length ? <Icon name="sheet" size={13} title="It has a page" /> : null}
    </span>
  );
}

function Row({ place, of, snippet, onOpen }: { place: Place; of: PlacesOf; snippet?: string; onOpen: () => void }) {
  const { number, title } = place.label;
  const who = place.creatures.creatures
    .filter((c) => !c.where)
    .map((c) => {
      const entry = of.monsterOf(c);
      const name = entry && c.found.includes(entry) ? entry.name : c.name;
      return c.count > 1 ? `${c.count} ${c.found.length ? plural(name) : name}` : name;
    })
    .join(", ");
  const short = number.length <= 6;
  return (
    <li>
      <button type="button" className="pl-row" onClick={onOpen}>
        {short ? <span className="pl-n">{number}</span> : null}
        <span className="pl-t">
          <b>{short ? title || "No title yet" : title ? `${number}: ${title}` : number}</b>
          {snippet ? <span className="muted small">{snippet}</span> : who ? <span className="muted small">{who}</span> : null}
        </span>
        <Marks place={place} />
      </button>
    </li>
  );
}

/** The numbers of every place, along the top of an open one. */
function Strip({ places, on, onOpen, onList }: { places: Place[]; on: string; onOpen: (id: string) => void; onList: () => void }) {
  return (
    <nav className="pl-strip" aria-label="Places">
      <button type="button" className="pl-num all" onClick={onList}>
        <Icon name="list" size={16} /> List
      </button>
      {places.map((p) => (
        <button
          type="button"
          key={p.key.id}
          className={`pl-num ${p.key.id === on ? "on" : ""} ${p.encounters.some((e) => e.status === "fighting") ? "fight" : ""}`}
          aria-current={p.key.id === on || undefined}
          title={placeName(p.key)}
          onClick={() => onOpen(p.key.id)}
        >
          {p.label.number}
        </button>
      ))}
    </nav>
  );
}

function NoPlaces() {
  return (
    <div className="pl-none">
      <p>
        <b>Places</b> are the numbers on your map, with what you need when the players get there: what to read aloud, who's there, what can be found. Its creatures are one click away from the map and the fight.
      </p>
    </div>
  );
}

export function Places() {
  const app = useApp();
  const scene = useScene();
  const of = usePlaces();
  const { places } = of;
  const [view, setView] = useState<View>(() => {
    const id = asked();
    return id ? { at: "key", id } : readJSON<View>(VIEW, { at: "list" });
  });
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const go = (next: View) => {
    setView(next);
    writeJSON(VIEW, next);
  };
  useEffect(
    () =>
      onStorageKey(SHOW_PLACE, () => {
        const id = asked();
        if (id) setView({ at: "key", id });
      }),
    [],
  );

  const open = view.at === "list" ? undefined : places.find((p) => p.key.id === view.id);
  // A new place starts at its top
  const openId = open?.key.id;
  useEffect(() => {
    if (openId) document.querySelector(".pl-card")?.closest(".app-page, .panel-body")?.scrollTo({ top: 0 });
  }, [openId]);

  if (!inOwlbear) return <Empty>Open this in Owlbear Rodeo to see the places of a map.</Empty>;
  if (!scene.loaded) return null;
  if (!of.ready) return <Empty>Open a scene to see its places.</Empty>;

  if (open && view.at === "edit") {
    const { key } = open;
    return (
      <div className="places">
        <KeyForm
          key={key.id}
          id={key.id}
          start={{ name: key.name, description: key.description, playerInfo: key.playerInfo, shared: key.playerVisible }}
          title={`Change ${placeName(key)}`}
          save="Save"
          busy={busy}
          focus={view.what}
          onBack={() => go({ at: "key", id: key.id })}
          onSave={(content) => {
            setBusy(true);
            void changeKeys(new Map([[key.id, { name: content.name, description: content.description, playerInfo: content.playerInfo }]]))
              .then(() => {
                forgetDraft();
                go({ at: "key", id: key.id });
              })
              .catch((err) => app.showToast(`Couldn't save it: ${(err as Error)?.message || err}`, "error"))
              .finally(() => setBusy(false));
          }}
        />
      </div>
    );
  }

  if (open) {
    return (
      <div className="places">
        <div className="pl-stick">
          <Strip places={places} on={open.key.id} onOpen={(id) => go({ at: "key", id })} onList={() => go({ at: "list" })} />
        </div>
        <PlaceCard key={open.key.id} place={open} of={of} onEdit={(what) => go({ at: "edit", id: open.key.id, what })} />
      </div>
    );
  }

  const found = places.map((place) => ({ place, match: matchPlace(place, query) })).filter((x) => x.match);
  return (
    <div className="places">
      {places.length ? (
        <div className="pl-top">
          <span className="pl-search">
            <Icon name="search" size={16} />
            <input
              type="search"
              placeholder="Search places"
              aria-label="Search places"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && found.length) go({ at: "key", id: found[0].place.key.id });
              }}
            />
          </span>
        </div>
      ) : (
        <NoPlaces />
      )}
      {found.length ? (
        <ul className="pl-rows">
          {found.map(({ place, match }) => (
            <Row key={place.key.id} place={place} of={of} snippet={match?.snippet} onOpen={() => go({ at: "key", id: place.key.id })} />
          ))}
        </ul>
      ) : places.length ? (
        <Empty>Nothing on this map has “{query}” in it.</Empty>
      ) : null}
      {places.length ? (
        <p className="pl-safe">
          <Icon name="lock" size={14} />
          <span>What's written in a place reaches every player's browser, shared or not, because it's part of the map. Only what you share is shown to them.</span>
        </p>
      ) : null}
    </div>
  );
}
