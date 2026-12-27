/**
 * The quick combat sheet for one monster on the map: HP with damage and
 * healing (resistances applied), conditions, concentration, legendary
 * actions and resistances, and its stat block with every roll a click.
 */
import { MouseEvent, useEffect, useState } from "react";
import { advantageFromEvent, useApp } from "../context";
import { publishCard } from "../../obr/rollLog";
import type { RollCard } from "../../engine/rollCard";
import { acWith, cannot } from "../../engine/situation";
import { DAMAGE_TYPES, Monster, MonsterAction, SKILLS, abilityMod, crLabel, hasNonmagicalClause, legendaryPerRound, typeLine } from "../../dm/monster";
import { DamageResult, HEALTH_LABEL, MonsterInstance, damage, heal, healthTier, setHp, setTempHp, undoHp } from "../../dm/instances";
import { updateInstance } from "../../dm/instanceStore";
import { attackCard, checkCard, concentrationCard, damageCard, initiativeCard, saveActionCard, saveCard, skillCard, attackKindsOf, usedBy, Roller } from "../../dm/rolls";
import { cardSharing, renameMonster } from "../../dm/tokens";
import { StatBlock, StatBlockRolls } from "./StatBlock";
import { useDmSettings, useFight, useInstance, useMonster, useOnToken } from "./hooks";
import { aimNow, aimedAt, targetNow, useAim } from "../effects/aim";
import { CallCards } from "../effects/CallCards";
import { EffectChip } from "../effects/Chip";
import { type Creature, creatureOf, creaturesHere, useCreatures } from "../effects/creatures";
import { EffectInfo } from "../effects/EffectInfo";
import { EffectWindow } from "../effects/EffectWindow";
import { sendStrike } from "../effects/sendStrike";
import { isAimed, strikeOfMonster } from "../effects/strike";
import { TargetBar } from "../effects/TargetBar";
import { getSceneSnapshot } from "../sceneStore";
import { Empty, InlineInput } from "../components";
import { did, endConcentrationOn, setConcentrationOn, setInitiativeForToken, setReaction } from "../../dm/fightStore";
import { combatantForToken } from "../../dm/combat";
import { traitsOf } from "../../dm/traits";
import { type AttackKind, titleOf } from "../../rules";
import { type ActionUse, usesOf } from "../../dm/actionEffects";
import { conditionLabel } from "../../dm/conditionNames";
import { setTokenCondition } from "../../dm/conditions";
import { ConditionPicker } from "./ConditionPicker";
import { NotesButton } from "../places/PageButton";

const NOBODY = { id: "", name: "" } as MonsterInstance;
/** How often something can be used before it's spent: "3/Day", "Recharge 5–6". */
export const limitOf = (a: Pick<MonsterAction, "uses">): number => a.uses?.perDay ?? (a.uses?.recharge || a.uses?.rest ? 1 : 0);

