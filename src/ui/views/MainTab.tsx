import { useState } from "react";
import type { CharacterStore } from "../../sheet/store";
import type { DCProp } from "../../dicecloud/types";
import { propTitle } from "../../dicecloud/normalize";
import { CORE_ABILITIES, passiveScore, propFromVariable } from "../../sheet/model";
import { rollAbilityCheck, rollHitDie, rollSkill } from "../../engine/checks";
import { signed } from "../../engine/format";
import { useApp } from "../context";
import { Counter, Dialog, Empty, Pips, ProficiencyDot, RollChip, Section } from "../components";
import { Icon } from "../Icon";

const ABBR: Record<string, string> = {
  strength: "STR",
  dexterity: "DEX",
  constitution: "CON",
  intelligence: "INT",
  wisdom: "WIS",
  charisma: "CHA",
};

function abbr(prop: DCProp) {
  return ABBR[prop.variableName ?? ""] ?? (prop.name ?? "").slice(0, 3).toUpperCase();
}

/** Resource style row: pips for small pools, a counter for big ones. */
export function AttributeTracker({ store, prop, label }: { store: CharacterStore; prop: DCProp; label?: string }) {
  const value = Number(prop.value) || 0;
  const total = Number(prop.total) || 0;
  const editable = store.editable;
  const set = (v: number) => {
    const delta = value - v;
    if (delta !== 0) store.changeAttribute(prop._id, "increment", delta, propTitle(prop));
  };
  return (
    <div className="tracker-row">
      <span className="tracker-name">{label ?? propTitle(prop)}</span>
      {total > 0 && total <= 12 && !prop.ignoreUpperLimit ? (
        <span className="row gap-s">
          <Pips value={value} total={total} onChange={editable ? set : undefined} label={propTitle(prop)} />
          <span className="muted small">
            {value}/{total}
          </span>
        </span>
      ) : (
        <Counter value={value} total={total || undefined} onChange={editable ? set : undefined} label={propTitle(prop)} />
      )}
    </div>
  );
}

