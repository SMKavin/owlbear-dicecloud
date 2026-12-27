/**
 * The creatures of a place: each with its stat block a click away, and
 * another click that puts it on the map beside the key, hidden, in the
 * place's encounter. Then the encounter itself: into the fight, revealed.
 */
import { useState } from "react";
import { type Creature, pickKey } from "../../dm/creatures";
import { type EncounterSummary, STATUS_LABEL, encounterToFight, revealEncounter, showEncounter } from "../../dm/encounters";
import { placeName } from "../../dm/keyText";
import { type MonsterEntry, getMonster } from "../../dm/library";
import { crLabel } from "../../dm/monster";
import { MOST, putCreatures, savePick } from "../../dm/places";
import { tokenImageUrl } from "../../dm/tokens";
import { plural } from "../../engine/format";
import { Dialog, Menu, Spinner, TokenPicture } from "../components";
import { useApp } from "../context";
import { crowd } from "../dm/Encounters";
import { MonsterSearch } from "../dm/MonsterLibrary";
import { StatBlock } from "../dm/StatBlock";
import { useDmSettings, useMonster } from "../dm/hooks";
import { Icon } from "../Icon";
import { Markdown } from "../Markdown";
import { showPage } from "../showPage";
import type { Place, Places } from "./usePlaces";

/** "2 × Goblin", or one of them without a number. */
const several = (count: number, name: string) => (count > 1 ? `${count} × ${name}` : name);

/** A monster's whole stat block, folded out under its line. */
function Stats({ id, book }: { id: string; book: string }) {
  const monster = useMonster(id);
  if (monster === undefined) return <Spinner />;
  if (!monster) return <p className="small muted">Its stat block isn't here any more. Pick another one.</p>;
  return (
    <div className="pl-stats">
      <StatBlock monster={monster} sourceName={book} />
    </div>
  );
}

function CreatureRow({ c, there, of, onPut, busy }: { c: Creature; there: number; of: Places; onPut: (list: { entry: MonsterEntry; count: number }[]) => void; busy: boolean }) {
  const [open, setOpen] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const entry = of.monsterOf(c);
  const missing = Math.min(MOST, c.count) - there;
  const pick = (id: string) => {
    setChoosing(false);
    void savePick(pickKey(c.name), id);
  };
  // The key's own word, if it was another monster that was picked for it
  const name = entry && c.found.includes(entry) ? entry.name : c.name;
  return (
    <li className="pl-crea">
      <div className="pl-crea-line">
        <TokenPicture src={entry ? tokenImageUrl({ type: entry.type }) : undefined} name={name} size={32} />
        <span className="pl-who">
          <b>{several(c.count, name)}</b> {c.note ? <span className="muted">{c.note}</span> : null}
          {c.where ? <span className="muted">in “{c.where}”</span> : null}
          {entry ? (
            <span className="muted small pl-crea-facts">
              {name !== entry.name ? `${entry.name} · ` : ""}CR {crLabel(entry.cr)} · {entry.hp} HP · AC {entry.ac} ·{" "}
              <Menu label={<>{of.bookOf(entry).replace(" (2014)", "")} ▾</>} title={c.found.length > 1 ? `${c.found.length} books have a ${c.name}: pick another one` : `From ${of.bookOf(entry)}. Use another monster`}>
                {c.found.map((e) => (
                  <button type="button" key={e.id} onClick={() => pick(e.id)} aria-pressed={e.id === entry.id}>
                    {e.id === entry.id ? <Icon name="check" size={13} /> : <span className="pl-gap" />} {e.name === c.name ? "" : `${e.name}, `}
                    {of.bookOf(e)} <span className="muted">CR {crLabel(e.cr)}</span>
                  </button>
                ))}
                <button type="button" onClick={() => setChoosing(true)}>
                  <Icon name="search" size={13} /> Another monster…
                </button>
              </Menu>
            </span>
          ) : (
            <span className="small pl-unknown">{of.libraryReady ? "Not in your monster library" : "Looking in the library…"}</span>
          )}
        </span>
        {entry ? (
          <>
            <button type="button" className="small" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
              {open ? "Close" : "Stat block"}
            </button>
            {missing > 0 ? (
              <button type="button" className="small" disabled={busy} title="Hidden from players, beside the number on the map" onClick={() => onPut([{ entry, count: missing }])}>
                <Icon name="place" size={13} /> Put {there ? `${missing} more` : missing > 1 ? missing : "it"} on map
              </button>
            ) : (
              <span className="small pl-there">
                <Icon name="check" size={13} /> on the map
              </span>
            )}
          </>
        ) : of.libraryReady ? (
          <button type="button" className="small" onClick={() => setChoosing(true)}>
            Choose a monster
          </button>
        ) : null}
      </div>
      {open && entry ? <Stats id={entry.id} book={of.bookOf(entry)} /> : null}
      {choosing ? (
        <Dialog title={`Which monster is “${c.name}”?`} className="dialog-tall" onClose={() => setChoosing(false)}>
          <p className="small muted">It counts for every “{c.name}” from now on. One of your own, made under Monsters, is found by its name.</p>
          <MonsterSearch onOpen={pick} initial={entry ? "" : c.name} />
        </Dialog>
      ) : null}
    </li>
  );
}

