/** Starting an effect in a fight: who it's on, who it's from, how long it lasts. */
import { useState } from "react";
import { DURATIONS, type Combatant, type Effect, type TurnPoint } from "../../dm/combat";
import { CONDITIONS } from "../../dm/monster";
import { Dialog } from "../components";

const COMMON = [
  "Bane",
  "Bless",
  "Blur",
  "Concentration",
  "Dodge",
  "Entangle",
  "Faerie Fire",
  "Haste",
  "Hex",
  "Hold Monster",
  "Hold Person",
  "Hunter's Mark",
  "Invisibility",
  "Mage Armor",
  "Mirror Image",
  "Protection from Evil and Good",
  "Shield",
  "Shield of Faith",
  "Slow",
  "Spirit Guardians",
  "Web",
];

function cap(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export type NewEffect = Omit<Effect, "id" | "round">;

export function EffectDialog({
  combatants,
  targets: initialTargets,
  source: initialSource,
  onAdd,
  onClose,
}: {
  combatants: Combatant[];
  targets: string[];
  source?: string;
  onAdd: (e: NewEffect) => void | Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [targets, setTargets] = useState<string[]>(initialTargets);
  const [source, setSource] = useState<string>(initialSource ?? "");
  const [concentration, setConcentration] = useState(false);
  const [duration, setDuration] = useState(4); // 1 minute
  const [when, setWhen] = useState<TurnPoint>("start");
  const [on, setOn] = useState<string>("");
  const [conditions, setConditions] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [remind, setRemind] = useState(false);
  const [secret, setSecret] = useState(false);
  const [busy, setBusy] = useState(false);

  const counted = on || source || targets[0] || "";
  const toggle = (list: string[], set: (v: string[]) => void, v: string) => set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const valid = name.trim() && targets.length > 0;
  const nameOf = (id: string) => combatants.find((c) => c.id === id)?.name ?? "";

  const submit = async () => {
    if (!valid) return;
    setBusy(true);
    try {
      await onAdd({
        name: name.trim(),
        note: note.trim() || undefined,
        targets,
        source: source || undefined,
        concentration: concentration && !!source,
        conditions,
        turnsLeft: DURATIONS[duration].rounds,
        when,
        on: counted || undefined,
        remind: remind || undefined,
        secret: secret || undefined,
      });
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="New effect"
      onClose={onClose}
      className="effect-dialog"
      actions={
        <button type="button" className="primary" disabled={!valid || busy} onClick={() => void submit()}>
          Start it
        </button>
      }
    >
      <label className="field">
        Name
        <input
          data-autofocus
          list="effect-names"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void submit()}
          placeholder="Bless, Hold Person, Web…"
          aria-label="Effect name"
        />
        <datalist id="effect-names">
          {COMMON.map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>
      </label>
      <div className="field">
        On
        <div className="chip-pick" role="group" aria-label="Targets">
          {combatants.map((c) => (
            <button key={c.id} type="button" className={`chip ${targets.includes(c.id) ? "on" : ""}`} aria-pressed={targets.includes(c.id)} onClick={() => toggle(targets, setTargets, c.id)}>
              {c.name}
            </button>
          ))}
        </div>
      </div>
      <div className="me-row">
        <label className="me-grow">
          From
          <select value={source} onChange={(e) => setSource(e.target.value)} aria-label="Source">
            <option value="">nobody in particular</option>
            {combatants.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="check-row" title={source ? "It ends when they stop concentrating" : "Choose who it's from first"}>
          <input type="checkbox" checked={concentration && !!source} disabled={!source} onChange={(e) => setConcentration(e.target.checked)} /> Concentration
        </label>
      </div>
      <div className="me-row">
        <label className="me-grow">
          Lasts
          <select value={duration} onChange={(e) => setDuration(Number(e.target.value))} aria-label="Duration">
            {DURATIONS.map((d, i) => (
              <option key={d.label} value={i}>
                {d.label}
              </option>
            ))}
          </select>
        </label>
        {DURATIONS[duration].rounds ? (
          <label className="me-grow">
            Counted at the
            <span className="row gap">
              <select value={when} onChange={(e) => setWhen(e.target.value as TurnPoint)} aria-label="Counted at">
                <option value="start">start</option>
                <option value="end">end</option>
              </select>
              <span>of</span>
              <select value={counted} onChange={(e) => setOn(e.target.value)} aria-label="Whose turn">
                {combatants.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}'s turn
                  </option>
                ))}
              </select>
            </span>
          </label>
        ) : null}
      </div>
      <div className="field">
        Conditions while it lasts
        <div className="chip-pick" role="group" aria-label="Conditions">
          {CONDITIONS.filter((c) => c !== "exhaustion").map((c) => (
            <button key={c} type="button" className={`chip small ${conditions.includes(c) ? "on" : ""}`} aria-pressed={conditions.includes(c)} onClick={() => toggle(conditions, setConditions, c)}>
              {cap(c)}
            </button>
          ))}
        </div>
      </div>
      <label className="field">
        Note
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Wisdom save at the end of each turn" aria-label="Note" />
      </label>
      <label className="check-row">
        <input type="checkbox" checked={remind} onChange={(e) => setRemind(e.target.checked)} /> Remind me at the {when} of {nameOf(counted) || "its"}'s turns
      </label>
      <label className="check-row">
        <input type="checkbox" checked={secret} onChange={(e) => setSecret(e.target.checked)} /> Only I see it (players don't)
      </label>
    </Dialog>
  );
}
