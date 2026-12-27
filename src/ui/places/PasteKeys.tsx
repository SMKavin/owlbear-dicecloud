/**
 * All the places of a scene at once: the DM pastes their text, sees what
 * will come in and what's wrong with it, and then clicks each new number to
 * where it goes. Those that are on the map already get their new text by
 * their number; nothing on the map is deleted or moved. Every scene has a 1,
 * a 2 and a 3: if they're called something else here, the DM is asked first.
 */
import { type DragEvent, useEffect, useMemo, useRef, useState } from "react";
import { findCreatures, nameIndex, pickKey } from "../../dm/creatures";
import { EXAMPLE, type KeyImport, type Planned, type Problem, merged, planImport, readKeys } from "../../dm/keyImport";
import { placeLabel, readKeyText } from "../../dm/keyText";
import { PASTED } from "../../dm/placesKept";
import { dmDel, dmGet, dmSet } from "../../dm/store";
import { tellBackground } from "../../obr/frames";
import { type KeyContent, addKeys, changeKeys } from "../../obr/placeItems";
import { Spinner, useCardSpace } from "../components";
import { useApp } from "../context";
import { useLibrary } from "../dm/hooks";
import { usePlacing } from "./PlacingBar";
import { type Places, usePicks } from "./usePlaces";
import { Safe } from "./Safe";

const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** "1 is The Yard, 2 is The Loft and 3 is The Cellar" */
function called(list: Planned[]): string {
  const said = list.slice(0, 4).map((p) => `${placeLabel(p.key).number} is ${p.instead}`);
  if (list.length > 4) said.push(`${list.length - 4} more have another name`);
  return said.length > 1 ? `${said.slice(0, -1).join(", ")} and ${said[said.length - 1]}` : said[0];
}
const SAID: Record<Planned["state"], string> = { new: "new", changed: "new text", same: "same as now" };

function Problems({ list, onLine, bad }: { list: Problem[]; onLine: (line: number) => void; bad?: boolean }) {
  if (!list.length) return null;
  return (
    <ul className={`pl-problems ${bad ? "bad" : ""}`}>
      {list.slice(0, 8).map((p, i) => (
        <li key={i}>
          {p.line ? (
            <button type="button" className="link-btn" title="Show this line" onClick={() => onLine(p.line!)}>
              Line {p.line}
            </button>
          ) : null}{" "}
          {p.excerpt ? <code>{p.excerpt}</code> : null} {p.text}
        </li>
      ))}
      {list.length > 8 ? <li>And {list.length - 8} more like these.</li> : null}
    </ul>
  );
}

