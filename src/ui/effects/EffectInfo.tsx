/**
 * What an effect on somebody does, how long it still lasts, and what can be
 * done about it: the save that ends it, more or fewer rounds, ending it. The
 * same on the sheet, in the turn order and on a monster.
 */
import { type ReactNode, useState } from "react";
import { type FightEffectChip, type FightView, onOfEffect } from "../../dm/combat";
import type { CombatState } from "../../dm/combat";
import { setEffectTargets, tryToEnd } from "../../dm/fightStore";
import { conditionLabel } from "../../dm/conditionNames";
import { situationLines } from "../../engine/situation";
import { type Ability, againFor, condsOf, findDef, hitOf, isInstant, paramsOf, saveOf } from "../../rules";
import { resultOf } from "../../sheet/rollJobs";
import type { CharacterStore } from "../../sheet/store";
import { type ClickKeys, useApp } from "../context";
import { Dialog } from "../components";
import { Icon } from "../Icon";
import { Markdown } from "../Markdown";
import { diceFor } from "./after";
import { casterOfSheet, dcFor } from "./caster";
import { type Holder, changeShown, endShown, savedAgainst } from "./change";
import { creatureOf, useCreatures } from "./creatures";
import { EffectWindow } from "./EffectWindow";
import { leftText, shortLeft, stepOf } from "./words";

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The save or check that ends an effect, from the library. */
export function escapeOf(chip: Pick<FightEffectChip, "on" | "place" | "source">): { kind: "save" | "check"; ability: Ability; at: string } | undefined {
  if (chip.place || chip.source) return undefined;
  const found = findDef(chip.on.name);
  const p = found && paramsOf(found.def, { ...chip.on, pick: chip.on.pick ?? found.pick });
  const again = againFor(chip.on);
  if (again?.save) return { kind: "save", ability: again.save, at: again.at };
  if (again?.check) return { kind: "check", ability: again.check, at: again.at };
  // Someone may be let off with the save that would have kept it off them
  const save = found && saveOf(found.def, p!);
  return save ? { kind: "save", ability: save, at: "" } : undefined;
}

