/**
 * The monster library: search the shipped stat blocks and your own, look at
 * one, put copies on the map, and make, edit, import or export your own.
 */
import { useEffect, useMemo, useState } from "react";
import { useApp } from "../context";
import { Dialog, Empty, Spinner } from "../components";
import { Icon } from "../Icon";
import { MonsterQuery, copyAsCustom, deleteCustom, entryLine, restoreCustom, searchMonsters, CUSTOM_SOURCE } from "../../dm/library";
import { Monster, SIZES, TYPES, crLabel, exportMonsters } from "../../dm/monster";
import { addMonsterTokens, linkToken } from "../../dm/tokens";
import { isMonsterToken } from "../../dm/instances";
import { useDmSettings, useEncounters, useLibrary, useMonster, useSelection } from "./hooks";
import { createEncounter } from "../../dm/encounters";
import { StatBlock } from "./StatBlock";
import { MonsterEditor } from "./MonsterEditor";
import { ImportDialog, ExportDialog } from "./ImportExport";
import { CREDITS } from "../../dm/credits";
import { Markdown } from "../Markdown";
import { inOwlbear } from "../../obr/env";
import { plural } from "../../engine/format";
import OBR from "@owlbear-rodeo/sdk";
import { LINK_KEY } from "../../obr/ids";

const CRS = [0, 0.125, 0.25, 0.5, ...Array.from({ length: 30 }, (_, i) => i + 1)];
const PAGE = 60;