export function MainTab({ store }: { store: CharacterStore }) {
  const app = useApp();
  const sheet = store.sheet!;
  const [rest, setRest] = useState<"shortRest" | "longRest">();
  const swap = !!store.char?.creature.settings?.swapStatAndModifier;

  const saveFor = (ability: DCProp) => sheet.saves.find((s) => s.ability === ability.variableName);
  const shownStats = new Set(["armor", "speed", "proficiencyBonus", "initiative"]);
  const otherStats = [...sheet.stats, ...sheet.modifiers].filter((p) => !shownStats.has(p.variableName ?? ""));
  const otherBars = sheet.healthBars.filter((b) => b !== sheet.hp && b !== sheet.tempHp);
  const passives = sheet.skills.filter((s) => ["perception", "investigation", "insight"].includes(s.variableName ?? ""));
  const unmatchedSaves = sheet.saves.filter((s) => !sheet.abilities.some((a) => a.variableName === s.ability));
  const conMod = Number(propFromVariable(store.char!, store.view, "constitution")?.modifier) || 0;

  const dcAdvantage = (p: DCProp) => {
    const a = Number(p.advantage) || 0;
    return (a > 0 ? 1 : a < 0 ? -1 : 0) as -1 | 0 | 1;
  };

  const rollCheck = (ability: DCProp, e: React.MouseEvent) =>
    void app.roll(
      store,
      {
        title: `${propTitle(ability)} check`,
        blind: { kind: "check", bonus: Number(ability.modifier) || 0, advantage: dcAdvantage(ability), autoFail: Number(ability.fail) > 0 },
        run: async (exec) => {
          const fromClick = e.shiftKey ? 1 : e.ctrlKey || e.metaKey || e.altKey ? -1 : 0;
          const adv = fromClick || app.nextAdvantage || Number(ability.advantage) || 0;
          await rollAbilityCheck(exec, ability, adv > 0 ? 1 : adv < 0 ? -1 : 0);
        },
      },
      e,
    );

  const rollSkillProp = (skill: DCProp, e: React.MouseEvent) =>
    void app.roll(
      store,
      {
        title: skill.skillType === "save" ? propTitle(skill) : `${propTitle(skill)} check`,
        blind: { kind: skill.skillType === "save" ? "save" : "check", bonus: Number(skill.value) || 0, advantage: dcAdvantage(skill), autoFail: Number(skill.fail) > 0 },
        run: async (exec) => {
          const fromClick = e.shiftKey ? 1 : e.ctrlKey || e.metaKey || e.altKey ? -1 : 0;
          const adv = fromClick || app.nextAdvantage || Number(skill.advantage) || 0;
          await rollSkill(exec, skill, adv > 0 ? 1 : adv < 0 ? -1 : 0);
        },
      },
      e,
    );

  return (
    <div className="main-tab">
      <div className="ability-grid">
        {sheet.abilities
          .filter((a) => CORE_ABILITIES.includes(a.variableName ?? "") || sheet.abilities.length <= 8)
          .map((a) => {
            const save = saveFor(a);
            const mod = Number(a.modifier) || 0;
            return (
              <div className="ability" key={a._id}>
                <button type="button" className="ability-main" onClick={(e) => rollCheck(a, e)} title={`${propTitle(a)} check`}>
                  <span className="ability-abbr">{abbr(a)}</span>
                  <span className="ability-big">{swap ? a.value : signed(mod)}</span>
                  <span className="ability-small">{swap ? signed(mod) : a.value}</span>
                </button>
                {save ? (
                  <button type="button" className="ability-save" onClick={(e) => rollSkillProp(save, e)} title={propTitle(save)}>
                    <ProficiencyDot value={save.proficiency} />
                    <span>Save {signed(Number(save.value) || 0)}</span>
                  </button>
                ) : null}
              </div>
            );
          })}
      </div>

      {unmatchedSaves.length ? (
        <Section title="Saving throws">
          <div className="skill-list">
            {unmatchedSaves.map((s) => (
              <SkillRow key={s._id} skill={s} onRoll={(e) => rollSkillProp(s, e)} />
            ))}
          </div>
        </Section>
      ) : null}

      <Section title="Skills" right={passives.length ? <span className="muted small">{passives.map((p) => `${propTitle(p)} ${passiveScore(p)}`).join(" · ")}</span> : null}>
        {sheet.skills.length ? (
          <div className="skill-list">
            {sheet.skills.map((s) => (
              <SkillRow key={s._id} skill={s} onRoll={(e) => rollSkillProp(s, e)} />
            ))}
          </div>
        ) : (
          <Empty>No skills on this sheet.</Empty>
        )}
      </Section>

      {sheet.checks.length ? (
        <Section title="Checks">
          <div className="skill-list">
            {sheet.checks.map((s) => (
              <SkillRow key={s._id} skill={s} onRoll={(e) => rollSkillProp(s, e)} />
            ))}
          </div>
        </Section>
      ) : null}

      {sheet.resources.length || sheet.hitDice.length || otherBars.length ? (
        <Section title="Resources">
          {otherBars.map((b) => (
            <AttributeTracker key={b._id} store={store} prop={b} />
          ))}
          {sheet.resources.map((r) => (
            <AttributeTracker key={r._id} store={store} prop={r} />
          ))}
          {sheet.hitDice.map((hd) => (
            <div className="tracker-row" key={hd._id}>
              <span className="tracker-name">
                {propTitle(hd)} <span className="muted">({hd.hitDiceSize})</span>
              </span>
              <span className="row gap-s">
                <Counter
                  value={Number(hd.value) || 0}
                  total={Number(hd.total) || 0}
                  onChange={store.editable ? (v) => store.changeAttribute(hd._id, "increment", (Number(hd.value) || 0) - v, propTitle(hd)) : undefined}
                  label={propTitle(hd)}
                />
                <button
                  type="button"
                  className="small"
                  disabled={!store.editable || (Number(hd.value) || 0) <= 0}
                  title={`Spend a hit die: roll ${hd.hitDiceSize} ${signed(conMod)} and heal`}
                  onClick={(e) =>
                    void app.roll(store, { title: `Hit die (${hd.hitDiceSize})`, run: async (exec) => void (await rollHitDie(exec, hd, conMod)) }, e)
                  }
                >
                  Spend
                </button>
              </span>
            </div>
          ))}
        </Section>
      ) : null}

      {otherStats.length ? (
        <Section title="Stats">
          <div className="mini-stats">
            {otherStats.map((s) => (
              <div className="mini-stat" key={s._id} title={propTitle(s)}>
                <span className="mini-stat-value">{s.attributeType === "modifier" ? signed(Number(s.value) || 0) : s.value}</span>
                <span className="mini-stat-label">{propTitle(s)}</span>
              </div>
            ))}
          </div>
        </Section>
      ) : null}

      {sheet.multipliers.resistances.length || sheet.multipliers.immunities.length || sheet.multipliers.vulnerabilities.length ? (
        <Section title="Defenses">
          {sheet.multipliers.resistances.length ? <p className="def-line"><b>Resistant:</b> {sheet.multipliers.resistances.join(", ")}</p> : null}
          {sheet.multipliers.immunities.length ? <p className="def-line"><b>Immune:</b> {sheet.multipliers.immunities.join(", ")}</p> : null}
          {sheet.multipliers.vulnerabilities.length ? <p className="def-line"><b>Vulnerable:</b> {sheet.multipliers.vulnerabilities.join(", ")}</p> : null}
        </Section>
      ) : null}

      <ProficiencyLists store={store} />

      {store.editable ? (
        <Section title="Rest">
          <div className="row gap wrap">
            {!store.char?.creature.settings?.hideRestButtons ? (
              <>
                <button type="button" onClick={() => setRest("shortRest")}>
                  <Icon name="coffee" size={16} /> Short rest
                </button>
                <button type="button" onClick={() => setRest("longRest")}>
                  <Icon name="moon" size={16} /> Long rest
                </button>
              </>
            ) : null}
            {sheet.events.map((ev) => (
              <button
                type="button"
                key={ev._id}
                onClick={(e) => void app.roll(store, { title: propTitle(ev), subtitle: "Event", run: async (exec) => exec.useAction(ev) }, e)}
              >
                <Icon name="bolt" size={16} /> {propTitle(ev)}
              </button>
            ))}
          </div>
        </Section>
      ) : null}

      {rest ? (
        <Dialog
          title={rest === "longRest" ? "Long rest" : "Short rest"}
          onClose={() => setRest(undefined)}
          actions={
            <button
              type="button"
              className="primary"
              onClick={() => {
                const kind = rest;
                setRest(undefined);
                store.rest(kind);
                void app.roll(store, {
                  title: kind === "longRest" ? "Long rest" : "Short rest",
                  run: async (exec) => {
                    exec.entries.push({
                      kind: "info",
                      text:
                        kind === "longRest"
                          ? "Takes a long rest: hit points, spell slots and long-rest abilities restored, half of the hit dice regained."
                          : "Takes a short rest: short-rest abilities restored. Spend hit dice under Resources to heal.",
                    });
                  },
                });
              }}
            >
              Take the rest
            </button>
          }
        >
          <p>
            {rest === "longRest"
              ? "Restores everything DiceCloud resets on a long rest (usually hit points, spell slots and most abilities) and half of your hit dice."
              : "Restores everything DiceCloud resets on a short rest."}
          </p>
          {store.canWrite ? <p className="hint">This is saved to DiceCloud too.</p> : null}
        </Dialog>
      ) : null}
    </div>
  );
}

