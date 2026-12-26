/**
 * For the DM, about the whole party at once: ask everyone for a check or a
 * save and see the results together, call a rest, let time pass.
 */
import { type ReactNode, useState } from "react";
import { openCall, rollCall } from "../../dm/callStore";
import { letTimePass } from "../../dm/time";
import type { Advantage } from "../../engine/rollCard";
import { ABILITIES, type Ability } from "../../rules";
import { SKILL_NAMES, abilityOfSkill } from "../../sheet/numbers";
import { Dialog, TokenPicture } from "../components";
import { useApp } from "../context";
import { type Creature, useCreatures } from "../effects/creatures";
import { Icon } from "../Icon";
import { useFight } from "./hooks";

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const SHORT: Record<Ability, string> = { strength: "STR", dexterity: "DEX", constitution: "CON", intelligence: "INT", wisdom: "WIS", charisma: "CHA" };

interface What {
  kind: "check" | "save";
  ability: Ability;
  skill?: string;
}
const same = (a: What | undefined, b: What) => !!a && a.kind === b.kind && a.ability === b.ability && a.skill === b.skill;
const title = (w: What) => (w.skill ? `${cap(w.skill)} check` : `${cap(w.ability)} ${w.kind}`);

/** Chips to choose who it's for: the party, and whoever else is here. */
function Who({ creatures, picked, onPick, monsters }: { creatures: readonly Creature[]; picked: readonly string[]; onPick: (keys: string[]) => void; monsters?: boolean }) {
  const [more, setMore] = useState(false);
  const party = creatures.filter((c) => c.kind === "character");
  const others = creatures.filter((c) => c.kind !== "character" && !!c.token && !c.out);
  const toggle = (k: string) => onPick(picked.includes(k) ? picked.filter((x) => x !== k) : [...picked, k]);
  const chip = (c: Creature) => (
    <button key={c.key} type="button" className={`chip ew-target ${picked.includes(c.key) ? "on" : ""}`} aria-pressed={picked.includes(c.key)} onClick={() => toggle(c.key)}>
      <TokenPicture src={c.image} name={c.name} size={18} />
      {c.name}
    </button>
  );
  return (
    <div className="against-who">
      {party.map(chip)}
      {monsters && others.length ? (
        more ? (
          others.map(chip)
        ) : (
          <button type="button" className="link-btn small" onClick={() => setMore(true)}>
            + monsters
          </button>
        )
      ) : null}
      {!party.length && !others.length ? <span className="small muted">Nobody is here yet: characters show up when their players open DiceCloud Sheets.</span> : null}
    </div>
  );
}

const partyKeys = (creatures: readonly Creature[]) => creatures.filter((c) => c.kind === "character").map((c) => c.key);
/** The party is known a moment after the window opens: everyone's in until the DM chooses. */
function usePicked(creatures: readonly Creature[]) {
  const [chosen, setChosen] = useState<string[]>();
  return [chosen ?? partyKeys(creatures), setChosen] as const;
}