/** Rolls for a monster, shared to the log as the DM chose. `onUse`: something of it was used (a legendary action, from its own place). */
export function useMonsterRolls(there: MonsterInstance | undefined, monster: Monster | null | undefined, opts: { onUse?: (action: MonsterAction) => void } = {}) {
  const inst = there ?? NOBODY;
  const app = useApp();
  const [settings] = useDmSettings();
  const { on, secret } = useOnToken(inst.id);
  const fight = useFight("GM");
  /** A breath weapon is spent once it's rolled, a legendary action counts, and a reaction is used. */
  const used = (action: MonsterAction) => {
    if (opts.onUse) opts.onUse(action);
    const cost = !opts.onUse && settings.legendary && monster?.legendaryActions?.includes(action) ? (action.cost ?? 1) : 0;
    const limit = settings.limited ? limitOf(action) : 0;
    if (cost || limit) {
      void updateInstance(inst.id, (m) => {
        if (cost) m.legendaryUsed = Math.min(legendaryPerRound(monster), (m.legendaryUsed ?? 0) + cost);
        if (limit && (m.spent?.[action.name] ?? 0) < limit) m.spent = { ...(m.spent ?? {}), [action.name]: (m.spent?.[action.name] ?? 0) + 1 };
      }).catch((err) => console.warn("Couldn't mark it as used", err));
    }
    if (settings.reactions && monster?.reactions?.includes(action)) void setReaction({ token: inst.id }, true).catch(() => undefined);
  };
  const roller: Roller = { inst, player: app.player, ...cardSharing(settings.rollVisibility), situation: on, secret };
  const advantage = (e?: MouseEvent) => {
    const fromEvent = advantageFromEvent(e);
    const adv = fromEvent !== 0 ? fromEvent : app.nextAdvantage;
    if (app.nextAdvantage !== 0) app.setNextAdvantage(0);
    return adv;
  };
  const post = (card: RollCard | undefined) => {
    if (!card) return;
    app.showCard(card);
    void publishCard(card, app.player);
  };
  /** What a card deals goes to its target; without one, or for a breath, who it's for is asked under it. */
  const strike = (card: RollCard | undefined, kinds?: readonly AttackKind[], action?: MonsterAction) => {
    if (!card || !settings.askTargets) return;
    const s = strikeOfMonster(card, { token: inst.id, name: inst.name }, kinds, !!traitsOf(monster).magicWeapons, action && monster ? usesOf(action, monster.name) : undefined);
    if (!s) return;
    app.setStrike(s);
    const list = creaturesHere({ ...getSceneSnapshot(), view: fight.view, members: [], role: "GM", me: app.player.id });
    const target = isAimed(s) ? aimedAt(aimNow(inst.id), list) : undefined;
    if (!target) return;
    sendStrike(s, creatureOf(list, { token: inst.id }), Array<Creature>(s.shots.length).fill(target), { role: "GM" })
      .then(app.setStrike)
      .catch((err) => app.showToast((err as Error)?.message || String(err), "error"));
  };
  /** What's good for one roll (Helped, Mind Sliver) is used up now. */
  const spend = (roll: Parameters<typeof usedBy>[1]) => {
    const uses = usedBy(on, roll);
    if (uses.length) void did({ token: inst.id }, [], uses).catch((err) => console.warn("Couldn't end what was used up", err));
  };
  const rolls: StatBlockRolls | undefined = monster
    ? {
        check: (a, e) => {
          post(checkCard(roller, monster, a, advantage(e)));
          spend({ kind: "check", ability: a });
        },
        save: (a, e) => {
          post(saveCard(roller, monster, a, advantage(e)));
          spend({ kind: "save", ability: a });
        },
        skill: (k, e) => {
          post(skillCard(roller, monster, k, advantage(e)));
          spend({ kind: "check", ability: SKILLS[k], skill: k.replace(/_/g, " ") });
        },
        initiative: (e) => {
          const card = initiativeCard(roller, monster, advantage(e));
          post(card);
          // In a fight: that's its initiative now
          const total = card.entries[0]?.total;
          if (typeof total === "number") void setInitiativeForToken(inst.id, total).catch(() => undefined);
        },
        attack: (action, atk, e) => {
          const card = attackCard(roller, action, atk, advantage(e), monster, targetNow(inst.id, true));
          post(card);
          strike(card, attackKindsOf(monster, action, atk), action);
          used(action);
          // What ends when it attacks (Invisibility), and what's good for one attack (Helped, True Strike)
          void did({ token: inst.id }, ["attack", "harm"], usedBy(on, { kind: "attack", attack: attackKindsOf(monster, action, atk) }))
            .then((ended) => ended.length && app.showToast(`${ended.join(", ")} ended: ${inst.name} attacked.`))
            .catch((err) => console.warn("Couldn't end what an attack ends", err));
        },
        damage: (action, dmg, e) => {
          const card = damageCard(roller, action.name, dmg, !!e.shiftKey);
          post(card);
          strike(card);
        },
        saveAction: (action) => {
          const card = saveActionCard(roller, action);
          post(card);
          strike(card);
          used(action);
        },
      }
    : undefined;
  return { rolls, post, roller, advantage, used };
}

