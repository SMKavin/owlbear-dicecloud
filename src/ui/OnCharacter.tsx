/**
 * On the sheet: everything that's on the character (Haste for 9 more rounds,
 * Poisoned, Mage Armor), what each does and whether it counts, what's due on
 * its turn, and a button to add more.
 */
import { createContext, useContext, useMemo, useState } from "react";
import { onCharacter } from "../dicecloud/effects";
import { ancestors, propTitle } from "../dicecloud/normalize";
import type { DCProp } from "../dicecloud/types";
import type { Advantage } from "../engine/rollCard";
import { inWords, sentences } from "../engine/format";
import { type Adjusted, type D20Kind, cannot, changesNumbers, combineAdvantage, d20Mods, describeMods, failNote, situationKey, situationLines } from "../engine/situation";
import type { FightEffectChip } from "../dm/combat";
import { conditionLabel } from "../dm/conditionNames";
import { setTokenCondition } from "../dm/conditions";
import { type Ability, type AttackKind, findDef, heldBy, sameEffect } from "../rules";
import { isFor } from "../sheet/copies";
import type { CharacterStore } from "../sheet/store";
import { useApp } from "./context";
import { AddDialog } from "./AddDialog";
import { Dialog } from "./components";
import { useFight } from "./dm/hooks";
import { type Undo, endShown } from "./effects/change";
import { sheetCreature, useCreatures } from "./effects/creatures";
import { EffectInfo } from "./effects/EffectInfo";
import { EffectWindow } from "./effects/EffectWindow";
import { Todos } from "./effects/Todos";
import { leftText } from "./effects/words";
import { Icon } from "./Icon";
import { Cards, Controls, PlacesContext, Switch } from "./Controls";
import { BuffWindow, textOf } from "./DiceCloudBuff";
import { plainText } from "./Markdown";
import { NOTHING_ON, type OnCharacter, ignoredOn, setIgnored } from "./situation";
import "./onCharacter.css";

/** What's on the sheet's character, worked out once for the whole sheet; and its ability scores, for what changes those. */
export const OnCharacterContext = createContext<OnCharacter & { scores?: Partial<Record<Ability, number>> }>(NOTHING_ON);

/** One thing that's on the character: what it is, how long it lasts, what it does, and a button to be rid of it. */
function EffectRow({ name, about, does, tone, concentrating, note, aside, onOpen, end }: { name: string; about?: readonly string[]; does?: string; tone?: "good" | "bad"; concentrating?: boolean; /** Why it doesn't count here. */ note?: string; /** Worth knowing, but nothing's wrong. */ aside?: string; onOpen?: () => void; end?: { label: string; title: string; run: () => Promise<void> } }) {
  const app = useApp();
  const [busy, setBusy] = useState(false);
  const main = (
    <>
        <span className="er-head">
          {concentrating ? (
            <span className="er-conc" title="You're concentrating on it: another spell like it ends it, and so may damage you take">
              <Icon name="focus" size={13} />
            </span>
          ) : null}
          <span className="er-name">{name}</span>
          {about?.length ? <span className="er-about">{about.join(" · ")}</span> : null}
        </span>
        {does ? <span className="er-does">{does}</span> : null}
        {note ? <span className="er-note">{note}</span> : null}
        {aside ? <span className="er-aside">{aside}</span> : null}
    </>
  );
  return (
    <li className={`effect-row ${tone ?? ""}`}>
      {onOpen ? (
        <button type="button" className="er-main" onClick={onOpen} title={`More about ${name}`}>
          {main}
        </button>
      ) : (
        <div className="er-main">{main}</div>
      )}
      {end ? (
        <button
          type="button"
          className="small er-end"
          disabled={busy}
          title={end.title}
          aria-label={`${end.label} ${name}`}
          onClick={() => {
            setBusy(true);
            end
              .run()
              .catch((err) => app.showToast((err as Error)?.message || String(err), "error"))
              .finally(() => setBusy(false));
          }}
        >
          {end.label}
        </button>
      ) : null}
    </li>
  );
}

const timesOver = (group: readonly DCProp[]) => `It's on ${group.length} times in DiceCloud, so it counts ${group.length} times.`;

