/**
 * A monster's stat block. With roll handlers (the combat sheet) every bonus,
 * attack and damage figure is a button that rolls it.
 */
import { type MouseEvent, type ReactNode, useMemo } from "react";
import { type ActionUse, usesOf } from "../../dm/actionEffects";
import { Icon } from "../Icon";
import { Markdown } from "../Markdown";
import {
  ABILITIES,
  ABILITY_NAMES,
  ACTION_GROUPS,
  Ability,
  Attack,
  Damage,
  Monster,
  MonsterAction,
  abilityMod,
  crLabel,
  defenseText,
  initiativeBonus,
  monsterXp,
  saveBonus,
  sensesText,
  signed,
  skillName,
  speedText,
  textRolls,
  typeLine,
} from "../../dm/monster";

export interface StatBlockRolls {
  check: (ability: Ability, e: MouseEvent) => void;
  save: (ability: Ability, e: MouseEvent) => void;
  skill: (skill: string, e: MouseEvent) => void;
  initiative?: (e: MouseEvent) => void;
  attack: (action: MonsterAction, attack: Attack, e: MouseEvent) => void;
  damage: (action: MonsterAction, damage: Damage[], e: MouseEvent) => void;
  saveAction: (action: MonsterAction, e: MouseEvent) => void;
  /** Use it on somebody: their saves, its damage, and what it leaves on them. */
  use?: (action: MonsterAction, use: ActionUse) => void;
}

export interface StatBlockUses {
  /** Spent uses by action name. */
  spent: Record<string, number>;
  onSpend: (action: MonsterAction, delta: number) => void;
}

function usesLabel(a: MonsterAction): string | undefined {
  const u = a.uses;
  if (!u) return undefined;
  if (u.recharge) return u.recharge === 6 ? "Recharge 6" : `Recharge ${u.recharge}–6`;
  if (u.perDay) return `${u.perDay}/Day`;
  if (u.rest) return "Recharges after a rest";
  return undefined;
}

function damageText(d: Damage[]): string {
  return d.map((x) => `${x.dice}${x.type ? " " + x.type : ""}`).join(" + ");
}

/** First sentence of a description, for compact lists. */
function firstSentence(text: string): string {
  const m = /^(.{20,220}?[.!?])(\s|$)/s.exec(text.trim());
  return m ? m[1] : text.length > 220 ? text.slice(0, 220) + "…" : text;
}

export function ActionEntry({ action, by, rolls, uses, brief }: { action: MonsterAction; by: string; rolls?: StatBlockRolls; uses?: StatBlockUses; brief?: boolean }) {
  const found = !action.attacks?.length ? textRolls(action.desc) : undefined;
  const canUse = !!rolls?.use;
  const onThem = useMemo(() => (canUse ? usesOf(action, by) : []), [action, by, canUse]);
  const label = usesLabel(action);
  const limit = action.uses?.perDay ?? (action.uses?.recharge || action.uses?.rest ? 1 : 0);
  const spent = uses?.spent[action.name] ?? 0;
  const left = limit ? Math.max(0, limit - spent) : undefined;
  return (
    <div className={`sb-action ${left === 0 ? "spent" : ""}`}>
      <div className="sb-action-head">
        <strong>{action.name}</strong>
        {action.cost ? <span className="tag">costs {action.cost}</span> : null}
        {label ? <span className={`tag ${left === 0 ? "warn" : ""}`}>{label}</span> : null}
        {uses && limit ? (
          <span className="sb-uses" aria-label={`${left} of ${limit} left`}>
            {Array.from({ length: limit }, (_, i) => (
              <button
                key={i}
                type="button"
                className={`pip ${i < (left ?? 0) ? "filled" : ""}`}
                title={i < (left ?? 0) ? "Mark one used" : "Get one back"}
                onClick={() => uses.onSpend(action, i < (left ?? 0) ? 1 : -1)}
              />
            ))}
          </span>
        ) : null}
      </div>
      {rolls && (action.attacks?.length || found?.dc || found?.damage.length || onThem.length) ? (
        <div className="sb-rolls">
          {action.attacks?.map((atk, i) => (
            <span key={i} className="sb-roll-group">
              {atk.label ? <span className="sb-how muted small">{atk.label}</span> : null}
              {atk.toHit !== undefined ? (
                <button type="button" className="roll-chip" title="Attack and damage (shift: advantage, ctrl: disadvantage)" onClick={(e) => rolls.attack(action, atk, e)}>
                  <span className="roll-chip-value">{signed(atk.toHit)}</span>
                  <span className="roll-chip-label">to hit</span>
                </button>
              ) : null}
              {atk.damage.length ? (
                <button type="button" className="roll-chip damage" title="Roll the damage (shift: critical hit)" onClick={(e) => rolls.damage(action, atk.damage, e)}>
                  {damageText(atk.damage)}
                </button>
              ) : null}
            </span>
          ))}
          {found?.dc ? (
            <button type="button" className="roll-chip dc" title="Post the save and roll its damage" onClick={(e) => rolls.saveAction(action, e)}>
              DC {found.dc.value}
              {found.dc.ability ? ` ${ABILITY_NAMES[found.dc.ability].slice(0, 3)}` : ""}
            </button>
          ) : null}
          {found && !found.dc && found.damage.length ? (
            <button type="button" className="roll-chip damage" onClick={(e) => rolls.damage(action, found.damage, e)}>
              {damageText(found.damage)}
            </button>
          ) : null}
          {onThem.map((u, i) => (
            <button
              key={i}
              type="button"
              className="roll-chip use"
              title={u.damageOnly ? "Choose who it's on: once they've saved, it comes off their hit points" : "Choose who it's on: once they've saved, whoever failed has it"}
              onClick={() => rolls.use!(action, u)}
            >
              <Icon name="sparkle" size={12} /> {u.label}…
            </button>
          ))}
        </div>
      ) : null}
      {action.desc ? (
        brief && firstSentence(action.desc) !== action.desc.trim() ? (
          <details className="sb-brief">
            <summary>
              <Markdown text={firstSentence(action.desc)} className="sb-desc" inline />
            </summary>
            <Markdown text={action.desc} className="sb-desc" />
          </details>
        ) : (
          <Markdown text={action.desc} className="sb-desc" />
        )
      ) : null}
    </div>
  );
}