export function PasteKeys({ of, onBack, onDone }: { of: Places; onBack: () => void; onDone: () => void }) {
  const app = useApp();
  const placing = usePlacing();
  const { entries } = useLibrary();
  const picks = usePicks();
  const area = useRef<HTMLTextAreaElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  const [text, setText] = useState<string>();
  const [read, setRead] = useState<KeyImport & { of: string }>();
  const [hide, setHide] = useState(true);
  const [ownPlaces, setOwnPlaces] = useState(true);
  /** Write over places that are called something else on this map: the DM's own answer. */
  const [over, setOver] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [help, setHelp] = useState(false);

  // The text stays here until all of it is on the map, also when the window is closed in between
  useEffect(() => {
    void dmGet<string>(PASTED).then((t) => setText((now) => now ?? t ?? ""));
  }, []);
  useEffect(() => {
    if (text === undefined) return;
    let alive = true;
    const timer = setTimeout(() => {
      void (text.trim() ? dmSet(PASTED, text) : dmDel(PASTED)).catch(() => undefined);
      void readKeys(text)
        .then((r) => alive && setRead({ ...r, of: text }))
        .catch(() => alive && setRead({ of: text, keys: [], errors: [{ text: "The part that reads such a text couldn't be loaded. Are you online? Reload Owlbear and try again." }], warnings: [] }));
    }, 200);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [text]);

  const there = useMemo(() => of.places.map((p) => p.key), [of.places]);
  const plan = useMemo(() => planImport(read?.keys ?? [], there), [read, there]);
  const names = useMemo(() => nameIndex(entries), [entries]);
  const unknown = useMemo(() => {
    if (!entries.length) return [];
    const list = (read?.keys ?? []).flatMap((k) => findCreatures(readKeyText(k.description), names).creatures.filter((c) => !c.found.length && !picks[pickKey(c.name)]).map((c) => c.name));
    return [...new Set(list)];
  }, [read, names, entries, picks]);

  const fresh = plan.filter((p) => p.state === "new");
  // Places with these numbers that are called something else here. Most of them: it's the text of another scene
  const others = plan.filter((p) => p.instead);
  const wrongScene = others.length * 2 > plan.length - fresh.length;
  const writeOver = over ?? !wrongScene;
  const changed = plan.filter((p) => p.state === "changed" && (writeOver || !p.instead));
  const placed = ownPlaces ? fresh.filter((p) => p.key.position) : [];
  const toClick = fresh.filter((p) => !placed.includes(p));
  const waiting = text !== undefined && text.trim() !== "" && read?.of !== text;

  const toLine = (line: number) => {
    const el = area.current;
    if (!el) return;
    const lines = el.value.split("\n");
    const from = lines.slice(0, line - 1).join("\n").length + (line > 1 ? 1 : 0);
    el.focus();
    el.setSelectionRange(from, from + (lines[line - 1]?.length ?? 0));
    // The box shows about eight lines: the wanted one in the middle
    el.scrollTop = (el.scrollHeight / Math.max(1, lines.length)) * Math.max(0, line - 4);
    el.scrollIntoView({ block: "nearest" });
  };
  const fromFile = (file: File | undefined) => {
    if (file) void file.text().then(setText, () => app.showToast("That file can't be read.", "error"));
  };

  const go = async () => {
    setBusy(true);
    try {
      const content = (p: Planned): KeyContent => ({ name: p.key.name, description: p.key.description, playerInfo: p.key.playerInfo, shared: p.key.shared === true });
      if (changed.length) await changeKeys(new Map(changed.map((p) => [p.on!.id, merged(p.key, p.on!)])));
      if (placed.length) await addKeys(placed.map((p) => ({ key: content(p), position: p.key.position!, hidden: hide || p.key.visible === false })));
      const said = [changed.length ? `${many(changed.length, "place has its", "places have their")} new text.` : "", placed.length ? `${many(placed.length, "place is", "places are")} on the map.` : ""].filter(Boolean).join(" ");
      const before = new Map(changed.map((p) => [p.on!.id, { description: p.on!.description, playerInfo: p.on!.playerInfo, shared: p.on!.playerVisible }]));
      const undo = changed.length ? { label: "Undo", run: () => changeKeys(before), done: before.size === 1 ? "It has its old text again." : "They have their old texts again." } : undefined;
      if (said) app.showToast(said, "info", undo);
      if (toClick.length) {
        tellBackground({ type: "place-keys", keys: toClick.map(content), hidden: hide });
        // Until it says so itself: a second press now would be a second start
        await pause(700);
        return;
      }
      if (changed.length + placed.length < plan.filter((p) => p.state !== "same").length) return;
      await dmDel(PASTED);
      onDone();
    } catch (err) {
      app.showToast(`It stopped halfway: ${(err as Error)?.message || err}. What's here as “new” isn't on the map yet.`, "error");
    } finally {
      setBusy(false);
    }
  };

  // The last one was clicked into place: nothing of the text is left
  const all = !!read?.keys.length && !waiting && plan.every((p) => p.state === "same");
  const was = useRef(placing);
  useEffect(() => {
    if (was.current && !placing && all) onDone();
    was.current = placing;
  }, [placing, all, onDone]);

  useCardSpace(foot, plan.length > 0 || !!placing);

  return (
    <div className="places pl-paste">
      <button type="button" className="link-btn" onClick={onBack}>
        ← Places
      </button>
      <h2>Paste all places of a scene</h2>
      <p className="muted small">
        As one text, in the format that Map Location Keys imports too. Or{" "}
        <label className="link-btn pl-file">
          choose a file
          <input type="file" accept=".yaml,.yml,.txt,.json,text/*" onChange={(e) => fromFile(e.target.files?.[0])} aria-label="Choose a file with places" />
        </label>
        .{" "}
        <button type="button" className="link-btn" aria-expanded={help} onClick={() => setHelp((v) => !v)}>
          What does it look like?
        </button>
      </p>
      {help ? (
        <div className="pl-help">
          <pre>{EXAMPLE}</pre>
          <p className="small muted">
            Every place begins with a dash and its number. The text below it stands further in. Only the number is needed; what the players may read is <code>playerInfo</code>.
          </p>
          <button
            type="button"
            className="small"
            onClick={() => {
              setText(EXAMPLE);
              setHelp(false);
            }}
          >
            Try this one
          </button>
        </div>
      ) : null}
      {text === undefined ? (
        <Spinner />
      ) : (
        <textarea
          ref={area}
          className="pl-yaml"
          rows={read?.keys.length ? 6 : 12}
          value={text}
          wrap="off"
          spellCheck={false}
          placeholder="Paste the text here"
          aria-label="The text of the places"
          data-autofocus
          onChange={(e) => setText(e.target.value)}
          onDragOver={(e: DragEvent) => e.preventDefault()}
          onDrop={(e: DragEvent) => {
            if (!e.dataTransfer.files.length) return;
            e.preventDefault();
            fromFile(e.dataTransfer.files[0]);
          }}
        />
      )}
      {text?.trim() && !placing ? (
        <button type="button" className="link-btn small" onClick={() => setText("")}>
          Empty the box
        </button>
      ) : null}
      {read ? <Problems list={read.errors} onLine={toLine} bad /> : null}
      {read ? <Problems list={read.warnings} onLine={toLine} /> : null}
      {plan.length ? (
        <>
          <h4 className="pl-h">What comes in: {many(plan.length, "place")}</h4>
          <ul className="pl-coming">
            {plan.map((p, i) => {
              const label = placeLabel(p.key);
              return (
                <li key={i}>
                  <span className="pl-n s">{label.number}</span>
                  <span className="pl-ct">
                    {label.title}
                    {p.instead ? <span className="muted small"> instead of {p.instead}</span> : null}
                  </span>
                  <span className={`small pl-is-${p.instead && !writeOver ? "same" : p.state}`}>
                    {p.instead && !writeOver ? "left out" : SAID[p.state]}
                    {placed.includes(p) ? ", where the text says" : ""}
                  </span>
                </li>
              );
            })}
          </ul>
          {unknown.length ? <p className="small muted">Not in your monster library: {unknown.join(", ")}. You can choose a monster for {unknown.length === 1 ? "it" : "them"} later.</p> : null}
          {others.length ? (
            <div className="pl-over">
              <p className="small">
                {wrongScene ? <b>Is this the right scene? </b> : null}
                On this map, {called(others)}.
              </p>
              <label className="check-row small">
                <input type="checkbox" checked={writeOver} onChange={(e) => setOver(e.target.checked)} /> Write over {others.length === 1 ? "it" : "them"}
              </label>
            </div>
          ) : null}
          <p className="small muted">What's on the map stays there: no place is deleted or moved.</p>
          {fresh.length ? (
            <label className="check-row small">
              <input type="checkbox" checked={hide} onChange={(e) => setHide(e.target.checked)} /> Players don't see the numbers on the map
            </label>
          ) : null}
          {fresh.some((p) => p.key.position) ? (
            <label className="check-row small">
              <input type="checkbox" checked={ownPlaces} onChange={(e) => setOwnPlaces(e.target.checked)} /> Put {many(fresh.filter((p) => p.key.position).length, "place")} where the text says
            </label>
          ) : null}
        </>
      ) : null}
      {there.length || plan.length || placing ? null : <Safe />}
      {plan.length || placing ? (
        <div className="pl-foot" ref={foot}>
          {placing ? (
            <p className="small">
              <b>You're putting them on the map now:</b> {placing.placed} of {placing.total}. Click where {placing.number} goes.
            </p>
          ) : all ? (
            <>
              <button type="button" className="primary" onClick={() => void dmDel(PASTED).then(onDone)}>
                Done
              </button>
              <span className="muted small">All of it is on the map already.</span>
            </>
          ) : (
            <>
              <button type="button" className="primary" disabled={busy || waiting || !(changed.length + fresh.length)} onClick={() => void go()}>
                {[changed.length ? `Change ${many(changed.length, "text")}` : "", fresh.length ? `put ${many(fresh.length, "new place")} on the map` : ""].filter(Boolean).join(", ").replace(/^p/, "P") || "Nothing to change"}
              </button>
              <span className="muted small">{toClick.length > 1 ? "You click where each number goes, one after the other." : toClick.length ? "You click where its number goes." : ""}</span>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
