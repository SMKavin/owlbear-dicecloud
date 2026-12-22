/**
 * On the sheet: everything that's on the character (Haste for 9 more rounds,
 * Poisoned, Mage Armor), what each does and whether it counts, what's due on
 * its turn, and a button to add more.
 */
import { createContext, useContext, useMemo, useState } from "react";
import type { Advantage } from "../engine/rollCard";
import { type Adjusted, type D20Kind, cannot, changesNumbers, combineAdvantage, d20Mods, describeMods, failNote, situationKey, situationLines } from "../engine/situation";
import { conditionLabel } from "../dm/conditionNames";
import { setTokenCondition } from "../dm/conditions";
import type { Ability, AttackKind } from "../rules";
import type { CharacterStore } from "../sheet/store";
import { useApp } from "./context";
import { AddDialog } from "./AddDialog";
import { Dialog } from "./components";
import { useFight } from "./dm/hooks";
import { EffectChip } from "./effects/Chip";
import { sheetCreature, useCreatures } from "./effects/creatures";
import { EffectInfo } from "./effects/EffectInfo";
import { EffectWindow } from "./effects/EffectWindow";
import { Todos } from "./effects/Todos";
import { Icon } from "./Icon";
import { NOTHING_ON, type OnCharacter, ignoredOn, setIgnored } from "./situation";

/** What's on the sheet's character, worked out once for the whole sheet; and its ability scores, for what changes those. */
export const OnCharacterContext = createContext<OnCharacter & { scores?: Partial<Record<Ability, number>> }>(NOTHING_ON);

/** Chips for what's on the character. A click says what it does; "+ Effect" adds one. */
export function OnCharacterChips({ store, on }: { store: CharacterStore; on: OnCharacter }) {
  const app = useApp();
  const { state, view } = useFight();
  const [open, setOpen] = useState<{ effect: string } | { condition: string }>();
  const [adding, setAdding] = useState<"effect" | "dicecloud">();
  const isGM = app.player.role === "GM";
  const canAdd = store.editable || isGM;
  const keys = new Set(on.counted.map(situationKey));
  const cant = cannot(on.counted, "act");
  const names = useMemo(() => new Map(view?.rows.map((r) => [r.id, r.name])), [view]);
  if (!on.effects.length && !on.conditions.length && !canAdd) return null;
  const counts = (x: Parameters<typeof situationKey>[0]) => keys.has(situationKey(x)) && changesNumbers(x);
  // What's open may have ended meanwhile
  const effect = open && "effect" in open ? on.effects.find((e) => e.id === open.effect) : undefined;
  const condition = open && "condition" in open && on.conditions.includes(open.condition) ? open.condition : undefined;
  const holder = { combatant: on.combatant, token: on.tokens[0], character: store.id, name: store.sheet?.name };
  return (
    <>
      <div className="chips-row on-character" role="group" aria-label="On the character now">
        {cant.length ? (
          <span className="chip small cant" title={`${cant.join(", ")}: can't take actions`}>
            Can't act
          </span>
        ) : null}
        {on.effects.map((e) => (
          <EffectChip key={e.id} chip={e} small={false} counts={counts(e.on)} onClick={() => setOpen({ effect: e.id })} />
        ))}
        {on.conditions.map((c) => (
          <button type="button" key={c} className={`chip condition on ${counts(c) ? "counts" : ""}`} title={`${conditionLabel(c)}. Click to see what it does.`} onClick={() => setOpen({ condition: c })}>
            {conditionLabel(c)}
          </button>
        ))}
        {canAdd ? (
          <button type="button" className="chip add-chip" onClick={() => setAdding("effect")} title="Put an effect on: a spell, a condition, a potion, cover…">
            <Icon name="plus" size={12} /> Effect
          </button>
        ) : null}
      </div>
      {state && on.combatant ? <Todos state={state} only={on.combatant} store={store} names={names} /> : null}
      {effect ? (
        <EffectInfo chip={effect} holder={holder} store={store} fight={state} view={view} onClose={() => setOpen(undefined)}>
          <Counting store={store} on={on} what={effect.on} />
        </EffectInfo>
      ) : null}
      {condition ? <ConditionInfo store={store} on={on} condition={condition} onClose={() => setOpen(undefined)} /> : null}
      {adding === "effect" ? <AddEffect store={store} onDiceCloud={store.canWrite ? () => setAdding("dicecloud") : undefined} onClose={() => setAdding(undefined)} /> : null}
      {adding === "dicecloud" ? <AddDialog store={store} kind="buff" onClose={() => setAdding(undefined)} /> : null}
    </>
  );
}