export function CombatSheet({ inst, monster, compact }: { inst: MonsterInstance; monster: Monster | null | undefined; compact?: boolean }) {
  const app = useApp();
  const { rolls, post, roller, advantage, used } = useMonsterRolls(inst, monster);
  const [settings] = useDmSettings();
  const { on, effects, conditions } = useOnToken(inst.id);
  const { state, view } = useFight("GM");
  const creatures = useCreatures();
  const [openEffect, setOpenEffect] = useState<string>();
  const [adding, setAdding] = useState<"on" | "casts">();
  /** One of its own actions, used on somebody. */
  const [using, setUsing] = useState<{ action: MonsterAction; use: ActionUse }>();
  const here = creatures.find((c) => c.token === inst.id);
  const aimed = aimedAt(useAim(inst.id), creatures);
  const aimedKeys = aimed ? [aimed.key] : undefined;
  const combatant = combatantForToken(state, inst.id);
  const shownEffect = openEffect ? effects.find((e) => e.id === openEffect) : undefined;
  const ac = acWith(on, inst.ac, monster ? abilityMod(monster.abilities.dex ?? 10) : undefined);
  const [amount, setAmount] = useState("");
  const [type, setType] = useState("");
  const [magical, setMagical] = useState(false);
  const [last, setLast] = useState<{ text: string; dc?: number }>();
  const [editing, setEditing] = useState<"name" | "hp" | "ac" | undefined>();
  const [concentrationDraft, setConcentrationDraft] = useState("");
  useEffect(() => setLast(undefined), [inst.id]);

  /** Change the monster as it is on its token now, so two quick changes both count. */
  const change = (fn: (m: MonsterInstance) => void, after?: () => void) =>
    void updateInstance(inst.id, fn)
      .then(() => after?.())
      .catch((err) => app.showToast((err as Error)?.message || String(err), "error"));
  const value = Math.floor(Number(amount));
  const valid = amount.trim() !== "" && Number.isFinite(value) && value >= 0;

  const applyDamage = () => {
    if (!valid) return;
    let r: DamageResult | undefined;
    change(
      (m) => {
        r = damage(m, monster ?? undefined, value, type || undefined, magical, on);
      },
      () => {
        if (!r) return;
        const why = r.reason ? ` (${r.because ?? r.reason}, from ${value})` : "";
        const temp = r.absorbed ? `, ${r.absorbed} from temporary HP` : "";
        setLast({ text: `Took ${r.dealt}${type ? " " + type : ""} damage${why}${temp}.${r.dropped ? " Down!" : ""}`, dc: r.concentrationDc });
      },
    );
    setAmount("");
  };
  const applyHeal = () => {
    if (!valid) return;
    const barred = cannot(on, "heal");
    if (barred.length) {
      setLast({ text: `It can't regain hit points: ${barred.join(", ")}.` });
      return;
    }
    let healed = 0;
    change(
      (m) => {
        const before = m.hp;
        heal(m, value);
        healed = m.hp - before;
      },
      () => setLast({ text: `Healed ${healed}.` }),
    );
    setAmount("");
  };
  const applyTemp = () => {
    if (!valid) return;
    let temp = 0;
    change(
      (m) => {
        setTempHp(m, value);
        temp = m.tempHp;
      },
      () => setLast({ text: `${temp} temporary HP.` }),
    );
    setAmount("");
  };
  const undo = () => change((m) => void undoHp(m), () => setLast({ text: "Undone." }));

  const rollConcentration = (dc: number, e?: MouseEvent) => {
    if (!inst.concentration) return;
    const card = concentrationCard(roller, monster ?? undefined, dc, inst.concentration, advantage(e));
    post(card);
    const kept = card.entries[0]?.success;
    setLast(undefined);
    if (!kept) {
      const spell = inst.concentration;
      void endConcentrationOn(inst.id, `${inst.name} failed its concentration save`).then((ended) => {
        const also = ended.length ? ` ${ended.map((e) => titleOf(e.name, e.pick)).join(", ")} ended.` : "";
        app.showToast(`${inst.name} loses concentration on ${spell}.${also}`, "info");
      });
    }
  };

  const toggleCondition = (c: string) => {
    void setTokenCondition(inst.id, c, !conditions.includes(c)).catch((err) => app.showToast(String(err), "error"));
  };

  const spend = (action: MonsterAction, delta: number) =>
    change((m) => {
      const spent = { ...(m.spent ?? {}) };
      spent[action.name] = Math.max(0, (spent[action.name] ?? 0) + delta);
      if (!spent[action.name]) delete spent[action.name];
      m.spent = spent;
    });

  /** Name, AC or HP typed in place (undefined: left as it was). */
  const finishEdit = (what: "name" | "hp" | "ac", text: string | undefined) => {
    setEditing(undefined);
    if (!text) return;
    if (what === "name") void renameMonster(inst, text).catch((err) => app.showToast((err as Error)?.message || String(err), "error"));
    if (what === "ac") {
      const n = Number(text);
      if (Number.isFinite(n) && n >= 0) change((m) => void (m.ac = Math.round(n)));
    }
    if (what === "hp") {
      // "12" sets HP; "12/30" sets both
      const m = text.match(/^(\d+)\s*(?:\/\s*(\d+))?$/);
      if (m) change((x) => setHp(x, Number(m[1]), m[2] ? Number(m[2]) : undefined));
    }
  };

  const tier = healthTier(inst);
  const pct = inst.maxHp ? Math.round((inst.hp / inst.maxHp) * 100) : 0;
  const immune = new Set(monster?.conditionImmunities ?? []);
  const legendary = legendaryPerRound(monster);
  const resistances = monster?.legendaryResistance ?? 0;

  return (
    <div className="combat-sheet">
      <div className="cs-head">
        <div className="cs-title">
          {editing === "name" ? (
            <InlineInput className="cs-name-input" value={inst.name} label="Name" onDone={(text) => finishEdit("name", text)} />
          ) : (
            <button type="button" className="cs-name" title="Rename" onClick={() => setEditing("name")}>
              {inst.name}
            </button>
          )}
          <div className="muted small">
            {monster ? `${typeLine(monster)} · CR ${crLabel(monster.cr)}` : inst.monsterName}
            {inst.name !== inst.monsterName && monster ? ` · ${monster.name}` : ""}
          </div>
        </div>
        <NotesButton tokenId={inst.id} className="small notes-btn" />
      </div>

      <div className="cs-vitals">
        <button
          type="button"
          className={`cs-box ${ac.value > inst.ac ? "raised" : ac.value < inst.ac ? "lowered" : ""}`}
          title={ac.because.length ? `AC ${ac.value} now: ${inst.ac} of its own. ${ac.because.join(", ")}. Click to change its own` : "Change AC"}
          onClick={() => setEditing("ac")}
        >
          <span className="cs-box-k">AC</span>
          {editing === "ac" ? (
            <InlineInput className="cs-num-input" numeric value={String(inst.ac)} label="Armor Class" onDone={(text) => finishEdit("ac", text)} />
          ) : (
            <span className="cs-box-v">{ac.value}</span>
          )}
        </button>
        <button type="button" className={`cs-box cs-hp ${tier}`} title="Set HP (type 12 or 12/30)" onClick={() => setEditing("hp")}>
          <span className="cs-box-k">HP · {HEALTH_LABEL[tier]}</span>
          {editing === "hp" ? (
            <InlineInput className="cs-num-input" value={`${inst.hp}/${inst.maxHp}`} label="Hit points" onDone={(text) => finishEdit("hp", text)} />
          ) : (
            <span className="cs-box-v">
              {inst.hp}
              <span className="muted">/{inst.maxHp}</span>
              {inst.tempHp ? <span className="cs-temp"> +{inst.tempHp}</span> : null}
            </span>
          )}
          <span className="hp-bar">
            <span style={{ width: `${pct}%` }} />
          </span>
        </button>
      </div>

      <div className="cs-damage">
        <input
          type="number"
          min={0}
          inputMode="numeric"
          className="cs-amount"
          placeholder="0"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.shiftKey ? applyHeal : applyDamage)();
          }}
          aria-label="Amount"
        />
        <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Damage type">
          <option value="">untyped</option>
          {DAMAGE_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <button type="button" className="danger" disabled={!valid} onClick={applyDamage}>
          Damage
        </button>
        <button type="button" disabled={!valid} onClick={applyHeal}>
          Heal
        </button>
        <button type="button" className="ghost" disabled={!valid} onClick={applyTemp} title="Temporary hit points">
          Temp
        </button>
      </div>
      {monster && hasNonmagicalClause(monster) && ["bludgeoning", "piercing", "slashing"].includes(type) ? (
        <label className="check-row cs-magical">
          <input type="checkbox" checked={magical} onChange={(e) => setMagical(e.target.checked)} /> Magical attack (gets past “nonmagical” resistance)
        </label>
      ) : null}
      {last ? (
        <div className="cs-last small">
          <span>{last.text}</span>
          {inst.history?.length ? (
            <button type="button" className="link-btn" onClick={undo}>
              Undo
            </button>
          ) : null}
          {/* (By itself there's a card for it: automation.ts) */}
          {last.dc && inst.concentration && !settings.monsterConcentration ? (
            <button type="button" className="roll-chip dc" onClick={(e) => rollConcentration(last.dc!, e)}>
              Concentration save, DC {last.dc}
            </button>
          ) : null}
        </div>
      ) : null}
      {/* In the turn order they're at the top already */}
      {compact ? null : <CallCards of={inst.id} />}

      <div className="cs-conditions">
        {/* In the turn order they're on its row already */}
        {compact ? null : effects.map((e) => <EffectChip key={e.id} chip={e} small={false} onClick={() => setOpenEffect(e.id)} />)}
        {conditions.map((c) => (
          <button key={c} type="button" className="chip condition on" title="Remove" onClick={() => toggleCondition(c)}>
            {conditionLabel(c)} ×
          </button>
        ))}
        <ConditionPicker have={conditions} immune={immune} onPick={(c) => toggleCondition(c)} />
        {here && !compact ? (
          <button type="button" className="fr-add" onClick={() => setAdding("on")} title={`Put an effect on ${inst.name}: a spell, a condition with an end, cover…`}>
            + Effect
          </button>
        ) : null}
        {here ? (
          <button type="button" className="fr-add" onClick={() => setAdding("casts")} title={`A spell ${inst.name} casts: roll its attack, the saves and the damage, and put its effect on them`}>
            Cast a spell…
          </button>
        ) : null}
      </div>

      <div className="cs-row">
        {inst.concentration ? (
          <span className="chip concentration">
            Concentrating: {inst.concentration}
            <button
              type="button"
              className="chip-x"
              title="Stop concentrating (effects that need it end)"
              onClick={() =>
                void endConcentrationOn(inst.id, "stopped concentrating").then((ended) => {
                  if (ended.length) app.showToast(`${ended.map((e) => titleOf(e.name, e.pick)).join(", ")} ended.`);
                })
              }
            >
              ×
            </button>
          </span>
        ) : (
          <form
            className="cs-concentrate"
            onSubmit={(e) => {
              e.preventDefault();
              const name = concentrationDraft.trim();
              if (!name) return;
              void setConcentrationOn(inst.id, name);
              setConcentrationDraft("");
            }}
          >
            <input value={concentrationDraft} onChange={(e) => setConcentrationDraft(e.target.value)} placeholder="Concentrating on…" aria-label="Concentrating on" />
          </form>
        )}
        {legendary ? (
          <span className="cs-counter" title="Legendary actions left this round">
            Legendary
            {Array.from({ length: legendary }, (_, i) => (
              <button
                key={i}
                type="button"
                className={`pip ${i < legendary - (inst.legendaryUsed ?? 0) ? "filled" : ""}`}
                onClick={() => {
                  const left = legendary - (inst.legendaryUsed ?? 0);
                  change((m) => void (m.legendaryUsed = Math.max(0, Math.min(legendary, (m.legendaryUsed ?? 0) + (i < left ? 1 : -1)))));
                }}
              />
            ))}
          </span>
        ) : null}
        {resistances ? (
          <span className="cs-counter" title="Legendary Resistance uses left today">
            Resist
            {Array.from({ length: resistances }, (_, i) => (
              <button
                key={i}
                type="button"
                className={`pip ${i < resistances - (inst.legendaryResistanceUsed ?? 0) ? "filled" : ""}`}
                onClick={() => {
                  const left = resistances - (inst.legendaryResistanceUsed ?? 0);
                  change((m) => void (m.legendaryResistanceUsed = Math.max(0, Math.min(resistances, (m.legendaryResistanceUsed ?? 0) + (i < left ? 1 : -1)))));
                }}
              />
            ))}
          </span>
        ) : null}
      </div>

      {shownEffect ? (
        <EffectInfo chip={shownEffect} holder={{ combatant: combatant?.id, token: inst.id, name: inst.name, monster: true }} fight={state} view={view} onClose={() => setOpenEffect(undefined)} />
      ) : null}
      {adding && here ? (
        <EffectWindow
          creatures={creatures}
          targets={adding === "on" ? [here.key] : []}
          source={adding === "casts" ? here.key : undefined}
          section={adding === "casts" ? "spell" : undefined}
          title={adding === "casts" ? `What does ${inst.name} cast?` : undefined}
          onClose={() => setAdding(undefined)}
        />
      ) : null}

      {using && here ? (
        <EffectWindow creatures={creatures} source={here.key} targets={aimedKeys} title={`${inst.name}: ${using.action.name.replace(/\s*\([^)]*\)\s*$/, "")}`} start={using.use} onPlaced={() => used(using.action)} onClose={() => setUsing(undefined)} />
      ) : null}

      {monster ? (
        <StatBlock monster={monster} rolls={rolls && here ? { ...rolls, use: (action, use) => setUsing({ action, use }) } : rolls} uses={{ spent: inst.spent ?? {}, onSpend: spend }} showHeader={false} brief={compact} aim={here ? <TargetBar by={here} creatures={creatures} /> : undefined} />
      ) : monster === undefined ? null : (
        <p className="hint">This monster's stat block isn't in this browser: it's one of the DM's own monsters, made in another browser, or it was deleted.</p>
      )}
    </div>
  );
}

/** The combat sheet of the monster on a token. */
export function InstanceSheet({ id, compact }: { id: string; compact?: boolean }) {
  const inst = useInstance(id);
  const monster = useMonster(inst?.monsterId);
  if (inst === undefined) return null;
  if (inst === null) return <Empty>This token isn't a monster on this map any more.</Empty>;
  return <CombatSheet inst={inst} monster={monster} compact={compact} />;
}