function SkillRow({ skill, onRoll }: { skill: DCProp; onRoll: (e: React.MouseEvent) => void }) {
  const ability = skill.ability ? ABBR[skill.ability] ?? skill.ability.slice(0, 3).toUpperCase() : "";
  const adv = Number(skill.advantage) || 0;
  return (
    <div className="skill-row">
      <ProficiencyDot value={skill.proficiency} />
      <span className="skill-name">
        {propTitle(skill)}
        {ability && skill.skillType !== "save" ? <span className="muted small"> {ability}</span> : null}
        {adv > 0 ? <span className="adv-badge">ADV</span> : adv < 0 ? <span className="adv-badge dis">DIS</span> : null}
        {Number(skill.fail) > 0 ? <span className="adv-badge dis">FAIL</span> : null}
      </span>
      <RollChip value={Number(skill.value) || 0} onRoll={onRoll} />
    </div>
  );
}

function ProficiencyLists({ store }: { store: CharacterStore }) {
  const sheet = store.sheet!;
  const names = (list: DCProp[], requireProf = true) =>
    list
      .filter((p) => !requireProf || (Number(p.proficiency) || 0) > 0)
      .map((p) => propTitle(p))
      .join(", ");
  const languages = names(sheet.languages, false);
  const tools = names(sheet.tools);
  const weapons = names(sheet.weapons);
  const armor = names(sheet.armor);
  if (!languages && !tools && !weapons && !armor) return null;
  return (
    <Section title="Proficiencies">
      {armor ? <p className="def-line"><b>Armor:</b> {armor}</p> : null}
      {weapons ? <p className="def-line"><b>Weapons:</b> {weapons}</p> : null}
      {tools ? <p className="def-line"><b>Tools:</b> {tools}</p> : null}
      {languages ? <p className="def-line"><b>Languages:</b> {languages}</p> : null}
    </Section>
  );
}
