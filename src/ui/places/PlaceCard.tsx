/**
 * An open place, to be read at the table: what's read aloud set apart from
 * what only the DM knows, then who's there, what can be found, and what the
 * players may read.
 */
import { useState } from "react";
import type { KeyPart } from "../../dm/keyText";
import { sharePlayersPart, unsharePlayersPart } from "../../dm/places";
import { showItem } from "../../dm/encounters";
import { IconButton } from "../components";
import { useApp } from "../context";
import { Icon } from "../Icon";
import { CreaturesOf } from "./Creatures";
import { PagesOf } from "./PageButton";
import { PlayOf, Text } from "./Text";
import type { Place, Places } from "./usePlaces";

const TONE: Partial<Record<KeyPart["kind"], string>> = { treasure: "loot", notes: "secret" };

function Part({ part }: { part: KeyPart }) {
  if (part.kind === "read")
    return part.text ? (
      <div className="pl-read" title="To be read aloud">
        <Text text={part.text} />
      </div>
    ) : null;
  return (
    <section>
      {part.label ? <h4 className={`pl-h ${TONE[part.kind] ?? ""}`}>{part.label}</h4> : null}
      <Text text={part.text} />
    </section>
  );
}

/** What players may read of the place, and the switch for it. */
function PlayersPart({ place, onEdit }: { place: Place; onEdit: () => void }) {
  const app = useApp();
  const [busy, setBusy] = useState(false);
  const { key } = place;
  const run = (fn: () => Promise<void>, said: string) => {
    setBusy(true);
    void fn()
      .then(() => app.showToast(said))
      .catch((err) => app.showToast((err as Error)?.message || String(err), "error"))
      .finally(() => setBusy(false));
  };
  return (
    <section className="pl-share">
      <div className="pl-share-head">
        <h4 className="pl-h shared">For the players</h4>
        {!key.playerInfo.trim() ? (
          <button type="button" className="small" onClick={onEdit}>
            <Icon name="edit" size={13} /> Write something
          </button>
        ) : key.playerVisible ? (
          <>
            <span className="small pl-there">
              <Icon name="check" size={13} /> shared
            </span>
            <button type="button" className="small" disabled={busy} title="Shows this text to the players once more, in the log" onClick={() => run(() => sharePlayersPart(key, app.player), "The players read it in the log again.")}>
              Show again
            </button>
            <button type="button" className="small" disabled={busy} onClick={() => run(() => unsharePlayersPart(key), "Not shared any more. What's in the log stays there.")}>
              Stop sharing
            </button>
          </>
        ) : (
          <button type="button" className="small" disabled={busy} title="Shows this text to the players, in the log" onClick={() => run(() => sharePlayersPart(key, app.player), "Shared: the players read it in the log.")}>
            <Icon name="share" size={13} /> Share
          </button>
        )}
      </div>
      {key.playerInfo.trim() ? <Text text={key.playerInfo} /> : <p className="muted small">What they may know about this place. You share it with one click when they get there.</p>}
    </section>
  );
}

export function PlaceCard({ place, of, onEdit, onVault }: { place: Place; of: Places; onEdit: (what?: "players") => void; onVault: () => void }) {
  const app = useApp();
  const { number, title } = place.label;
  const parts = (...kinds: KeyPart["kind"][]) => place.text.parts.filter((p) => kinds.includes(p.kind) && p.text).map((p, i) => <Part key={`${p.kind}:${p.label}:${i}`} part={p} />);
  // A key that's called "Tavern" on the map has no number to show big
  const short = number.length <= 6;
  const empty = !place.text.parts.some((p) => p.text);
  return (
    <article className="pl-card">
      <header className="pl-head">
        {short ? <span className="pl-big">{number}</span> : null}
        <h2>{short ? title : title ? `${number}: ${title}` : number}</h2>
        <span className="pl-tools">
          <IconButton icon="focus" label="Show it on the map" onClick={() => void showItem(place.key.id).catch((err) => app.showToast((err as Error)?.message || String(err), "error"))} />
          <IconButton icon="edit" size={17} label="Change the text" onClick={() => onEdit()} />
        </span>
      </header>
      {place.text.parts.map((p, i) => (p.kind === "play" ? <PlayOf key={i} part={p} /> : null))}
      {place.text.parts.map((p, i) => (p.kind === "page" && p.text ? <PagesOf key={i} part={p} onVault={onVault} /> : null))}
      {empty ? (
        <p className="muted">
          Nothing is written here yet.{" "}
          <button type="button" className="link-btn" onClick={() => onEdit()}>
            Write its text
          </button>
        </p>
      ) : null}
      {parts("plain", "read")}
      <CreaturesOf place={place} of={of} />
      {parts("features", "other")}
      {parts("treasure")}
      {parts("notes")}
      <PlayersPart place={place} onEdit={() => onEdit("players")} />
    </article>
  );
}
