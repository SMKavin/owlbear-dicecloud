import { useEffect, useState } from "react";
import type { CharacterStore } from "../../sheet/store";
import type { DCProp } from "../../dicecloud/types";
import { propTitle } from "../../dicecloud/normalize";
import { SPELL_SCHOOLS, isPrepared, spellComponents, spellSlotLevel } from "../../sheet/model";
import { ordinal, signed } from "../../engine/format";
import type { SpellCastOptions } from "../../engine/executor";
import { useApp } from "../context";
import { Collapsible, Dialog, Empty, Pips, Section } from "../components";
import { Markdown } from "../Markdown";
import { actionPreview, resourceInfo, UsesPips } from "./ActionsTab";
import { ShareButton } from "../ShareButton";
import { AddButton, RemoveButton } from "../AddDialog";
import { activeEffectsOf } from "../../engine/effects";

function levelLabel(level: number) {
  return level === 0 ? "Cantrips" : `${ordinal(level)} level`;
}

export function SpellsTab({ store }: { store: CharacterStore }) {
  const app = useApp();
  const sheet = store.sheet!;
  const [casting, setCasting] = useState<{ spell: DCProp; event: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; altKey: boolean } }>();
  const preparedOnly = app.settings.preparedOnly;
  // Spells added here show even while "Prepared spells only" is on, until they're prepared
  const [justAdded, setJustAdded] = useState<ReadonlySet<string>>(new Set());
  const onAdded = (id: string) => setJustAdded((s) => new Set(s).add(id));

  const cast = (spell: DCProp, options: SpellCastOptions, e?: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }) => {
    const level = spell.level ?? 0;
    let subtitle = level === 0 ? "Cantrip" : `${ordinal(level)}-level spell`;
    if (options.slotId) {
      const slot = store.prop(options.slotId);
      const slotLevel = slot ? spellSlotLevel(slot) : level;
      if (slotLevel > level) subtitle = `Cast at ${ordinal(slotLevel)} level`;
    } else if (options.ritual) subtitle = "Ritual";
    void app.roll(store, { title: propTitle(spell), subtitle, run: async (exec) => exec.castSpell(spell, options) }, e);
  };

  const onCast = (spell: DCProp, e: React.MouseEvent) => {
    const level = spell.level ?? 0;
    if (level === 0 || spell.castWithoutSpellSlots) {
      cast(spell, { withoutSlot: true }, e);
      return;
    }
    setCasting({ spell, event: { shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey } });
  };

  return (
    <div className="spells-tab">
      {sheet.spellSlots.length ? (
        <Section title="Spell slots">
          <div className="slot-grid">
            {sheet.spellSlots.map((slot) => {
              const value = Number(slot.value) || 0;
              const total = Number(slot.total) || 0;
              return (
                <div className="slot" key={slot._id} title={propTitle(slot)}>
                  <span className="slot-level">{slot.variableName === "pactSlot" ? `Pact ${spellSlotLevel(slot)}` : ordinal(spellSlotLevel(slot))}</span>
                  {total <= 8 ? (
                    <Pips
                      value={value}
                      total={total}
                      label={propTitle(slot)}
                      onChange={store.editable ? (v) => store.changeAttribute(slot._id, "increment", value - v, propTitle(slot)) : undefined}
                    />
                  ) : (
                    <span>
                      {value}/{total}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </Section>
      ) : null}

      <div className="row spells-toolbar">
        <label className="check-row">
          <input
            type="checkbox"
            checked={preparedOnly}
            onChange={(e) => app.setSettings({ ...app.settings, preparedOnly: e.target.checked })}
          />
          Prepared spells only
        </label>
        <AddButton store={store} kind="spell" label="Add spell" onAdded={onAdded} />
      </div>

      {sheet.spellGroups.map((group, gi) => {
        const spells = group.spells.filter((s) => !preparedOnly || isPrepared(s) || justAdded.has(s._id));
        const byLevel = new Map<number, DCProp[]>();
        for (const s of spells) {
          const l = s.level ?? 0;
          byLevel.set(l, [...(byLevel.get(l) ?? []), s]);
        }
        const list = group.list;
        const prepared = group.spells.filter((s) => (s.level ?? 0) > 0 && (s.prepared || s.alwaysPrepared)).length;
        const maxPrepared = list?.maxPrepared?.value;
        return (
          <Section
            key={list?._id ?? `loose-${gi}`}
            title={list ? propTitle(list) : "Spells"}
            right={
              list ? (
                <span className="spell-list-stats">
                  {list.dc?.value !== undefined ? <span className="dc-chip">DC {list.dc.value}</span> : null}
                  {list.attackRollBonus?.value !== undefined ? <span className="dmg-chip">{signed(Number(list.attackRollBonus.value) || 0)} to hit</span> : null}
                  {maxPrepared !== undefined && maxPrepared !== "" ? (
                    <span className="muted small">
                      {prepared}/{String(maxPrepared)} prepared
                    </span>
                  ) : null}
                  <AddButton store={store} kind="spell" label="Add" initialPlace={list._id} onAdded={onAdded} />
                </span>
              ) : null
            }
          >
            {[...byLevel.keys()].sort((a, b) => a - b).map((level) => (
              <div key={level} className="spell-level">
                <h4>{levelLabel(level)}</h4>
                {byLevel.get(level)!.map((spell) => (
                  <SpellRow key={spell._id} store={store} spell={spell} onCast={(e) => onCast(spell, e)} />
                ))}
              </div>
            ))}
            {!spells.length ? <Empty>{preparedOnly ? "No prepared spells here." : "No spells."}</Empty> : null}
          </Section>
        );
      })}

      {casting ? (
        <CastDialog
          store={store}
          spell={casting.spell}
          onClose={() => setCasting(undefined)}
          onCast={(opts) => {
            const { spell, event } = casting;
            setCasting(undefined);
            cast(spell, opts, event);
          }}
        />
      ) : null}
    </div>
  );
}

function SpellRow({ store, spell, onCast }: { store: CharacterStore; spell: DCProp; onCast: (e: React.MouseEvent) => void }) {
  const char = store.char!;
  const { damages, saves } = actionPreview(char, spell, store.view);
  const { costs, missing, missingDetail } = resourceInfo(store, spell);
  const prepared = isPrepared(spell);
  // Its effect on you is on now: casting again won't add a second copy
  const active = activeEffectsOf(char, store.view, spell, store.isApplying);
  const attack = spell.attackRoll?.calculation || spell.attackRoll?.parseNode ? Number(spell.attackRoll?.value) : undefined;
  const description = spell.description?.value || spell.description?.text;
  const summary = spell.summary?.value || spell.summary?.text;
  const details = [
    spell.castingTime,
    spell.range,
    spell.duration,
    spellComponents(spell),
  ].filter(Boolean);

  return (
    <Collapsible
      className={`action-row spell-row ${prepared ? "" : "unprepared"}`}
      header={
        <div className="action-head" style={spell.color ? { borderLeftColor: spell.color } : undefined}>
          <div className="action-text">
            <span className="action-name">
              {propTitle(spell)}
              {spell.concentration ? <span className="tag" title="Concentration">C</span> : null}
              {spell.ritual ? <span className="tag" title="Ritual">R</span> : null}
              {!prepared ? <span className="tag muted" title="Not prepared">unprepared</span> : null}
              {active.length ? (
                <span className="active-chip" title={`${active.map((e) => propTitle(e)).join(", ")} is on you now. Casting again won't add it twice.`}>
                  Active
                </span>
              ) : null}
            </span>
            <span className="action-meta">
              {damages.map((d, i) => (
                <span key={i} className={`dmg-chip ${d.type === "healing" ? "heal" : ""}`}>
                  {d.formula} {d.type}
                </span>
              ))}
              {saves.map((s, i) => (
                <span key={`s${i}`} className="dc-chip">
                  DC {s.dc} {s.stat}
                </span>
              ))}
              {costs.length ? <span className="muted small">{costs.join(", ")}</span> : null}
              {missing ? (
                <span className="missing-items small" title={missingDetail}>
                  {missing}: it can still be cast
                </span>
              ) : null}
            </span>
          </div>
          <div className="action-controls">
            <UsesPips store={store} prop={spell} />
            <button type="button" className={`use-btn ${attack !== undefined && Number.isFinite(attack) ? "attack" : ""}`} onClick={onCast} title="Cast (shift: advantage, ctrl: disadvantage)">
              {attack !== undefined && Number.isFinite(attack) ? signed(attack) : "Cast"}
            </button>
          </div>
        </div>
      }
    >
      <p className="spell-details">
        <span>{SPELL_SCHOOLS[spell.school] ?? spell.school}</span>
        {details.map((d, i) => (
          <span key={i}>{d}</span>
        ))}
      </p>
      {summary ? <Markdown text={summary} /> : null}
      {description && description !== summary ? <Markdown text={description} className="muted-md" /> : null}
      <div className="row-tools">
        <span className="row gap">
          <ShareButton store={store} prop={spell} />
          <PreparedToggle store={store} spell={spell} />
        </span>
        <RemoveButton store={store} prop={spell} />
      </div>
    </Collapsible>
  );
}

function CastDialog({
  store,
  spell,
  onClose,
  onCast,
}: {
  store: CharacterStore;
  spell: DCProp;
  onClose: () => void;
  onCast: (opts: SpellCastOptions) => void;
}) {
  const sheet = store.sheet!;
  const level = spell.level ?? 0;
  const slots = sheet.spellSlots.filter((s) => spellSlotLevel(s) >= level);
  const firstAvailable = slots.find((s) => (Number(s.value) || 0) > 0);
  return (
    <Dialog title={`Cast ${propTitle(spell)}`} onClose={onClose}>
      <p className="muted small">{ordinal(level)}-level spell. Pick a spell slot:</p>
      <div className="cast-options">
        {slots.map((slot) => {
          const left = Number(slot.value) || 0;
          return (
            <button
              type="button"
              key={slot._id}
              className={`cast-option ${slot === firstAvailable ? "primary" : ""}`}
              disabled={left <= 0}
              onClick={() => onCast({ slotId: slot._id })}
            >
              <span>{slot.variableName === "pactSlot" ? `Pact slot (level ${spellSlotLevel(slot)})` : `${ordinal(spellSlotLevel(slot))}-level slot`}</span>
              <span className="muted small">{left} left</span>
            </button>
          );
        })}
        {!slots.length ? <p className="muted small">No spell slots of this level or higher.</p> : null}
        {spell.ritual ? (
          <button type="button" className="cast-option" onClick={() => onCast({ ritual: true })}>
            <span>As a ritual</span>
            <span className="muted small">no slot, takes 10 minutes longer</span>
          </button>
        ) : null}
        <button type="button" className="cast-option" onClick={() => onCast({ withoutSlot: true })}>
          <span>Without a spell slot</span>
          <span className="muted small">e.g. from an item or feature</span>
        </button>
      </div>
    </Dialog>
  );
}

/**
 * DiceCloud's "prepared" checkbox: a spell that isn't prepared (or always
 * prepared) is switched off there, so one added from a library needs it.
 */
function PreparedToggle({ store, spell }: { store: CharacterStore; spell: DCProp }) {
  const app = useApp();
  // What was clicked, until DiceCloud sends it back
  const [pending, setPending] = useState<boolean>();
  const on = !!spell.prepared || !!spell.alwaysPrepared;
  useEffect(() => {
    if (pending === undefined) return;
    if (pending === on) {
      setPending(undefined);
      return;
    }
    const timer = setTimeout(() => setPending(undefined), 5000);
    return () => clearTimeout(timer);
  }, [pending, on]);
  if (!store.editable || !store.canWrite || (spell.level ?? 0) === 0) return null;
  const set = async (value: boolean) => {
    setPending(value);
    try {
      await store.updateFields(spell, { prepared: value });
    } catch (err) {
      setPending(undefined);
      app.showToast((err as Error)?.message || String(err), "error");
    }
  };
  return (
    <label className="check-row prepared-toggle" title={spell.alwaysPrepared ? "Always prepared" : undefined}>
      <input type="checkbox" checked={pending ?? on} disabled={!!spell.alwaysPrepared || pending !== undefined} onChange={(e) => void set(e.target.checked)} />
      Prepared
    </label>
  );
}