/** An encounter at this place: who's in it, and the two things to do with it at the table. */
function EncounterLine({ s, place }: { s: EncounterSummary; place: Place }) {
  const app = useApp();
  const [settings] = useDmSettings();
  const id = s.enc.id;
  const all = s.members.length;
  const run = (fn: () => Promise<unknown>, ok?: string) =>
    void fn()
      .then(() => ok && app.showToast(ok))
      .catch((err) => app.showToast((err as Error)?.message || String(err), "error"));
  const fighting = s.inFight > 0 && s.inFight === all;
  return (
    <div className="pl-enc">
      <span className="pl-enc-who">
        <button type="button" className="link-btn" title="Select its tokens and show them on the map" onClick={() => run(() => showEncounter(id))} disabled={!all}>
          {s.enc.name === placeName(place.key) ? "Encounter" : s.enc.name}
        </button>{" "}
        <span className="muted small">
          {all ? crowd(s.members) : "no tokens yet"} · {STATUS_LABEL[s.status].toLowerCase()}
        </span>
      </span>
      {fighting ? (
        <button type="button" className="small" onClick={() => void showPage("fight")}>
          <Icon name="swords" size={13} /> Turn order
        </button>
      ) : all ? (
        <button
          type="button"
          className="primary small"
          title="Put them in the turn order and roll their initiative"
          onClick={() => run(() => encounterToFight(id), `In the turn order, initiative rolled.${s.hidden ? " Reveal them when the players see them." : ""}`)}
        >
          <Icon name="swords" size={13} /> {s.inFight ? "Add the rest" : "Add to fight"}
        </button>
      ) : null}
      {s.hidden ? (
        <button type="button" className="small" title="Show its tokens to the players" onClick={() => run(() => revealEncounter(id, true, { location: settings.revealLocation }), "The players see them now.")}>
          <Icon name="eye" size={13} /> Reveal
        </button>
      ) : null}
    </div>
  );
}

export function CreaturesOf({ place, of }: { place: Place; of: Places }) {
  const app = useApp();
  const [busy, setBusy] = useState(false);
  const { creatures, rest } = place.creatures;

  // Who of them stands on the map already: the tokens of this place's encounters, each counted once
  const tokens = new Map<string, number>();
  for (const e of place.encounters) for (const m of e.monsters) tokens.set(m.monsterId, (tokens.get(m.monsterId) ?? 0) + 1);
  const rows = creatures.map((c) => {
    const id = of.monsterOf(c)?.id;
    const have = (id && tokens.get(id)) || 0;
    const there = Math.min(have, c.count);
    if (id) tokens.set(id, have - there);
    return { c, there };
  });
  const missing = rows.flatMap(({ c, there }) => {
    const entry = of.monsterOf(c);
    return entry && there < c.count && !c.where ? [{ entry, count: Math.min(MOST, c.count) - there }] : [];
  });

  const put = async (list: { entry: MonsterEntry; count: number }[]) => {
    setBusy(true);
    try {
      const monsters = await Promise.all(list.map(async (x) => ({ monster: await getMonster(x.entry.id), count: x.count })));
      const found = monsters.flatMap(({ monster, count }) => (monster ? [{ monster, count }] : []));
      if (found.length < list.length) throw new Error("Its stat block couldn't be loaded. Try again.");
      const { undo } = await putCreatures(place.key, found);
      const what = found.map(({ monster, count }) => (count > 1 ? `${count} ${plural(monster.name)}` : monster.name)).join(", ");
      app.showToast(`${what}: on the map beside ${place.label.number}, hidden from players.`, "info", { label: "Undo", run: undo, done: "Off the map again." });
    } catch (err) {
      app.showToast((err as Error)?.message || String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const label = place.text.parts.find((p) => p.kind === "creatures")?.label || "Creatures";
  if (!creatures.length && !rest && !place.encounters.length) return null;
  return (
    <section>
      <h4 className="pl-h fight">
        {label}
        {missing.length > 1 ? (
          <button type="button" className="link-btn small" disabled={busy} onClick={() => void put(missing)}>
            Put all on map
          </button>
        ) : null}
      </h4>
      {rows.length ? (
        <ul className="pl-creatures">
          {rows.map(({ c, there }, i) => (
            <CreatureRow key={`${c.name}:${i}`} c={c} there={there} of={of} onPut={(list) => void put(list)} busy={busy} />
          ))}
        </ul>
      ) : null}
      <Markdown text={rest} />
      {place.encounters.map((s) => (
        <EncounterLine key={s.enc.id} s={s} place={place} />
      ))}
    </section>
  );
}