export function EffectInfo({
  chip,
  holder,
  store,
  fight,
  view,
  said,
  children,
  onClose,
}: {
  chip: FightEffectChip;
  holder: Holder;
  /** The sheet it's shown on. */
  store?: CharacterStore;
  /** The fight: who else it's on (the GM can change that). */
  fight?: CombatState;
  view?: FightView;
  /** What DiceCloud says of it, for one that the library here doesn't know. */
  said?: string;
  /** More about it on this page (whether the sheet counts it). */
  children?: ReactNode;
  onClose: () => void;
}) {
  const app = useApp();
  const gm = app.player.role === "GM";
  const from = { role: app.player.role, store };
  /** The player's own character: on its sheet here, or in the turn order. */
  const mine = !!store?.editable || (!!holder.owner && holder.owner === app.player.id);
  const effect = fight?.effects.find((e) => e.id === chip.id);
  const [targets, setTargets] = useState<readonly string[]>(effect?.targets ?? []);
  const [busy, setBusy] = useState(false);
  const name = holder.name ?? "it";
  // (On a place it does nothing to whoever it's kept with, but it says what it does there)
  const what = effect ? onOfEffect(effect) : chip.on;
  const lines = situationLines(chip.place ? { ...what, mine: undefined } : what, chip.dc);
  const found = findDef(chip.on.name);
  const conds = chip.place || chip.source ? [] : (chip.on.conds?.length ? chip.on.conds : (effect?.conditions ?? (found ? condsOf(found.def, paramsOf(found.def, chip.on)) : []))).filter((c) => c !== found?.def.name.toLowerCase());
  const way = escapeOf(chip);
  const others = !!effect && effect.targets.length > 1 && !!holder.combatant && effect.targets.includes(holder.combatant);
  const canEnd = gm || mine;
  /** Whoever cast it ends it for everyone; anyone else only takes it off their own character. */
  const forAll = !others || gm || !!chip.mine;
  const canChange = chip.sheet ? mine || gm : gm;

  const counted = effect && chip.left !== undefined ? view?.rows.find((r) => r.id === (effect.on ?? effect.source ?? effect.targets[0]))?.name : undefined;
  const about = [
    chip.place ? `on a place${chip.onto ? `, with ${chip.onto} in it` : ""}` : chip.source && chip.onto ? `on ${chip.onto}` : "",
    chip.from && !chip.mine ? `from ${chip.from}` : "",
    chip.concentration ? "concentration" : "",
    leftText(chip.left),
    counted ? `counted at the ${effect!.when} of ${counted}'s turns` : "",
  ].filter(Boolean);

  const act = (fn: () => Promise<unknown>, close = true) => {
    setBusy(true);
    void fn()
      .then(() => close && onClose())
      .catch((err) => app.showToast((err as Error)?.message || String(err), "error"))
      .finally(() => setBusy(false));
  };
  const end = (all: boolean) =>
    act(async () => {
      const undo = await endShown(chip, holder, from, all);
      app.showToast(`${chip.name} is over${others && !all ? ` for ${name}` : ""}.`, "info", undo && { label: "Undo", run: async () => void (await undo()), done: `${chip.name} is back.` });
    });
  const less = stepOf((chip.left ?? 1) - 1);
  const more = stepOf(chip.left ?? 1);

  const rollWay = async (e: ClickKeys) => {
    if (!way) return;
    // The sheet's own roll, with its dice and everything on it; the GM's for monsters
    if (store?.editable) {
      const card = await app.roll(store, { kind: "against", ability: way.ability, check: way.kind === "check", dc: chip.dc ?? found?.def.dc, name: chip.name }, e);
      const r = resultOf(card);
      if (!r) return;
      if (r.ok === undefined) return app.showToast(`${r.total}: ask the GM if that's enough, then use the buttons here.`);
      const text = await savedAgainst(chip, holder, from, r.ok);
      app.showToast(text);
      if (r.ok) onClose();
      return;
    }
    if (!holder.combatant) return;
    const r = await tryToEnd(chip.id, holder.combatant, {});
    if (!r?.outcome) return;
    if (r.outcome.ok === undefined) app.showToast(`${r.outcome.name} rolled ${r.outcome.total}. There's no DC: say if that's enough.`);
    else app.showToast(`${r.outcome.name} rolled ${r.outcome.total}${chip.dc !== undefined ? ` against ${chip.dc}` : ""}. ${r.notices.join(" ") || (r.outcome.ok ? "" : `${chip.name} goes on.`)}`);
    if (r.outcome.ok) onClose();
  };

  return (
    <Dialog
      title={chip.name}
      className="effect-info"
      onClose={onClose}
      actions={
        canEnd ? (
          <>
            <button type="button" className="danger" disabled={busy} onClick={() => end(forAll)}>
              {chip.mine && chip.concentration ? "Stop concentrating" : others ? (forAll ? "End it for everyone" : `End it for ${name}`) : "End it"}
            </button>
            {others && forAll ? (
              <button type="button" disabled={busy} onClick={() => end(false)}>
                Only for {name}
              </button>
            ) : null}
            <span className="grow" />
            {canChange && chip.left !== undefined ? (
              <span className="ei-rounds" role="group" aria-label="Time left">
                <button type="button" disabled={busy || chip.left <= 1} aria-label={`One ${less.word} less`} title={`One ${less.word} less`} onClick={() => act(() => changeShown(chip, holder, from, { left: chip.left! - less.n }), false)}>
                  −
                </button>
                <span className="small">{shortLeft(chip.left)}</span>
                <button type="button" disabled={busy} aria-label={`One ${more.word} more`} title={`One ${more.word} more`} onClick={() => act(() => changeShown(chip, holder, from, { left: chip.left! + more.n }), false)}>
                  +
                </button>
              </span>
            ) : null}
            {effect && targets.length && targets.join() !== effect.targets.join() ? (
              <button type="button" className="primary" disabled={busy} onClick={() => act(() => setEffectTargets(effect.id, [...targets]))}>
                Save who it's on
              </button>
            ) : null}
          </>
        ) : undefined
      }
    >
      <p className="small muted ei-about">
        {capital(about.join(", "))}.{chip.secret ? " Only you see it." : ""}
      </p>
      {lines.length ? (
        <ul className="ew-lines">
          {lines.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      ) : chip.note ? null : said ? (
        <Markdown text={said} />
      ) : (
        <p className="muted">Nobody said what it does.</p>
      )}
      {conds.length ? <p className="small">Gives: {conds.map((c) => conditionLabel(c)).join(", ")}.</p> : null}
      {chip.note ? <p>{chip.note}</p> : null}

      {found?.def.picks && canChange && !chip.source ? (
        <label className="ei-pick small">
          {found.def.pickName ?? "Which"}{" "}
          <select value={chip.on.pick ?? ""} disabled={busy} onChange={(e) => act(() => changeShown(chip, holder, from, { pick: e.target.value }), false)}>
            {chip.on.pick ? null : <option value="">?</option>}
            {found.def.picks.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
      ) : null}

      <HitAgain chip={chip} holder={holder} store={store} source={effect?.source} />

      {way && canEnd && holder.name && (store?.editable || holder.combatant) ? (
        <div className="ei-way">
          {store?.editable || gm ? (
            <button type="button" className={way.at ? "primary" : ""} disabled={busy} onClick={(e) => void rollWay(e)} title="Shift: advantage, ctrl: disadvantage">
              <Icon name="d20" size={14} /> {capital(way.ability)} {way.kind}
              {(chip.dc ?? found?.def.dc) !== undefined ? `, DC ${chip.dc ?? found?.def.dc}` : ""}
            </button>
          ) : (
            <span className="small">
              {capital(way.ability)} {way.kind}
              {(chip.dc ?? found?.def.dc) !== undefined ? `, DC ${chip.dc ?? found?.def.dc}` : ""}:
            </span>
          )}
          <span className="muted small">{way.at === "action" ? "takes an action" : way.at ? "ends it" : "if it gets another save"}</span>
          <button type="button" className="link-btn small" disabled={busy} onClick={() => act(async () => app.showToast(await savedAgainst(chip, holder, from, true)))}>
            It worked
          </button>
          {way.at ? (
            <button type="button" className="link-btn small" disabled={busy} onClick={() => act(async () => app.showToast(await savedAgainst(chip, holder, from, false)))}>
              It didn't
            </button>
          ) : null}
        </div>
      ) : null}

      {children}

      {effect && gm && !chip.place ? (
        <>
          <p className="small muted">On:</p>
          <div className="ed-targets" role="group" aria-label="Who it's on">
            {fight!.combatants.map((c) => (
              <button key={c.id} type="button" className={`chip ${targets.includes(c.id) ? "on" : ""}`} aria-pressed={targets.includes(c.id)} onClick={() => setTargets((t) => (t.includes(c.id) ? t.filter((x) => x !== c.id) : [...t, c.id]))}>
                {c.name}
              </button>
            ))}
            {!targets.length ? <span className="small warn-text">Choose who it's on, or end it.</span> : null}
          </div>
        </>
      ) : null}
    </Dialog>
  );
}

/**
 * The damage or healing of an effect that deals it more than once: Spiritual
 * Weapon's next attack, the breath of Dragon's Breath. A player rolls it from
 * their sheet; for the GM it can go on whoever it hits.
 */
function HitAgain({ chip, holder, store, source }: { chip: FightEffectChip; holder: Holder; store?: CharacterStore; source?: string }) {
  const app = useApp();
  const creatures = useCreatures(store);
  const [open, setOpen] = useState(false);
  const def = chip.on.own ? undefined : findDef(chip.on.name)?.def;
  const p = def && paramsOf(def, chip.on);
  const hit = def && p && !isInstant(def, p) ? hitOf(def, p) : undefined;
  const gm = app.player.role === "GM";
  // It's done to them: whoever did it rolls that
  const theirs = !chip.mine && !chip.source && !chip.place && def?.on !== "self" && def?.on !== "ally";
  if (!def || !hit || hit.what || (theirs && !gm)) return null;
  const told = { pick: chip.on.pick, level: chip.on.level };
  if (store?.editable && !theirs) {
    const caster = casterOfSheet(store);
    const dc = chip.dc ?? (chip.from && !chip.mine ? undefined : dcFor(def, caster));
    const dice = diceFor(def, told, caster, dc, { attack: true });
    if (!dice) return null;
    return (
      <div className="ei-way">
        <button type="button" disabled={app.rolling > 0} onClick={(e) => void app.roll(store, { kind: "extra", title: chip.name, parts: dice.parts }, e)}>
          <Icon name="d20" size={14} /> Roll {dice.label}
        </button>
        {hit.save ? (
          <span className="muted small">
            {dc !== undefined ? `DC ${dc} ` : ""}
            {capital(hit.save)} save {hit.half ? "for half" : "for none"}
          </span>
        ) : null}
      </div>
    );
  }
  if (!gm) return null;
  const by = source ? creatures.find((c) => c.whose.combatant === source) : chip.mine || !chip.from ? creatureOf(creatures, holder) : undefined;
  return (
    <div className="ei-way">
      <button type="button" onClick={() => setOpen(true)}>
        <Icon name="d20" size={14} /> {hit.heal ? "Heal with it…" : "Deal its damage…"}
      </button>
      {open ? <EffectWindow creatures={creatures} hitOnly title={chip.name} source={by?.key} targets={theirs ? [creatureOf(creatures, holder)?.key ?? ""] : []} start={{ name: def.name, ...told, dc: chip.dc }} onClose={() => setOpen(false)} /> : null}
    </div>
  );
}
