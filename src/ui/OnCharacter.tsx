/**
 * On the sheet: what the fight has on the character (Haste for 9 more
 * rounds, Poisoned), what each does, and whether it counts for its rolls.
 */
import { createContext, useContext, useState } from "react";
import type { Advantage } from "../engine/rollCard";
import { type Adjusted, type D20Kind, changesNumbers, combineAdvantage, d20Mods, describeMods, failNote, situationKey, situationText } from "../engine/situation";
import { conditionLabel } from "../dm/conditionNames";
import { setTokenCondition } from "../dm/conditions";
import { endEffect } from "../dm/fightStore";
import type { FightEffectChip } from "../dm/combat";
import type { CharacterStore } from "../sheet/store";
import { useApp } from "./context";
import { Dialog } from "./components";
import { Icon } from "./Icon";
import { NOTHING_ON, type OnCharacter, ignoredOn, setIgnored } from "./situation";

/** What's on the sheet's character, worked out once for the whole sheet. */
export const OnCharacterContext = createContext<OnCharacter>(NOTHING_ON);

const rounds = (n: number) => `${n} round${n === 1 ? "" : "s"} left`;

type Shown = { kind: "effect"; effect: FightEffectChip } | { kind: "condition"; condition: string };

/** Chips for what's on the character in the fight. A click says what it does. */
export function OnCharacterChips({ store, on }: { store: CharacterStore; on: OnCharacter }) {
  const [open, setOpen] = useState<Shown>();
  const effects = on.effects.filter((e) => !e.source);
  if (!effects.length && !on.conditions.length) return null;
  const counts = (name: string) => on.counted.some((n) => situationKey(n) === situationKey(name)) && changesNumbers(name);
  // What's open may have ended meanwhile
  const shown =
    open?.kind === "effect"
      ? effects.some((e) => e.id === open.effect.id)
        ? { kind: "effect" as const, effect: effects.find((e) => e.id === open.effect.id)! }
        : undefined
      : open && on.conditions.includes(open.condition)
        ? open
        : undefined;
  return (
    <>
      <div className="chips-row on-character" role="group" aria-label="On you in the fight">
        <Icon name="swords" size={14} />
        {effects.map((e) => (
          <button
            type="button"
            key={e.id}
            className={`chip effect ${counts(e.name) ? "counts" : ""}`}
            title={`${e.name}${e.from ? ` from ${e.from}` : ""}${e.left !== undefined ? `, ${rounds(e.left)}` : ""}. Click to see what it does.`}
            onClick={() => setOpen({ kind: "effect", effect: e })}
          >
            {e.name}
            {e.left !== undefined ? <span className="fr-left"> {e.left}</span> : null}
          </button>
        ))}
        {on.conditions.map((c) => (
          <button
            type="button"
            key={c}
            className={`chip condition on ${counts(c) ? "counts" : ""}`}
            title={`${conditionLabel(c)}. Click to see what it does.`}
            onClick={() => setOpen({ kind: "condition", condition: c })}
          >
            {conditionLabel(c)}
          </button>
        ))}
      </div>
      {shown ? <OnCharacterDialog store={store} on={on} shown={shown} onClose={() => setOpen(undefined)} /> : null}
    </>
  );
}

function OnCharacterDialog({ store, on, shown, onClose }: { store: CharacterStore; on: OnCharacter; shown: Shown; onClose: () => void }) {
  const app = useApp();
  const [, redraw] = useState(0);
  const name = shown.kind === "effect" ? shown.effect.name : conditionLabel(shown.condition);
  const key = situationKey(shown.kind === "effect" ? shown.effect.name : shown.condition);
  const onSheet = on.onSheet.some((n) => situationKey(n) === key);
  const ignored = ignoredOn(store.id).includes(key);
  const text = situationText(name) ?? (shown.kind === "effect" ? shown.effect.note : undefined);
  const isGM = app.player.role === "GM";
  const remove = async () => {
    try {
      if (shown.kind === "effect") await endEffect(shown.effect.id);
      else for (const id of on.tokens) await setTokenCondition(id, shown.condition, false);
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
        isGM || (shown.kind === "condition" && store.editable) ? (
          <button type="button" className="danger" onClick={() => void remove()}>
            {shown.kind === "effect" ? (shown.effect.left === undefined ? "End it" : "End it now") : "Remove it"}
          </button>
        ) : undefined
      }
    >
      {shown.kind === "effect" ? (
        <p className="small muted">
          {shown.effect.from ? `From ${shown.effect.from}` : "From the turn order"}
          {shown.effect.concentration ? " (concentration)" : ""}
          {shown.effect.left !== undefined ? `, ${rounds(shown.effect.left)}` : ", until it's removed"}.{shown.effect.secret ? " Only the GM sees it." : ""}
        </p>
      ) : null}
      {text ? <p>{text}</p> : <p className="muted">No description.</p>}
      {onSheet ? (
        <p className="hint">{store.sheet?.name ?? "The character"} has this in DiceCloud too, so the numbers on the sheet include it already.</p>
      ) : changesNumbers(name) ? (
        app.settings.fightEffects ? (
          <label className="check-row">
            <input
              type="checkbox"
              checked={!ignored}
              onChange={(e) => {
                setIgnored(store.id, key, !e.target.checked);
                redraw((n) => n + 1);
                store.touch();
              }}
            />
            Count it in this sheet's rolls, AC and speed
          </label>
        ) : (
          <p className="hint">Counting the fight's effects in rolls is off in Settings.</p>
        )
      ) : null}
    </Dialog>
  );
}

/** Beside a roll: ADV, DIS, +1d4 or FAIL, for the sheet's own advantage and what the fight adds. */
export function RollHints({ kind, ability, own = 0, fails }: { kind: D20Kind; ability?: string; own?: number; fails?: boolean }) {
  const on = useContext(OnCharacterContext);
  const mods = d20Mods(on.counted, { kind, ability });
  const sheet: Advantage = own > 0 ? 1 : own < 0 ? -1 : 0;
  const advantage = combineAdvantage(sheet, mods);
  const why = describeMods({ ...mods, says: [] }, sheet, advantage);
  const extra = [...mods.dice.map((d) => `${d.sign < 0 ? "−" : "+"}1d${d.size}`), ...mods.bonus.map((b) => `${b.value < 0 ? "−" : "+"}${Math.abs(b.value)}`)].join(" ");
  if (!advantage && !extra && !fails && !mods.fails.length) return null;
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
      {fails || mods.fails.length ? (
        <span className="adv-badge dis" title={failNote(mods, kind) ?? "An effect makes it fail"}>
          FAIL
        </span>
      ) : null}
    </>
  );
}

/** A number on the sheet as the fight has it now: 18, with "16 on the sheet; Haste +2" to hover. */
export function AdjustedStat({ label, base, now }: { label: string; base: number; now: Adjusted }) {
  const changed = now.because.length > 0;
  return (
    <div className={`stat ${changed ? (now.value >= base ? "raised" : "lowered") : ""}`} title={changed ? `${label} ${now.value} now: ${base} on the sheet. ${now.because.join(", ")}` : label}>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{now.value}</span>
    </div>
  );
}