/** Good for whoever has it, or bad: by who the library says it's for. */
function toneOf(on: Parameters<typeof situationKey>[0]): "good" | "bad" | undefined {
  const def = findDef(typeof on === "string" ? on : on.name)?.def;
  if (!def || def.on === "none" || (typeof on !== "string" && on.own)) return undefined;
  if (def.on === "self" || def.on === "ally") return "good";
  return def.on === "foe" || def.kind === "condition" ? "bad" : undefined;
}

/**
 * What's on the character, each with what it does in words and a button to
 * take it off, and one to add more. Somebody who sees a sheet for the first
 * time should know what this is without clicking anything.
 */
export function EffectsBox({ store, on }: { store: CharacterStore; on: OnCharacter }) {
  const app = useApp();
  const places = useContext(PlacesContext);
  const { state, view } = useFight();
  const [open, setOpen] = useState<{ effect: string } | { condition: string } | { buff: string }>();
  const [adding, setAdding] = useState<"effect" | "dicecloud">();
  const isGM = app.player.role === "GM";
  const canAdd = store.editable || isGM;
  const keys = new Set(on.counted.map(situationKey));
  const cant = cannot(on.counted, "act");
  const names = useMemo(() => new Map(view?.rows.map((r) => [r.id, r.name])), [view]);
  const concentration = store.state.concentration;
  // Its effect is listed with what it does: no need to say it twice
  const listed = !!concentration && on.effects.some((e) => e.mine && e.concentration && sameEffect(heldBy(e.on.name), concentration.name));
  /** What DiceCloud has on the character for something that's in the list already. */
  const buffFor = (e: FightEffectChip) =>
    places.buffs.find((group) => group.some((b) => store.copies.some((c) => c.id === b._id && isFor(c, e.on))) || (!e.source && !e.place && isFor({ name: propTitle(group[0]) }, e.on)));
  const held = !listed && concentration ? places.buffs.find(([b]) => isFor({ name: propTitle(b) }, concentration)) : undefined;
  const shown = new Set<readonly DCProp[] | undefined>([...on.effects.map(buffFor), held]);
  const buffs = places.buffs.filter((group) => !shown.has(group));
  const none = !on.effects.length && !on.conditions.length && !(concentration && !listed) && !buffs.length && !places.switches.length;
  if (none && !canAdd) return null;
  const who = store.sheet?.name ?? "the character";
  // What's open may have ended meanwhile
  const effect = open && "effect" in open ? on.effects.find((e) => e.id === open.effect) : undefined;
  const condition = open && "condition" in open && on.conditions.includes(open.condition) ? open.condition : undefined;
  const buff = open && "buff" in open ? places.buffs.flat().find((b) => b._id === open.buff) : undefined;
  const holder = { combatant: on.combatant, token: on.tokens[0], character: store.id, name: store.sheet?.name };
  const from = { role: app.player.role, store };
  const canEnd = store.editable || isGM;
  /** Why something isn't in the numbers here, if it could be. */
  const notCounted = (x: Parameters<typeof situationKey>[0]) => {
    if (keys.has(situationKey(x)) || !changesNumbers(x) || on.onSheet.includes(situationKey(x))) return undefined;
    return app.settings.fightEffects ? "Not counted here: you switched that off." : "Not counted: that's off in Settings.";
  };
  const inTheNumbers = (x: Parameters<typeof situationKey>[0]) => (on.onSheet.includes(situationKey(x)) && !keys.has(situationKey(x)) && changesNumbers(x) ? "DiceCloud has it too: the sheet's numbers include it." : undefined);
  const gone = (text: string, undo: Undo | undefined, back: string) => app.showToast(text, "info", undo && { label: "Undo", run: async () => void (await undo()), done: back });
  return (
    <section className="effects-box on-character" aria-label={`Effects on ${who}`}>
      <div className="effects-head">
        <h2>
          Effects <span className="effects-on">on {who}</span>
        </h2>
        {cant.length ? (
          <span className="tag cant" title={`${cant.join(", ")}: can't take actions`}>
            Can't act
          </span>
        ) : null}
        {canAdd ? (
          <button type="button" className="small add-effect" onClick={() => setAdding("effect")} title="A spell, a condition, a potion, cover…">
            <Icon name="plus" size={13} /> Add effect
          </button>
        ) : null}
      </div>
      {none ? (
        <p className="hint effects-none">None right now. Spells, conditions and potions show up here with what they do, and your rolls count them.</p>
      ) : (
        <ul className="effects-list">
          {concentration && !listed ? (
            <EffectRow
              name={concentration.name}
              about={["concentrating"]}
              concentrating
              does="Ends if you cast another spell that needs concentration, are knocked out, or fail a Constitution save after taking damage."
              onOpen={held && (() => setOpen({ buff: held[0]._id }))}
              end={
                store.editable
                  ? {
                      label: "Stop",
                      title: `Stop concentrating on ${concentration.name}`,
                      run: async () => {
                        const undo = store.stopConcentrating();
                        gone(`No longer concentrating on ${concentration.name}.`, undo && (async () => undo()), `Concentrating on ${concentration.name} again.`);
                      },
                    }
                  : undefined
              }
            />
          ) : null}
          {on.effects.map((e) => {
            const elsewhere = !!e.source || !!e.place;
            const about = [elsewhere && e.onto ? `on ${e.onto}` : "", e.from && !e.source && !e.mine ? `from ${e.from}` : "", e.left === undefined ? "" : leftText(e.left)].filter(Boolean);
            // (On a place it does nothing to whoever it's kept with, but it says what it does there)
            const lines = situationLines(e.place ? { ...e.on, mine: undefined } : e.on, e.dc);
            const stop = !!e.mine && e.concentration;
            const there = elsewhere ? undefined : buffFor(e);
            return (
              <EffectRow
                key={e.id}
                name={e.name}
                about={about}
                concentrating={stop}
                tone={elsewhere ? undefined : toneOf(e.on)}
                does={sentences(lines) || e.note || plainText(textOf(buffFor(e)?.[0]))}
                note={there && there.length > 1 ? timesOver(there) : elsewhere ? undefined : notCounted(e.on)}
                aside={elsewhere || (there && there.length > 1) ? undefined : inTheNumbers(e.on)}
                onOpen={() => setOpen({ effect: e.id })}
                end={
                  canEnd
                    ? {
                        label: stop ? "Stop" : elsewhere ? "End" : "Remove",
                        title: stop ? `Stop concentrating on ${e.name}` : elsewhere ? `End ${e.name}` : `Take ${e.name} off ${who}`,
                        run: async () => {
                          // Its own spell ends for everyone it's on; somebody else's only for this one
                          const undo = await endShown(e, holder, from, !!e.mine || !!e.source);
                          gone(stop ? `No longer concentrating on ${e.name}.` : `${e.name} is off.`, undo, `${e.name} is back.`);
                        },
                      }
                    : undefined
                }
              />
            );
          })}
          {buffs.map((group) => {
            const [b] = group;
            const name = propTitle(b);
            const tone = toneOf({ name });
            const from = onCharacter(store.char!, b) ? undefined : ancestors(store.char!, b).find((a) => a.type === "feature" || a.type === "item");
            return (
              <EffectRow
                key={b._id}
                name={name}
                about={[from ? `from ${propTitle(from)}` : "from DiceCloud"]}
                // (A spell on an enemy is with its caster there, as a reminder: that's nothing bad)
                tone={tone === "bad" && findDef(name)?.def.kind !== "condition" ? undefined : tone}
                does={plainText(textOf(b)) || sentences(situationLines({ name }))}
                note={group.length > 1 ? timesOver(group) : undefined}
                onOpen={() => setOpen({ buff: b._id })}
                end={
                  store.canWrite && onCharacter(store.char!, b)
                    ? {
                        label: "Remove",
                        title: `Take ${name} off ${who}, in DiceCloud too`,
                        run: async () => {
                          const undo = store.endEffect(group);
                          gone(`${name} is off.`, undo && (async () => undo()), `${name} is back.`);
                        },
                      }
                    : undefined
                }
              />
            );
          })}
          {places.switches.map((t) => (
            <li key={t._id} className="effect-row">
              <Switch store={store} toggle={t} />
            </li>
          ))}
          {on.conditions.map((c) => (
            <EffectRow
              key={c}
              name={conditionLabel(c)}
              tone="bad"
              does={sentences(situationLines(c))}
              note={notCounted(c)}
              aside={inTheNumbers(c)}
              onOpen={() => setOpen({ condition: c })}
              end={
                canEnd
                  ? {
                      label: "Remove",
                      title: `Take ${conditionLabel(c)} off ${who}`,
                      run: async () => {
                        for (const id of on.tokens) await setTokenCondition(id, c, false);
                        gone(
                          `${conditionLabel(c)} is off.`,
                          async () => {
                            for (const id of on.tokens) await setTokenCondition(id, c, true);
                          },
                          `${conditionLabel(c)} is back.`,
                        );
                      },
                    }
                  : undefined
              }
            />
          ))}
        </ul>
      )}
      <Leftovers store={store} on={on} said={gone} />
      {state && on.combatant ? <Todos state={state} only={on.combatant} store={store} names={names} /> : null}
      {effect ? (
        <EffectInfo chip={effect} holder={holder} store={store} fight={state} view={view} said={textOf(buffFor(effect)?.[0])} onClose={() => setOpen(undefined)}>
          <InDiceCloud store={store} group={buffFor(effect)} />
          <Counting store={store} on={on} what={effect.on} />
        </EffectInfo>
      ) : null}
      {buff ? <BuffWindow store={store} on={on} buff={buff} onClose={() => setOpen(undefined)} /> : null}
      {condition ? <ConditionInfo store={store} on={on} condition={condition} onClose={() => setOpen(undefined)} /> : null}
      {adding === "effect" ? <AddEffect store={store} onDiceCloud={store.canWrite ? () => setAdding("dicecloud") : undefined} onClose={() => setAdding(undefined)} /> : null}
      {adding === "dicecloud" ? <AddDialog store={store} kind="buff" onClose={() => setAdding(undefined)} /> : null}
    </section>
  );
}

