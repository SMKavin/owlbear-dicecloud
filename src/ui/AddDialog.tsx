/**
 * Adding things to a character from Owlbear, as DiceCloud's own "+" does:
 * search the libraries the player uses (Tameran's Library of Everything,
 * say) and copy what they pick into the character, or make a simple one
 * here. It all goes straight to DiceCloud, and the sheet shows it as soon as
 * DiceCloud sends the change back.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { CharacterStore } from "../sheet/store";
import type { DCProp } from "../dicecloud/types";
import { propTitle } from "../dicecloud/normalize";
import type { CharacterData } from "../dicecloud/types";
import { type LibraryResult, type LibrarySearch, nodeText, PAGE_SIZE } from "../dicecloud/library";
import { ordinal, tidyNumber } from "../engine/format";
import { SPELL_SCHOOLS } from "../sheet/model";
import { useApp } from "./context";
import { Dialog } from "./components";
import { Markdown } from "./Markdown";

export type AddKind = "item" | "spell" | "feature" | "action" | "buff";

interface KindInfo {
  title: string;
  /** What's searched for, with labels when there's a choice */
  types: { type: string; label: string }[];
  /** A simple one can be made here */
  custom?: "item" | "feature";
  /** "spells", for messages */
  plural: string;
  placeholder: string;
}

const KINDS: Record<AddKind, KindInfo> = {
  item: {
    title: "Add to the inventory",
    types: [
      { type: "item", label: "Items" },
      { type: "container", label: "Containers" },
    ],
    custom: "item",
    plural: "items",
    placeholder: "Search items, e.g. rope",
  },
  spell: { title: "Add a spell", types: [{ type: "spell", label: "Spells" }], plural: "spells", placeholder: "Search spells, e.g. fireball" },
  feature: {
    title: "Add a feature",
    types: [{ type: "feature", label: "Features" }],
    custom: "feature",
    plural: "features",
    placeholder: "Search features, e.g. alert",
  },
  action: { title: "Add an action", types: [{ type: "action", label: "Actions" }], plural: "actions", placeholder: "Search actions" },
  buff: {
    title: "Add an effect or condition",
    types: [{ type: "buff", label: "Effects" }],
    plural: "effects or conditions",
    placeholder: "Search, e.g. poisoned",
  },
};

/** Where an added thing can go: the character itself, or a property such as a spell list. */
interface Place {
  id?: string;
  label: string;
}

function placesFor(store: CharacterStore, kind: AddKind): Place[] {
  const sheet = store.sheet!;
  if (kind === "spell") {
    const lists = sheet.spellGroups.filter((g) => g.list).map((g) => ({ id: g.list!._id, label: propTitle(g.list!) }));
    return lists.length ? lists : [{ label: "The character (no spell list)" }];
  }
  if (kind === "item") {
    return [{ label: "Carried" }, ...sheet.containers.map((c) => ({ id: c.container._id, label: `In ${propTitle(c.container)}` }))];
  }
  return [{ label: "The character" }];
}

/** "Level 3 · Evocation · concentration", "1 lb · 10 gp", or a line of its summary. */
function resultLine(result: LibraryResult): string {
  const n = result.node;
  if (result.type === "spell") {
    const level = Number(n.level) || 0;
    const parts = [level === 0 ? "Cantrip" : `${ordinal(level)} level`];
    if (n.school) parts.push(SPELL_SCHOOLS[n.school] ?? n.school);
    if (n.ritual) parts.push("ritual");
    if (n.concentration) parts.push("concentration");
    return parts.join(" · ");
  }
  if (result.type === "item" || result.type === "container") {
    const parts: string[] = [];
    if (Number(n.weight)) parts.push(`${tidyNumber(Number(n.weight))} lb`);
    if (Number(n.value)) parts.push(`${tidyNumber(Number(n.value))} gp`);
    if (n.requiresAttunement) parts.push("attunement");
    if (parts.length) return parts.join(" · ");
  }
  const { summary, description } = nodeText(n);
  const line = (summary || description).replace(/\s+/g, " ").trim();
  return line.length > 90 ? `${line.slice(0, 87)}…` : line;
}

/** "Added Fireball to Wizard Spells." or "Added Rope." */
function addedMessage(name: string, place?: string, placeLabel?: string): string {
  return `Added ${name}${place && placeLabel ? ` to ${placeLabel.replace(/^In /, "")}` : ""}.`;
}

type AddState = "adding" | "added" | { error: string };