function cap(s: string) {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

export function MonsterSearch({
  onOpen,
  autoFocus,
  initial,
}: {
  onOpen: (id: string) => void;
  autoFocus?: boolean;
  /** What's searched for to begin with. */
  initial?: string;
}) {
  const { index, entries, error, loading, custom } = useLibrary();
  const [query, setQuery] = useState<MonsterQuery>({ sort: "name", text: initial });
  const [showFilters, setShowFilters] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const results = useMemo(() => searchMonsters(entries, query), [entries, query]);
  useEffect(() => setLimit(PAGE), [query]);
  const sources = [...(custom.length ? [CUSTOM_SOURCE] : []), ...(index?.sources ?? [])];
  const sourceName = (id: string) => (id === "custom" ? "Yours" : (index?.sources.find((s) => s.id === id)?.name ?? id));
  const set = (patch: Partial<MonsterQuery>) => setQuery((q) => ({ ...q, ...patch }));
  const filtered = !!(query.crMin !== undefined || query.crMax !== undefined || query.types?.length || query.sizes?.length || query.sources?.length);

  return (
    <div className="monster-search">
      <div className="ms-bar">
        <input
          type="search"
          autoFocus={autoFocus}
          placeholder="Search monsters"
          value={query.text ?? ""}
          onChange={(e) => set({ text: e.target.value })}
          aria-label="Search monsters"
        />
        <button type="button" className={`ghost small ${showFilters || filtered ? "on" : ""}`} onClick={() => setShowFilters((v) => !v)} aria-expanded={showFilters}>
          Filters{filtered ? " •" : ""}
        </button>
      </div>
      {showFilters ? (
        <div className="ms-filters">
          <label>
            CR from
            <select value={query.crMin ?? ""} onChange={(e) => set({ crMin: e.target.value === "" ? undefined : Number(e.target.value) })}>
              <option value="">any</option>
              {CRS.map((c) => (
                <option key={c} value={c}>
                  {crLabel(c)}
                </option>
              ))}
            </select>
          </label>
          <label>
            to
            <select value={query.crMax ?? ""} onChange={(e) => set({ crMax: e.target.value === "" ? undefined : Number(e.target.value) })}>
              <option value="">any</option>
              {CRS.map((c) => (
                <option key={c} value={c}>
                  {crLabel(c)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Type
            <select value={query.types?.[0] ?? ""} onChange={(e) => set({ types: e.target.value ? [e.target.value] : undefined })}>
              <option value="">any</option>
              {TYPES.map((t) => (
                <option key={t} value={t}>
                  {cap(t)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Size
            <select value={query.sizes?.[0] ?? ""} onChange={(e) => set({ sizes: e.target.value ? [e.target.value] : undefined })}>
              <option value="">any</option>
              {SIZES.map((s) => (
                <option key={s} value={s}>
                  {cap(s)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Book
            <select value={query.sources?.[0] ?? ""} onChange={(e) => set({ sources: e.target.value ? [e.target.value] : undefined })}>
              <option value="">all</option>
              {sources.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Sort
            <select value={query.sort ?? "name"} onChange={(e) => set({ sort: e.target.value as "name" | "cr" })}>
              <option value="name">by name</option>
              <option value="cr">by CR</option>
            </select>
          </label>
          {filtered ? (
            <button type="button" className="link-btn" onClick={() => setQuery({ text: query.text, sort: query.sort })}>
              Clear filters
            </button>
          ) : null}
        </div>
      ) : null}
      {error && !index ? <p className="hint error-text">Couldn't load the monster library: {error}</p> : null}
      {loading && !entries.length ? (
        <div className="center-pad">
          <Spinner />
        </div>
      ) : null}
      <div className="muted small ms-count">{results.length === entries.length ? `${entries.length} monsters` : `${results.length} of ${entries.length}`}</div>
      <ul className="ms-results">
        {results.slice(0, limit).map((e) => (
          <li key={e.id}>
            <button type="button" className="ms-result" onClick={() => onOpen(e.id)}>
              <span className="ms-name">{e.name}</span>
              <span className="muted small">
                {entryLine(e)} · {e.hp} HP · AC {e.ac}
              </span>
              <span className={`tag ${e.custom ? "yours" : ""}`}>{sourceName(e.custom ? "custom" : e.source)}</span>
            </button>
          </li>
        ))}
      </ul>
      {!results.length && !loading ? <Empty>No monsters match.</Empty> : null}
      {results.length > limit ? (
        <button type="button" className="ghost show-more" onClick={() => setLimit((l) => l + PAGE)}>
          Show more
        </button>
      ) : null}
    </div>
  );
}

/** A monster's page in the library, with what you can do with it. */
export function MonsterPage({ id, onBack, onEdit }: { id: string; onBack: () => void; onEdit: (m: Monster) => void }) {
  const app = useApp();
  const monster = useMonster(id);
  const { index } = useLibrary();
  const selection = useSelection();
  const [settings, saveSettings] = useDmSettings();
  const { encounters } = useEncounters();
  const [count, setCount] = useState(1);
  const hidden = settings.placeHidden;
  const [encounter, setEncounter] = useState<string>(() => localStorage.getItem("dcs.dm.addTo") ?? "");
  const [busy, setBusy] = useState(false);
  const [selectedToken, setSelectedToken] = useState<{ id: string; name: string } | undefined>();

  // A single selected token that isn't a monster or a character can become this one
  useEffect(() => {
    if (!inOwlbear || selection.length !== 1) {
      setSelectedToken(undefined);
      return;
    }
    let alive = true;
    void OBR.scene.items
      .getItems(selection)
      .then(([item]) => {
        if (!alive) return;
        const ok = item && item.layer === "CHARACTER" && !isMonsterToken(item) && !item.metadata[LINK_KEY];
        setSelectedToken(ok ? { id: item.id, name: item.name } : undefined);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [selection]);

  if (monster === undefined) {
    return (
      <div className="center-pad">
        <Spinner />
      </div>
    );
  }
  if (monster === null) {
    return (
      <div className="dm-page">
        <button type="button" className="link-btn" onClick={onBack}>
          ← Back
        </button>
        <Empty>That monster isn't here any more.</Empty>
      </div>
    );
  }
  const sourceName = monster.source === "custom" ? "Your monster" : index?.sources.find((s) => s.id === monster.source)?.name;
  const pickEncounter = (v: string) => {
    setEncounter(v);
    try {
      localStorage.setItem("dcs.dm.addTo", v);
    } catch {
      /* private mode */
    }
  };
  const add = async () => {
    setBusy(true);
    try {
      let enc = encounters.some((e) => e.enc.id === encounter) ? encounter : undefined;
      const made = await addMonsterTokens(monster, count, { hidden, encounter: enc });
      let into = enc ? encounters.find((e) => e.enc.id === enc)?.enc.name : undefined;
      if (encounter === "new") {
        const e = await createEncounter(made.map((m) => m.id));
        enc = e.id;
        into = e.name;
        pickEncounter(e.id);
      }
      const what = made.length === 1 ? made[0].name : `${made.length} ${plural(monster.name)}`;
      app.showToast(`Added ${what} to the map${hidden ? ", hidden from players" : ""}${into ? `, in ${into}` : ""}.`);
    } catch (err) {
      app.showToast((err as Error)?.message || String(err), "error");
    } finally {
      setBusy(false);
    }
  };
  const makeSelected = async () => {
    if (!selectedToken) return;
    setBusy(true);
    try {
      const inst = await linkToken(selectedToken.id, monster);
      app.showToast(`${selectedToken.name || "The token"} is now ${inst.name}.`);
    } catch (err) {
      app.showToast((err as Error)?.message || String(err), "error");
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    await deleteCustom(monster.id);
    onBack();
    app.showToast(`Deleted ${monster.name}.`, "info", { label: "Undo", run: () => restoreCustom(monster), done: `${monster.name} is back.` });
  };

  return (
    <div className="dm-page">
      <div className="dm-page-head">
        <button type="button" className="link-btn" onClick={onBack}>
          ← Monsters
        </button>
        <span className="row gap">
          {monster.source === "custom" ? (
            <>
              <button type="button" className="ghost small" onClick={() => onEdit(monster)}>
                <Icon name="edit" size={14} /> Edit
              </button>
              <button type="button" className="ghost small danger-text" onClick={() => void remove()}>
                <Icon name="trash" size={14} /> Delete
              </button>
            </>
          ) : (
            <button type="button" className="ghost small" title="Make your own version of it" onClick={() => onEdit(copyAsCustom(monster))}>
              <Icon name="copy" size={14} /> Copy and change
            </button>
          )}
        </span>
      </div>
      {inOwlbear ? (
        <div className="mp-actions">
          <label className="mp-count">
            <input type="number" min={1} max={20} value={count} onChange={(e) => setCount(Math.max(1, Math.min(20, Math.floor(Number(e.target.value) || 1))))} aria-label="How many" />
          </label>
          <button type="button" className="primary" disabled={busy} onClick={() => void add()}>
            Add to map
          </button>
          <label className="check-row" title="Only you see hidden tokens until you reveal them">
            <input type="checkbox" checked={hidden} onChange={(e) => saveSettings({ ...settings, placeHidden: e.target.checked })} /> hidden
          </label>
          <label className="mp-into small">
            in
            <select value={encounters.some((e) => e.enc.id === encounter) || encounter === "new" ? encounter : ""} onChange={(e) => pickEncounter(e.target.value)} aria-label="Put them in an encounter">
              <option value="">no encounter</option>
              {encounters.map((e) => (
                <option key={e.enc.id} value={e.enc.id}>
                  {e.enc.name}
                </option>
              ))}
              <option value="new">a new encounter</option>
            </select>
          </label>
          {selectedToken ? (
            <button type="button" disabled={busy} onClick={() => void makeSelected()} title="Use the token you selected on the map">
              Make “{selectedToken.name || "selected token"}” this
            </button>
          ) : null}
        </div>
      ) : null}
      <StatBlock monster={monster} sourceName={sourceName} />
    </div>
  );
}

export function MonsterLibrary() {
  const app = useApp();
  const { custom } = useLibrary();
  const [open, setOpen] = useState<string>();
  const [editing, setEditing] = useState<Monster>();
  const [dialog, setDialog] = useState<"import" | "export" | "credits" | undefined>();

  if (editing) {
    return (
      <MonsterEditor
        monster={editing}
        onCancel={() => setEditing(undefined)}
        onSaved={(m) => {
          setEditing(undefined);
          setOpen(m.id);
          app.showToast(`Saved ${m.name}.`);
        }}
      />
    );
  }
  return (
    <>
      {open ? (
        <MonsterPage id={open} onBack={() => setOpen(undefined)} onEdit={setEditing} />
      ) : (
        <>
          <div className="dm-toolbar">
            <button type="button" className="ghost small" onClick={() => setEditing({ id: "", source: "custom", name: "", size: "medium", type: "", ac: 12, hp: 10, speed: { walk: 30 }, abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, cr: 0 })}>
              + New monster
            </button>
            <button type="button" className="ghost small" onClick={() => setDialog("import")}>
              <Icon name="upload" size={14} /> Import
            </button>
            <button type="button" className="ghost small" disabled={!custom.length} onClick={() => setDialog("export")} title={custom.length ? "Save your monsters as a JSON file" : "Make or import a monster first"}>
              <Icon name="download" size={14} /> Export
            </button>
          </div>
          <MonsterSearch onOpen={setOpen} autoFocus />
          <p className="muted small credits-line">
            Stat blocks from the SRD and other open-licensed books.{" "}
            <button type="button" className="link-btn" onClick={() => setDialog("credits")}>
              Credits and licences
            </button>
          </p>
        </>
      )}
      {dialog === "import" ? <ImportDialog onClose={() => setDialog(undefined)} /> : null}
      {dialog === "export" ? <ExportDialog title="Export your monsters" json={exportMonsters(custom)} filename="my-monsters.json" onClose={() => setDialog(undefined)} /> : null}
      {dialog === "credits" ? (
        <Dialog title="Credits and licences" onClose={() => setDialog(undefined)}>
          <Markdown text={CREDITS} className="credits" />
        </Dialog>
      ) : null}
    </>
  );
}