function AddEffect({ store, onDiceCloud, onClose }: { store: CharacterStore; onDiceCloud?: () => void; onClose: () => void }) {
  const creatures = useCreatures(store);
  const mine = sheetCreature(creatures, store.id);
  return <EffectWindow creatures={creatures} targets={mine ? [mine.key] : []} store={store} more={onDiceCloud ? { label: "Look in your DiceCloud libraries instead…", run: onDiceCloud } : undefined} onClose={onClose} />;
}

/** Whether the sheet counts something that's on the character, and the switch for it. */
function Counting({ store, on, what }: { store: CharacterStore; on: OnCharacter; what: Parameters<typeof situationKey>[0] }) {
  const app = useApp();
  const [, redraw] = useState(0);
  const key = situationKey(what);
  if (on.onSheet.includes(key)) return <p className="hint">{store.sheet?.name ?? "The character"} has this in DiceCloud too, so the numbers on the sheet include it already.</p>;
  if (!changesNumbers(what)) return null;
  if (!app.settings.fightEffects) return <p className="hint">Counting effects in rolls is off in Settings.</p>;
  if (!store.editable) return null;
  return (
    <label className="check-row">
      <input
        type="checkbox"
        checked={!ignoredOn(store.id).includes(key)}
        onChange={(e) => {
          setIgnored(store.id, what, !e.target.checked);
          redraw((n) => n + 1);
          store.touch();
        }}
      />
      Count it in this sheet's rolls, AC and speed
    </label>
  );
}

/** A condition on the character's token. */
function ConditionInfo({ store, on, condition, onClose }: { store: CharacterStore; on: OnCharacter; condition: string; onClose: () => void }) {
  const app = useApp();
  const name = conditionLabel(condition);
  const lines = situationLines(condition);
  const remove = async () => {
    try {
      for (const id of on.tokens) await setTokenCondition(id, condition, false);
      onClose();
    } catch (err) {
      app.showToast(`Couldn't remove it: ${(err as Error)?.message || err}`, "error");
    }
  };
  return (
    <Dialog
      title={name}
      onClose={onClose}
      actions={
        app.player.role === "GM" || store.editable ? (
          <button type="button" className="danger" onClick={() => void remove()}>
            Remove it
          </button>
        ) : undefined
      }
    >
      <p className="small muted">On the token.</p>
      {lines.length ? (
        <ul className="ew-lines">
          {lines.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      ) : (
        <p className="muted">Nothing about it in the 2014 rules.</p>
      )}
      <Counting store={store} on={on} what={condition} />
    </Dialog>
  );
}

/** Beside a roll: ADV, DIS, +1d4 or FAIL, for the sheet's own advantage and what's on the character. */
export function RollHints({ kind, ability, skill, attack, own = 0, fails }: { kind: D20Kind; ability?: string; skill?: string; attack?: readonly AttackKind[]; own?: number; fails?: boolean }) {
  const on = useContext(OnCharacterContext);
  const mods = d20Mods(on.counted, { kind, ability, skill, attack, scores: on.scores });
  const sheet: Advantage = own > 0 ? 1 : own < 0 ? -1 : 0;
  const advantage = combineAdvantage(sheet, mods);
  const why = describeMods({ ...mods, says: [] }, sheet, advantage);
  const extra = [...mods.dice.map((d) => `${d.sign < 0 ? "−" : "+"}1d${d.size}`), ...mods.bonus.map((b) => `${b.value < 0 ? "−" : "+"}${Math.abs(b.value)}`)].join(" ");
  // It fails, however it's rolled: nothing else matters then
  if (fails || mods.fails.length) {
    return (
      <span className="adv-badge dis" title={failNote(mods, kind) ?? "An effect makes it fail"}>
        FAIL
      </span>
    );
  }
  if (!advantage && !extra) return null;
  return (
    <>
      {advantage ? (
        <span className={`adv-badge ${advantage < 0 ? "dis" : ""}`} title={why}>
          {advantage > 0 ? "ADV" : "DIS"}
        </span>
      ) : null}
      {extra ? (
        <span className={`adv-badge extra ${extra.startsWith("−") ? "dis" : ""}`} title={why}>
          {extra}
        </span>
      ) : null}
    </>
  );
}

/** A number on the sheet as it is now: 18, with "16 on the sheet; Haste +2" to hover. */
export function AdjustedStat({ label, base, now, also }: { label: string; base: number; now: Adjusted; also?: { text: string; title: string } }) {
  const changed = now.because.length > 0;
  const why = [changed ? `${label} ${now.value} now: ${base} on the sheet. ${now.because.join(", ")}` : label, also?.title].filter(Boolean).join(". ");
  return (
    <div className={`stat ${changed ? (now.value >= base ? "raised" : "lowered") : ""}`} title={why}>
      <span className="stat-label">{label}</span>
      <span className="stat-value">
        {now.value}
        {also ? <span className="stat-also">{also.text}</span> : null}
      </span>
    </div>
  );
}