export function AskDialog({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const creatures = useCreatures();
  const [what, setWhat] = useState<What>();
  const [dc, setDc] = useState("");
  const [adv, setAdv] = useState<Advantage>(0);
  const [picked, pick] = usePicked(creatures);
  const [busy, setBusy] = useState(false);
  const who = creatures.filter((c) => picked.includes(c.key));
  const number = dc.trim() === "" ? undefined : Number(dc);
  const bad = number !== undefined && (!Number.isFinite(number) || number < 1);
  const ready = !!what && who.length > 0 && !bad && !busy;

  const ask = async (secret: boolean) => {
    if (!what) return;
    setBusy(true);
    try {
      const call = await openCall({ title: title(what), asked: { ...what, adv: adv || undefined }, dc: number, plain: true, secret: secret || undefined, targets: who.map((c) => c.whose) });
      if (secret) await rollCall(call.id, "all");
      onClose();
    } catch (err) {
      app.showToast((err as Error)?.message || String(err), "error");
      setBusy(false);
    }
  };
  const chip = (w: What, label: string) => (
    <button key={label} type="button" className={`chip ${same(what, w) ? "on" : ""}`} aria-pressed={same(what, w)} onClick={() => setWhat(w)}>
      {label}
    </button>
  );
  const names = who.length === 1 ? who[0].name : `${who.length}`;
  return (
    <Dialog
      title="Ask for a roll"
      className="ask-dialog"
      onClose={onClose}
      actions={
        <>
          <button type="button" disabled={!ready} title="With the bonuses from their sheets. Only you see it, and nobody knows you rolled" onClick={() => void ask(true)}>
            <Icon name="eye-off" size={14} /> Roll in secret for them
          </button>
          <button type="button" className="primary" disabled={!ready} onClick={() => void ask(false)}>
            {!what ? "Choose what they roll" : !who.length ? "Choose who rolls" : `Ask ${names}${who.length === 1 ? "" : " to roll"}`}
          </button>
        </>
      }
    >
      <p className="hint">Each player gets it on their screen with a button to roll, and the results come together at the top of your page.</p>
      <div className="ask-group" role="group" aria-label="A skill check">
        <span className="ask-label">Skill</span>
        <div className="ask-chips">{SKILL_NAMES.map((s) => chip({ kind: "check", ability: abilityOfSkill(s), skill: s }, cap(s)))}</div>
      </div>
      <div className="ask-group" role="group" aria-label="A saving throw">
        <span className="ask-label">Save</span>
        <div className="ask-chips">{ABILITIES.map((a) => chip({ kind: "save", ability: a }, `${SHORT[a]} save`))}</div>
      </div>
      <div className="ask-group" role="group" aria-label="An ability check">
        <span className="ask-label">Ability</span>
        <div className="ask-chips">{ABILITIES.map((a) => chip({ kind: "check", ability: a }, `${SHORT[a]} check`))}</div>
      </div>
      <div className="ask-group">
        <label className="ask-label" htmlFor="ask-dc">
          DC
        </label>
        <div className="ask-line">
          <input id="ask-dc" inputMode="numeric" value={dc} onChange={(e) => setDc(e.target.value)} placeholder="none" aria-invalid={bad} />
          {[10, 12, 15, 18, 20].map((n) => (
            <button key={n} type="button" className={`chip ${number === n ? "on" : ""}`} onClick={() => setDc(number === n ? "" : String(n))}>
              {n}
            </button>
          ))}
          <select value={adv} onChange={(e) => setAdv(Number(e.target.value) as Advantage)} aria-label="Advantage">
            <option value={0}>straight roll</option>
            <option value={1}>with advantage</option>
            <option value={-1}>with disadvantage</option>
          </select>
        </div>
      </div>
      <div className="ask-group" role="group" aria-label="Who rolls">
        <span className="ask-label">Who</span>
        <Who creatures={creatures} picked={picked} onPick={pick} monsters />
      </div>
    </Dialog>
  );
}

export function RestDialog({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const creatures = useCreatures();
  const [picked, pick] = usePicked(creatures);
  const [busy, setBusy] = useState(false);
  const who = creatures.filter((c) => picked.includes(c.key));
  const rest = async (kind: "shortRest" | "longRest") => {
    setBusy(true);
    try {
      await openCall({ title: kind === "longRest" ? "Long rest" : "Short rest", rest: kind, plain: true, targets: who.map((c) => c.whose) });
      app.showToast(`A ${kind === "longRest" ? "long" : "short"} rest: each player takes it with a click on their screen.`);
      onClose();
    } catch (err) {
      app.showToast((err as Error)?.message || String(err), "error");
      setBusy(false);
    }
  };
  return (
    <Dialog
      title="Call a rest"
      onClose={onClose}
      actions={
        <>
          <button type="button" disabled={busy || !who.length} onClick={() => void rest("shortRest")}>
            <Icon name="coffee" size={14} /> Short rest
          </button>
          <button type="button" className="primary" disabled={busy || !who.length} onClick={() => void rest("longRest")}>
            <Icon name="moon" size={14} /> Long rest
          </button>
        </>
      }
    >
      <p className="hint">Each player gets a button that takes the rest on their sheet: hit points, slots, uses, and an hour (or eight) off the effects on them.</p>
      <Who creatures={creatures} picked={picked} onPick={pick} />
    </Dialog>
  );
}

const TIMES: readonly { label: string; rounds: number }[] = [
  { label: "1 minute", rounds: 10 },
  { label: "10 minutes", rounds: 100 },
  { label: "1 hour", rounds: 600 },
  { label: "8 hours", rounds: 4800 },
];

export function TimeDialog({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const { state } = useFight();
  const [busy, setBusy] = useState(false);
  const pass = async (rounds: number, label: string) => {
    setBusy(true);
    try {
      const said = await letTimePass(rounds, label);
      app.showToast(said);
      onClose();
    } catch (err) {
      app.showToast((err as Error)?.message || String(err), "error");
      setBusy(false);
    }
  };
  return (
    <Dialog title="Time passes" onClose={onClose}>
      <p className="hint">Outside a fight nobody counts rounds. This takes the time off every effect on the party and on the map's monsters, and ends what runs out.</p>
      {state?.started ? <p className="small warn-text">There's a fight on this scene: its rounds count the time. End it first.</p> : null}
      <div className="ask-line">
        {TIMES.map((t) => (
          <button key={t.label} type="button" disabled={busy || !!state?.started} onClick={() => void pass(t.rounds, t.label)}>
            {t.label}
          </button>
        ))}
      </div>
    </Dialog>
  );
}

/** The three of them as buttons. `children`: more in the same row. */
export function PartyTools({ children }: { children?: ReactNode }) {
  const [open, setOpen] = useState<"ask" | "rest" | "time">();
  const close = () => setOpen(undefined);
  return (
    <div className="party-tools">
      <button type="button" className="small" onClick={() => setOpen("ask")} title="Ask the players for a check or a save, and see all the results together">
        <Icon name="d20" size={14} /> Ask for a roll
      </button>
      <button type="button" className="small" onClick={() => setOpen("rest")} title="Everyone takes a short or a long rest">
        <Icon name="moon" size={14} /> Rest
      </button>
      <button type="button" className="small" onClick={() => setOpen("time")} title="An hour goes by: it comes off the effects on everybody">
        <Icon name="hourglass" size={14} /> Time passes
      </button>
      {children}
      {open === "ask" ? <AskDialog onClose={close} /> : null}
      {open === "rest" ? <RestDialog onClose={close} /> : null}
      {open === "time" ? <TimeDialog onClose={close} /> : null}
    </div>
  );
}