function AddEffect({ store, onDiceCloud, onClose }: { store: CharacterStore; onDiceCloud?: () => void; onClose: () => void }) {
  const creatures = useCreatures(store);
  const mine = sheetCreature(creatures, store.id);
  return <EffectWindow creatures={creatures} targets={mine ? [mine.key] : []} store={store} more={onDiceCloud ? { label: "Look in your DiceCloud libraries instead…", run: onDiceCloud } : undefined} onClose={onClose} />;
}

/**
 * What's on the character in DiceCloud since before this extension ended it
 * there too: whether it's over, only the player knows.
 */
function Leftovers({ store, on, said }: { store: CharacterStore; on: OnCharacter; said: (text: string, undo: Undo | undefined, back: string) => void }) {
  const left = store.leftovers().filter((b) => !on.effects.some((e) => isFor({ name: propTitle(b) }, e.on)));
  if (!left.length) return null;
  const names = [...new Set(left.map((b) => propTitle(b)))];
  const [it, is] = names.length > 1 ? ["them", "Are these over?"] : ["it", "Is this over?"];
  return (
    <div className="leftovers">
      <p>
        {is} <b>{inWords(names)}</b> {names.length > 1 ? "are" : "is"} still on in DiceCloud, from before.
      </p>
      <span className="row gap-s">
        <button
          type="button"
          className="small"
          onClick={() => {
            const undo = store.endEffect(left);
            said(`${inWords(names)} ${names.length > 1 ? "are" : "is"} off.`, undo && (async () => undo()), `${names.length > 1 ? "They're" : "It's"} back.`);
          }}
        >
          Clear {it}
        </button>
        <button type="button" className="ghost small" onClick={() => store.keepLeftovers()}>
          Keep {it}
        </button>
      </span>
    </div>
  );
}

/** What DiceCloud has of an effect besides its numbers: the switches and buttons in its buff, and copies too many. */
function InDiceCloud({ store, group }: { store: CharacterStore; group: readonly DCProp[] | undefined }) {
  if (!group) return null;
  const extra = store.canWrite ? store.extraCopies(group[0]) : [];
  return (
    <>
      {group.length > 1 ? (
        <p className="blocked-reason">
          {timesOver(group)}{" "}
          {extra.length ? (
            <button type="button" className="link-btn" onClick={() => store.endEffect(extra)}>
              Remove extra copies
            </button>
          ) : null}
        </p>
      ) : null}
      <Cards of={group[0]} />
      <Controls store={store} of={group[0]} />
    </>
  );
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