export function AddDialog({
  store,
  kind,
  initialPlace,
  onClose,
  onAdded,
}: {
  store: CharacterStore;
  kind: AddKind;
  /** Spell list, container... to add to, if the button was in one */
  initialPlace?: string;
  onClose: () => void;
  /** Told the new property's id, e.g. to show a spell that isn't prepared yet */
  onAdded?: (id: string) => void;
}) {
  const info = KINDS[kind];
  const places = useMemo(() => placesFor(store, kind), [store, kind]);
  const [place, setPlace] = useState<string | undefined>(
    places.some((p) => p.id === initialPlace) ? initialPlace : places[0]?.id,
  );
  const [mode, setMode] = useState<"library" | "custom">("library");
  const placeLabel = places.find((p) => p.id === place)?.label ?? places[0]?.label;

  return (
    <Dialog title={info.title} onClose={onClose} className="dialog-tall">
      {!store.canWrite ? (
        <p className="hint">{store.writeBlockedReason}</p>
      ) : (
        <div className="add-dialog">
          {info.custom ? (
            <div className="segmented" role="tablist" aria-label="How to add it">
              <button type="button" role="tab" aria-selected={mode === "library"} className={mode === "library" ? "selected" : ""} onClick={() => setMode("library")}>
                From your libraries
              </button>
              <button type="button" role="tab" aria-selected={mode === "custom"} className={mode === "custom" ? "selected" : ""} onClick={() => setMode("custom")}>
                Make your own
              </button>
            </div>
          ) : null}
          {places.length > 1 ? (
            <label className="field add-place">
              <span>Add to</span>
              <select value={place ?? ""} onChange={(e) => setPlace(e.target.value || undefined)}>
                {places.map((p) => (
                  <option key={p.id ?? ""} value={p.id ?? ""}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {mode === "library" ? (
            <LibraryPicker store={store} kind={kind} place={place} placeLabel={placeLabel} onAdded={onAdded} />
          ) : (
            <CustomForm store={store} kind={info.custom!} place={place} placeLabel={placeLabel} onDone={onClose} onAdded={onAdded} />
          )}
        </div>
      )}
    </Dialog>
  );
}

function LibraryPicker({
  store,
  kind,
  place,
  placeLabel,
  onAdded,
}: {
  store: CharacterStore;
  kind: AddKind;
  place?: string;
  placeLabel?: string;
  onAdded?: (id: string) => void;
}) {
  const app = useApp();
  const info = KINDS[kind];
  const [type, setType] = useState(info.types[0].type);
  const [term, setTerm] = useState("");
  const [search, setSearch] = useState<LibrarySearch>();
  const [failed, setFailed] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [, setVersion] = useState(0);
  const [open, setOpen] = useState<string>();
  const [adding, setAdding] = useState<Record<string, AddState>>({});
  const limit = useRef(PAGE_SIZE);

  // One search for as long as the dialog is open
  useEffect(() => {
    let live = true;
    let started: LibrarySearch | undefined;
    setFailed(undefined);
    store
      .searchLibrary()
      .then((s) => {
        if (!live) {
          s.stop();
          return;
        }
        started = s;
        s.onChange(() => setVersion((v) => v + 1));
        setSearch(s);
      })
      .catch((err) => live && setFailed((err as Error)?.message || String(err)));
    return () => {
      live = false;
      started?.stop();
    };
  }, [store, attempt]);

  // Tell DiceCloud what to look for, a moment after typing stops
  useEffect(() => {
    if (!search) return;
    limit.current = PAGE_SIZE;
    const timer = setTimeout(() => void search.set({ type, searchTerm: term.trim(), limit: undefined }), term ? 250 : 0);
    return () => clearTimeout(timer);
  }, [search, type, term]);

  const results = search?.matching(type, term.trim()) ?? [];
  // Typed but not sent yet (it waits for a pause in the typing), or not back from DiceCloud
  const pending = !!search && (search.current.type !== type || (search.current.searchTerm ?? "").trim() !== term.trim());
  const error = failed ?? search?.error;
  const searching = !error && (!search || pending || search.searching);
  const countAll = searching ? undefined : search?.countAll;
  const char = store.char!;
  const onSheet = (r: LibraryResult) =>
    char.props.some((p) => p.type === r.type && (p.name ?? "") === r.name && !p.removed && (r.type !== "buff" || !p.inactive));

  const add = async (r: LibraryResult) => {
    setAdding((a) => ({ ...a, [r._id]: "adding" }));
    try {
      const id = await store.addFromLibrary(r._id, r.name, place);
      setAdding((a) => ({ ...a, [r._id]: "added" }));
      if (typeof id === "string") onAdded?.(id);
      // DiceCloud switches off spells that aren't prepared
      const unprepared = r.type === "spell" && Number(r.node.level) > 0 && !r.node.prepared && !r.node.alwaysPrepared;
      app.showToast(`${addedMessage(r.name, place, placeLabel)}${unprepared ? " Open it in the list to prepare it." : ""}`);
    } catch (err) {
      setAdding((a) => ({ ...a, [r._id]: { error: (err as Error)?.message || String(err) } }));
    }
  };

  return (
    <div className="library-picker">
      {info.types.length > 1 ? (
        <div className="chip-row" role="group" aria-label="What to search">
          {info.types.map((t) => (
            <button key={t.type} type="button" className={`chip toggle ${t.type === type ? "on" : ""}`} aria-pressed={t.type === type} onClick={() => setType(t.type)}>
              {t.label}
            </button>
          ))}
        </div>
      ) : null}
      <input
        type="search"
        className="library-search"
        data-autofocus
        autoFocus
        value={term}
        placeholder={info.placeholder}
        aria-label={info.placeholder}
        onChange={(e) => setTerm(e.target.value)}
      />
      {error ? (
        <div className="error-text small library-status">
          Couldn't search DiceCloud: {error}{" "}
          <button type="button" className="link" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        </div>
      ) : (
        <div className="muted small library-status" aria-live="polite">
          {searching
            ? "Searching your DiceCloud libraries…"
            : results.length
              ? countAll !== undefined && countAll > results.length
                ? `${results.length} of ${countAll}`
                : `${results.length} found`
              : null}
        </div>
      )}
      <ul className="library-results">
        {results.map((r) => {
          const state = adding[r._id];
          const isOpen = open === r._id;
          const { summary, description } = isOpen ? nodeText(r.node) : { summary: "", description: "" };
          const line = resultLine(r);
          return (
            <li key={r._id} className={`library-result ${isOpen ? "open" : ""}`}>
              <div className="library-result-head">
                <button type="button" className="library-result-name" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? undefined : r._id)}>
                  <span className="name">
                    {r.name}
                    {onSheet(r) ? <span className="tag muted">on the sheet</span> : null}
                  </span>
                  {line ? <span className="muted small">{line}</span> : null}
                  <span className="muted small library-name">{r.libraryName}</span>
                </button>
                <button
                  type="button"
                  className={`small ${state === "added" ? "" : "primary"}`}
                  disabled={state === "adding"}
                  onClick={() => void add(r)}
                  title={state === "added" ? "Added. Click to add another" : `Add ${r.name}`}
                >
                  {state === "adding" ? "Adding…" : state === "added" ? "Added ✓" : "Add"}
                </button>
              </div>
              {typeof state === "object" ? <p className="error-text small">{state.error}</p> : null}
              {isOpen ? (
                <div className="library-result-body">
                  {summary ? <Markdown text={summary} /> : null}
                  {description && description !== summary ? <Markdown text={description} className={summary ? "muted-md" : ""} /> : null}
                  {!summary && !description ? <p className="muted small">No description.</p> : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {!error && !searching && !results.length ? (
        <p className="hint">
          {term.trim()
            ? `Nothing called “${term.trim()}” in your libraries.`
            : `None of your DiceCloud libraries has ${info.plural}. Subscribe to one (such as Tameran's Library of Everything) on DiceCloud's Library page, then try again.`}
        </p>
      ) : null}
      {countAll !== undefined && countAll > results.length && results.length ? (
        <button
          type="button"
          className="ghost show-more"
          onClick={() => {
            limit.current += PAGE_SIZE;
            void search?.set({ limit: limit.current });
          }}
        >
          Show more
        </button>
      ) : null}
    </div>
  );
}

function CustomForm({
  store,
  kind,
  place,
  placeLabel,
  onDone,
  onAdded,
}: {
  store: CharacterStore;
  kind: "item" | "feature";
  place?: string;
  placeLabel?: string;
  onDone: () => void;
  onAdded?: (id: string) => void;
}) {
  const app = useApp();
  const [name, setName] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [weight, setWeight] = useState("");
  const [value, setValue] = useState("");
  const [summary, setSummary] = useState("");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  const qty = quantity.trim() === "" ? 1 : Math.floor(Number(quantity));
  const num = (s: string) => (s.trim() === "" ? undefined : Number(s));
  const bad =
    !name.trim() ||
    (kind === "item" && (!Number.isFinite(qty) || qty < 0 || [weight, value].some((s) => s.trim() !== "" && !(Number(s) >= 0))));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (bad || saving) return;
    setSaving(true);
    setError(undefined);
    const property: Record<string, unknown> =
      kind === "item"
        ? {
            type: "item",
            name: name.trim(),
            quantity: qty,
            equipped: false,
            ...(num(weight) !== undefined ? { weight: num(weight) } : {}),
            ...(num(value) !== undefined ? { value: num(value) } : {}),
            ...(description.trim() ? { description: { text: description.trim() } } : {}),
          }
        : {
            type: "feature",
            name: name.trim(),
            ...(summary.trim() ? { summary: { text: summary.trim() } } : {}),
            ...(description.trim() ? { description: { text: description.trim() } } : {}),
          };
    try {
      const id = await store.addProperty(property, place);
      if (typeof id === "string") onAdded?.(id);
      app.showToast(addedMessage(name.trim(), place, placeLabel));
      onDone();
    } catch (err) {
      setError((err as Error)?.message || String(err));
      setSaving(false);
    }
  };

  return (
    <form className="custom-form" onSubmit={submit}>
      <label className="field">
        <span>Name</span>
        <input type="text" value={name} onChange={(e) => setName(e.target.value)} maxLength={128} required autoFocus placeholder={kind === "item" ? "Lucky coin" : "Keen Senses"} />
      </label>
      {kind === "item" ? (
        <div className="field-row">
          <label className="field">
            <span>Quantity</span>
            <input type="number" min={0} step={1} value={quantity} onChange={(e) => setQuantity(e.target.value)} />
          </label>
          <label className="field">
            <span>Weight (lb)</span>
            <input type="number" min={0} step="any" value={weight} onChange={(e) => setWeight(e.target.value)} />
          </label>
          <label className="field">
            <span>Value (gp)</span>
            <input type="number" min={0} step="any" value={value} onChange={(e) => setValue(e.target.value)} />
          </label>
        </div>
      ) : (
        <label className="field">
          <span>Summary</span>
          <textarea rows={2} value={summary} onChange={(e) => setSummary(e.target.value)} maxLength={10000} />
        </label>
      )}
      <label className="field">
        <span>Description</span>
        <textarea rows={4} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={49000} placeholder="Markdown works, as in DiceCloud" />
      </label>
      {error ? <p className="error-text small">{error}</p> : null}
      <div className="form-actions">
        <button type="submit" className="primary" disabled={bad || saving}>
          {saving ? "Adding…" : kind === "item" ? "Add item" : "Add feature"}
        </button>
      </div>
    </form>
  );
}

/** The "+ Add" button that opens the dialog, shown only on a player's own sheet. */
export function AddButton({
  store,
  kind,
  label,
  initialPlace,
  className,
  onAdded,
}: {
  store: CharacterStore;
  kind: AddKind;
  label: string;
  initialPlace?: string;
  className?: string;
  onAdded?: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  if (!store.editable) return null;
  return (
    <>
      <button type="button" className={`ghost small add-btn ${className ?? ""}`} onClick={() => setOpen(true)} title={label}>
        + {label}
      </button>
      {open ? <AddDialog store={store} kind={kind} initialPlace={initialPlace} onClose={() => setOpen(false)} onAdded={onAdded} /> : null}
    </>
  );
}

/**
 * Things that only hold others, so what's in them stands on its own: a
 * folder, a spell list, a container, or a slot it was chosen in (DiceCloud's
 * "pick a spell" or "pick a feat").
 */
const HOLDERS = new Set(["folder", "spellList", "container", "propertySlot", "slotFiller"]);

/**
 * Whether a property can be removed on its own. Items and notes can; others
 * when they sit on the character or in one of the HOLDERS, but not when
 * they're part of something else (a weapon's attack inside its item, a class
 * feature inside its class level), which removing would break.
 */
export function removable(char: CharacterData, prop: DCProp): boolean {
  if (prop.type === "item" || prop.type === "container" || prop.type === "note") return true;
  if (!prop.parentId) return true;
  const parent = char.byId.get(prop.parentId);
  return !!parent && HOLDERS.has(parent.type);
}

/** "Remove" with a confirmation, and Undo on the toast after. */
export function RemoveButton({ store, prop, noun, onRemoved }: { store: CharacterStore; prop: DCProp; noun?: string; onRemoved?: () => void }) {
  const app = useApp();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!store.editable || !store.canWrite || !store.char || !removable(store.char, prop)) return null;
  const title = propTitle(prop);
  const remove = async () => {
    setBusy(true);
    try {
      await store.removeProp(prop);
      onRemoved?.();
      app.showToast(`Removed ${title}.`, "info", {
        label: "Undo",
        run: () =>
          void store
            .restoreProp(prop._id, title)
            .then(() => app.showToast(`${title} is back.`))
            .catch((err) => app.showToast((err as Error)?.message || String(err), "error")),
      });
    } catch (err) {
      app.showToast((err as Error)?.message || String(err), "error");
      setBusy(false);
      setConfirm(false);
    }
  };
  return confirm ? (
    <span className="remove-confirm">
      <span className="small">Remove {title}{noun ? ` (${noun})` : ""} from the character?</span>
      <button type="button" className="small danger" disabled={busy} onClick={() => void remove()}>
        {busy ? "Removing…" : "Remove"}
      </button>
      <button type="button" className="small ghost" disabled={busy} onClick={() => setConfirm(false)}>
        Cancel
      </button>
    </span>
  ) : (
    <button type="button" className="small ghost remove-btn" onClick={() => setConfirm(true)}>
      Remove
    </button>
  );
}
