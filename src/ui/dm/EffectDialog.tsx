/**
 * Starting an effect in a fight. Pick a spell or feature from the list
 * (Bless, Hold Person, Hex...) and its duration, concentration, conditions
 * and marker fill in; then say who it's from and who it's on.
 */
import { useEffect, useMemo, useState } from "react";
import { DURATIONS, type Combatant, type TurnPoint } from "../../dm/combat";
import type { NewEffect } from "../../dm/fightStore";
import { EffectPreset, findPreset, searchPresets } from "../../dm/effects";
import { BASIC_CONDITIONS, conditionLabel } from "../../dm/conditionNames";
import { Dialog } from "../components";
import { useMarkerConditions } from "./ConditionPicker";

export type { NewEffect };

const POPULAR = ["Bless", "Bane", "Hold Person", "Hex", "Hunter's Mark", "Haste", "Faerie Fire", "Shield of Faith", "Spirit Guardians", "Entangle", "Web", "Dodge"];

export function EffectDialog({
  combatants,
  targets: initialTargets,
  source: initialSource,
  name: initialName,
  selectedTargets,
  onAdd,
  onClose,
}: {
  combatants: Combatant[];
  targets: string[];
  source?: string;
  /** Start from this effect (a spell someone is concentrating on). */
  name?: string;
  /** Combatants whose tokens are selected on the map now. */
  selectedTargets?: string[];
  onAdd: (e: NewEffect) => void | Promise<void>;
  onClose: () => void;
}) {
  const markerNames = useMarkerConditions();
  const [query, setQuery] = useState(initialName ?? "");
  const [name, setName] = useState(initialName ?? "");
  const [chosen, setTargets] = useState<string[]>(initialTargets);
  const [from, setSource] = useState<string>(initialSource ?? "");
  // Someone may leave the turn order while this is open
  const targets = chosen.filter((t) => combatants.some((c) => c.id === t));
  const source = combatants.some((c) => c.id === from) ? from : "";
  const [concentration, setConcentration] = useState(false);
  const [rounds, setRounds] = useState<number | undefined>(10);
  const [roundsText, setRoundsText] = useState("10");
  const [countOn, setCountOn] = useState<"source" | "target">("source");
  const [when, setWhen] = useState<TurnPoint>("start");
  const [conditions, setConditions] = useState<string[]>([]);
  const [markers, setMarkers] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [remind, setRemind] = useState(false);
  const [secret, setSecret] = useState(false);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<string | undefined>(() => findPreset(initialName)?.name);

  const apply = (p: EffectPreset) => {
    setPicked(p.name);
    setName(p.name);
    setQuery(p.name);
    setConcentration(!!p.concentration);
    setRounds(p.rounds);
    setRoundsText(p.rounds === undefined ? "" : String(p.rounds));
    setCountOn(p.countOn ?? "source");
    setWhen(p.when ?? (p.countOn === "target" ? "end" : "start"));
    setConditions(p.conditions ?? []);
    setMarkers(p.markers ?? []);
    setNote(p.note ?? "");
    setRemind(!!p.remind);
    if (p.self && source && !targets.length) setTargets([source]);
  };
  const chooseSource = (id: string) => {
    setSource(id);
    // Shield, Dodge, Rage: on whoever does it
    if (id && !targets.length && findPreset(picked)?.self) setTargets([id]);
  };

  // A spell someone is concentrating on: start from its preset
  useEffect(() => {
    const p = findPreset(initialName);
    if (p) apply(p);
    else if (initialName) setConcentration(true);
    // Only when the dialog opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const results = useMemo(() => {
    const q = query.trim();
    if (!q) return POPULAR.map((n) => findPreset(n)).filter((p): p is EffectPreset => !!p);
    return searchPresets(q).slice(0, 12);
  }, [query]);

  const byId = new Map(combatants.map((c) => [c.id, c]));
  const toggleTarget = (id: string) => setTargets((t) => (t.includes(id) ? t.filter((x) => x !== id) : [...t, id]));
  const toggleCondition = (c: string) => setConditions((list) => (list.includes(c) ? list.filter((x) => x !== c) : [...list, c]));
  const markersShown = markers.filter((m) => !markerNames || markerNames.some((n) => n.toLowerCase() === m.toLowerCase()));

  // An effect on nobody does nothing: it has to be on someone
  const missing = !name.trim() ? "Choose an effect" : !targets.length ? "Choose who it's on" : undefined;
  const valid = !missing;
  const submit = async () => {
    if (!valid || busy) return;
    setBusy(true);
    try {
      const on = countOn === "target" ? targets[0] : source || targets[0];
      await onAdd({
        name: name.trim(),
        note: note.trim() || undefined,
        targets,
        source: source || undefined,
        concentration: concentration && !!source,
        conditions,
        markers: markers.length ? markers : undefined,
        turnsLeft: rounds,
        when,
        on,
        remind,
        secret,
      });
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const sourceRow = source ? byId.get(source) : undefined;
  const targetName = targets[0] ? byId.get(targets[0])?.name : undefined;
  // What the folded options are set to, when it's more than nothing
  const extras = [
    conditions.length ? `gives ${conditions.map((c) => conditionLabel(c)).join(", ")}` : "",
    remind ? "reminds you to roll a save" : "",
    secret ? "only you see it" : "",
  ].filter(Boolean);

  return (
    <Dialog
      title="Add an effect"
      onClose={onClose}
      className="effect-dialog"
      actions={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="primary" disabled={!valid || busy} onClick={() => void submit()}>
            {busy ? "Adding…" : (missing ?? "Add effect")}
          </button>
        </>
      }
    >
      <div className="ed-search">
        <input
          data-autofocus
          value={query}
          placeholder="Search spells and effects: Bless, Hold Person, Hex…"
          onChange={(e) => {
            setQuery(e.target.value);
            setName(e.target.value);
            if (!picked) return;
            // Something else after all: what came with the one picked goes
            setPicked(undefined);
            setConditions([]);
            setMarkers([]);
            setNote("");
            setRemind(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && results[0] && !picked) {
              e.preventDefault();
              apply(results[0]);
            }
          }}
          aria-label="Effect name"
        />
        <div className="ed-results" role="listbox" aria-label="Effects">
          {results.map((p) => (
            <button key={p.name} type="button" role="option" aria-selected={picked === p.name} className={`chip ${picked === p.name ? "on" : ""}`} onClick={() => apply(p)} title={p.note}>
              {p.concentration ? "◎ " : ""}
              {p.name}
            </button>
          ))}
          {query.trim() && !results.length ? <span className="muted small">Not in the list: it'll be added as “{query.trim()}”. Set it up below.</span> : null}
        </div>
        {picked && note ? <p className="ed-note small">{note}</p> : null}
      </div>

      <div className="ed-grid">
        <span className="ed-label">On</span>
        <div className={`ed-targets ${name.trim() && !targets.length ? "wanted" : ""}`} role="group" aria-label="Who it's on">
          {combatants.map((c) => (
            <button key={c.id} type="button" className={`chip ${targets.includes(c.id) ? "on" : ""}`} aria-pressed={targets.includes(c.id)} onClick={() => toggleTarget(c.id)}>
              {c.name}
            </button>
          ))}
          {selectedTargets?.length ? (
            <button type="button" className="link-btn small" onClick={() => setTargets([...new Set([...targets, ...selectedTargets])])}>
              + the selected tokens
            </button>
          ) : null}
          {!targets.length ? <span className="small warn-text">Click everyone it's on.</span> : null}
        </div>

        <label className="ed-label" htmlFor="ed-source">
          From
        </label>
        <div>
          <select id="ed-source" value={source} onChange={(e) => chooseSource(e.target.value)}>
            <option value="">Nobody in particular</option>
            {combatants.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          {sourceRow?.concentration && concentration && sourceRow.concentration !== name.trim() ? (
            <div className="hint small">{sourceRow.name} stops concentrating on {sourceRow.concentration}.</div>
          ) : null}
        </div>

        <span className="ed-label">Lasts</span>
        <div className="ed-durations">
          {DURATIONS.map((d) => (
            <button
              key={d.label}
              type="button"
              className={`chip ${rounds === d.rounds ? "on" : ""}`}
              title={d.label}
              onClick={() => {
                setRounds(d.rounds);
                setRoundsText(d.rounds === undefined ? "" : String(d.rounds));
              }}
            >
              {d.short}
            </button>
          ))}
          <input
            className="ed-rounds"
            inputMode="numeric"
            value={roundsText}
            placeholder="∞"
            aria-label="Rounds"
            onChange={(e) => {
              setRoundsText(e.target.value);
              const n = Math.floor(Number(e.target.value));
              setRounds(e.target.value.trim() === "" ? undefined : Number.isFinite(n) && n > 0 ? n : rounds);
            }}
          />
          <span className="muted small">rounds</span>
        </div>
      </div>

      <div className="ed-checks">
        <label className="check-row" title={source ? undefined : "Choose who it's from first"}>
          <input type="checkbox" checked={concentration && !!source} disabled={!source} onChange={(e) => setConcentration(e.target.checked)} /> Needs concentration{" "}
          <span className="muted small">{sourceRow ? `(ends when ${sourceRow.name} stops concentrating)` : "(choose who it's from, and it ends with their concentration)"}</span>
        </label>
      </div>

      {/* A ready-made effect fills these in; your own needs them more often */}
      <details className="ed-more" open={query.trim() && !results.length ? true : undefined}>
        <summary>
          More options <span className="muted small">{extras.length ? extras.join(" · ") : "conditions, a save to remember, a note, only you see it"}</span>
        </summary>
        <div className="ed-grid">
          <span className="ed-label">Counts</span>
          <div className="ed-count small">
            <span>at the</span>
            <select value={when} onChange={(e) => setWhen(e.target.value as TurnPoint)} aria-label="When in the turn">
              <option value="start">start</option>
              <option value="end">end</option>
            </select>
            <span>of</span>
            {sourceRow ? (
              <select value={countOn} onChange={(e) => setCountOn(e.target.value as "source" | "target")} aria-label="Whose turns count it down">
                <option value="source">{sourceRow.name}'s turns</option>
                <option value="target">{targetName ? `${targetName}'s` : "its target's"} turns</option>
              </select>
            ) : (
              <span>{targetName ? `${targetName}'s` : "its target's"} turns</span>
            )}
          </div>

          <span className="ed-label">Conditions</span>
          <div className="ed-conditions">
            {BASIC_CONDITIONS.map((c) => (
              <button key={c} type="button" className={`chip small ${conditions.includes(c) ? "on condition" : ""}`} aria-pressed={conditions.includes(c)} onClick={() => toggleCondition(c)}>
                {conditionLabel(c)}
              </button>
            ))}
          </div>

          {markersShown.length && !secret ? (
            <>
              <span className="ed-label">Marker</span>
              <div className="small">
                {markersShown.join(", ")} <span className="muted">(Condition Markers shows it on the map while it lasts)</span>
              </div>
            </>
          ) : null}

          <span className="ed-label">Note</span>
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="What it does (optional)" aria-label="Note" />
        </div>
        <div className="ed-checks">
          <label className="check-row">
            <input type="checkbox" checked={remind} onChange={(e) => setRemind(e.target.checked)} /> Remind me each time it counts down <span className="muted small">(a save to roll)</span>
          </label>
          <label className="check-row">
            <input type="checkbox" checked={secret} onChange={(e) => setSecret(e.target.checked)} /> Only I see it{" "}
            <span className="muted small">(nothing shows on the map, and players' sheets don't count it)</span>
          </label>
        </div>
      </details>
    </Dialog>
  );
}