export function StatBlock({
  monster: m,
  rolls,
  uses,
  sourceName,
  showHeader = true,
  brief,
  aim,
}: {
  monster: Monster;
  rolls?: StatBlockRolls;
  uses?: StatBlockUses;
  sourceName?: string;
  showHeader?: boolean;
  /** Long descriptions fold away (for pop-out panels). */
  brief?: boolean;
  /** Over its actions: who they're aimed at. */
  aim?: ReactNode;
}) {
  const skills = Object.entries(m.skills ?? {});
  const defenses: [string, string][] = [
    ["Vulnerable", defenseText(m.vulnerabilities, m.vulnerabilityNote)],
    ["Resistant", defenseText(m.resistances, m.resistanceNote)],
    ["Immune", defenseText(m.immunities, m.immunityNote)],
    ["Condition immune", (m.conditionImmunities ?? []).join(", ")],
  ].filter(([, v]) => v) as [string, string][];
  return (
    <div className="stat-block">
      {showHeader ? (
        <div className="sb-head">
          <h2>{m.name}</h2>
          <div className="muted small">{typeLine(m)}</div>
        </div>
      ) : null}
      <div className="sb-stats">
        <div>
          <span className="sb-k">AC</span> {m.ac}
          {m.acNote ? <span className="muted small"> ({m.acNote})</span> : null}
        </div>
        <div>
          <span className="sb-k">HP</span> {m.hp}
          {m.hitDice ? <span className="muted small"> ({m.hitDice})</span> : null}
        </div>
        <div>
          <span className="sb-k">Speed</span> {speedText(m)}
        </div>
        <div>
          <span className="sb-k">Initiative</span>{" "}
          {rolls?.initiative ? (
            <button type="button" className="link-btn" onClick={rolls.initiative}>
              {signed(initiativeBonus(m))}
            </button>
          ) : (
            signed(initiativeBonus(m))
          )}
        </div>
      </div>
      <div className="sb-abilities">
        {ABILITIES.map((a) => {
          const score = m.abilities[a] ?? 10;
          const save = saveBonus(m, a);
          const proficient = typeof m.saves?.[a] === "number";
          return (
            <div key={a} className="sb-ability">
              <span className="sb-ab-name">{a.toUpperCase()}</span>
              {rolls ? (
                <button type="button" className="sb-ab-mod" title={`${ABILITY_NAMES[a]} check`} onClick={(e) => rolls.check(a, e)}>
                  {signed(abilityMod(score))}
                </button>
              ) : (
                <span className="sb-ab-mod">{signed(abilityMod(score))}</span>
              )}
              <span className="sb-ab-score">{score}</span>
              {rolls ? (
                <button type="button" className={`sb-ab-save ${proficient ? "prof" : ""}`} title={`${ABILITY_NAMES[a]} save`} onClick={(e) => rolls.save(a, e)}>
                  save {signed(save)}
                </button>
              ) : (
                <span className={`sb-ab-save ${proficient ? "prof" : ""}`}>save {signed(save)}</span>
              )}
            </div>
          );
        })}
      </div>
      {skills.length ? (
        <div className="sb-line">
          <span className="sb-k">Skills</span>{" "}
          {skills.map(([k, v], i) =>
            rolls ? (
              <button key={k} type="button" className="chip roll" onClick={(e) => rolls.skill(k, e)}>
                {skillName(k)} {signed(v)}
              </button>
            ) : (
              <span key={k}>
                {skillName(k)} {signed(v)}
                {i < skills.length - 1 ? ", " : ""}
              </span>
            ),
          )}
        </div>
      ) : null}
      {defenses.map(([k, v]) => (
        <div key={k} className="sb-line">
          <span className="sb-k">{k}</span> {v}
        </div>
      ))}
      <div className="sb-line">
        <span className="sb-k">Senses</span> {sensesText(m)}
      </div>
      {m.languages ? (
        <div className="sb-line">
          <span className="sb-k">Languages</span> {m.languages}
        </div>
      ) : null}
      <div className="sb-line">
        <span className="sb-k">CR</span> {crLabel(m.cr)} <span className="muted small">({monsterXp(m).toLocaleString()} XP)</span>
        {sourceName ? <span className="muted small"> · {sourceName}</span> : null}
      </div>
      {ACTION_GROUPS.map(({ key, title }) => {
        const list = m[key];
        if (!list?.length) return null;
        return (
          <section key={key} className="sb-group">
            <h3>
              {title}
              {key === "legendaryActions" && m.legendaryCount ? <span className="muted small"> ({m.legendaryCount} a round)</span> : null}
            </h3>
            {key === "actions" ? aim : null}
            {list.map((a, i) => (
              <ActionEntry key={`${a.name}-${i}`} action={a} by={m.name} rolls={rolls} uses={uses} brief={brief} />
            ))}
          </section>
        );
      })}
      {m.description ? (
        <section className="sb-group">
          <h3>Notes</h3>
          <Markdown text={m.description} className="sb-desc" />
        </section>
      ) : null}
    </div>
  );
}
