/**
 * What monsters may do outside their own turns, pointed out over the turn
 * order: a legendary action at the end of somebody else's turn, and the
 * lair's on initiative 20. Rolling one counts it as used.
 */
import { useMemo, useState } from "react";
import type { FightRow, FightView } from "../../dm/combat";
import { addNamed } from "../../dm/fightStore";
import { updateInstance } from "../../dm/instanceStore";
import type { ActionUse } from "../../dm/actionEffects";
import { type Monster, type MonsterAction, legendaryPerRound } from "../../dm/monster";
import { useApp } from "../context";
import { aimedAt, useAim } from "../effects/aim";
import { useCreatures } from "../effects/creatures";
import { EffectWindow } from "../effects/EffectWindow";
import { TargetBar } from "../effects/TargetBar";
import { useMonsterRolls } from "./CombatSheet";
import { useDmSettings, useInstance, useMonster } from "./hooks";
import { ActionEntry } from "./StatBlock";

/** "The dragon makes a tail attack": the action of its own that this is. */
export function refersTo(action: Pick<MonsterAction, "name" | "desc" | "attacks">, monster: Pick<Monster, "actions">): MonsterAction | undefined {
  if (action.attacks?.length) return undefined;
  const words = `${action.name}. ${action.desc}`.toLowerCase();
  const named = (monster.actions ?? []).filter((a) => a.attacks?.length && new RegExp(`\\b${a.name.replace(/\s*\([^)]*\)\s*$/, "").toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(words));
  return named.sort((a, b) => b.name.length - a.name.length)[0];
}

function Legendary({ row, turn }: { row: FightRow; turn: string }) {
  const app = useApp();
  const inst = useInstance(row.tokenId);
  const monster = useMonster(inst?.monsterId);
  const [open, setOpen] = useState<{ name: string; turn: string }>();
  const total = legendaryPerRound(monster);
  const left = Math.max(0, total - (inst?.legendaryUsed ?? 0));
  if (!inst || !monster?.legendaryActions?.length || !total) return null;
  const shown = open?.turn === turn ? monster.legendaryActions.find((a) => a.name === open.name) : undefined;
  if (!left && !shown) return null;
  const set = (used: number) => void updateInstance(inst.id, (m) => void (m.legendaryUsed = Math.max(0, Math.min(total, used)))).catch((err) => app.showToast((err as Error)?.message || String(err), "error"));
  return (
    <div className="between" role="group" aria-label={`${row.name}'s legendary actions`}>
      <div className="bt-head small">
        <span title="It may take one at the end of somebody else's turn. They're back at the start of its own">
          <b>{row.name}</b>: legendary actions
        </span>
        <span className="cs-counter" title={`${left} of ${total} left this round. Click to change it`}>
          {Array.from({ length: total }, (_, i) => (
            <button key={i} type="button" className={`pip ${i < left ? "filled" : ""}`} aria-label={i < left ? "Mark one used" : "Give one back"} onClick={() => set(total - left + (i < left ? 1 : -1))} />
          ))}
        </span>
      </div>
      <div className="bt-acts">
        {monster.legendaryActions.map((a) => (
          <button key={a.name} type="button" className={`chip small ${shown?.name === a.name ? "on" : ""}`} aria-expanded={shown?.name === a.name} disabled={(a.cost ?? 1) > left && shown?.name !== a.name} onClick={() => setOpen(shown?.name === a.name ? undefined : { name: a.name, turn })}>
            {a.name.replace(/\s*\(Costs \d+ Actions?\)/i, "")}
            {(a.cost ?? 1) > 1 ? <span className="muted"> costs {a.cost}</span> : null}
          </button>
        ))}
      </div>
      {shown ? <LegendaryOpen key={shown.name} row={row} action={shown} monster={monster} left={left} /> : null}
    </div>
  );
}

function LegendaryOpen({ row, action, monster, left }: { row: FightRow; action: MonsterAction; monster: Monster; left: number }) {
  const inst = useInstance(row.tokenId)!;
  const [used, setUsed] = useState(false);
  const cost = action.cost ?? 1;
  const spend = () => {
    if (used) return;
    setUsed(true);
    void updateInstance(inst.id, (m) => void (m.legendaryUsed = Math.min(legendaryPerRound(monster), (m.legendaryUsed ?? 0) + cost))).catch(() => setUsed(false));
  };
  const { rolls } = useMonsterRolls(inst, monster, { onUse: spend });
  const creatures = useCreatures();
  const here = creatures.find((c) => c.token === inst.id);
  const aimed = aimedAt(useAim(inst.id), creatures);
  const [using, setUsing] = useState<{ action: MonsterAction; use: ActionUse }>();
  const its = refersTo(action, monster);
  const all = rolls && here ? { ...rolls, use: (a: MonsterAction, use: ActionUse) => setUsing({ action: a, use }) } : rolls;
  return (
    <div className="bt-open">
      {here ? <TargetBar by={here} creatures={creatures} /> : null}
      <ActionEntry action={action} by={monster.name} rolls={all} />
      {its ? <ActionEntry action={its} by={monster.name} rolls={all} brief /> : null}
      {using && here ? (
        <EffectWindow
          creatures={creatures}
          source={here.key}
          targets={aimed ? [aimed.key] : undefined}
          title={`${inst.name}: ${using.action.name.replace(/\s*\([^)]*\)\s*$/, "")}`}
          start={using.use}
          onPlaced={spend}
          onClose={() => setUsing(undefined)}
        />
      ) : null}
      <div className="row gap">
        {used ? (
          <span className="small muted">Counted as used.</span>
        ) : (
          <button type="button" className="small" disabled={cost > left} onClick={spend}>
            Mark it as used{cost > 1 ? ` (${cost})` : ""}
          </button>
        )}
      </div>
    </div>
  );
}

const LAIR = /\blair\b/i;

/** A monster with lair actions: they go on initiative 20, and are shown when it's their turn. */
function Lair({ row, view }: { row: FightRow; view: FightView }) {
  const app = useApp();
  const inst = useInstance(row.tokenId);
  const monster = useMonster(inst?.monsterId);
  const { rolls } = useMonsterRolls(inst ?? undefined, monster);
  if (!inst || !monster?.lairActions?.length) return null;
  const entry = view.rows.find((r) => r.kind === "other" && LAIR.test(r.name));
  if (!entry) {
    return (
      <div className="between lair">
        <div className="bt-head small">
          <span>
            <b>{row.name}</b> has lair actions.
          </span>
          <button type="button" className="small" onClick={() => void addNamed(`${row.name}'s lair`, 20, true, true).catch((err) => app.showToast((err as Error)?.message || String(err), "error"))}>
            Put them on initiative 20
          </button>
        </div>
      </div>
    );
  }
  if (!entry.turn) return null;
  return (
    <div className="between lair" role="group" aria-label="Lair actions">
      <div className="bt-head small">
        <b>{entry.name}: one of these</b>
      </div>
      {monster.lairActions.map((a) => (
        <ActionEntry key={a.name} action={a} by={monster.name} rolls={rolls} brief />
      ))}
    </div>
  );
}

export function BetweenTurns({ view }: { view: FightView }) {
  const [settings] = useDmSettings();
  const turn = `${view.round}:${view.turn}`;
  const monsters = useMemo(() => view.rows.filter((r) => r.kind === "monster" && r.tokenId && !r.out && !r.skip && !r.missing), [view]);
  if (!settings.legendary) return null;
  return (
    <>
      {monsters.map((r) => (
        <Lair key={r.id} row={r} view={view} />
      ))}
      {/* (Its own turn is no time for one) */}
      {view.started ? monsters.filter((r) => !r.turn && !r.cantAct).map((r) => <Legendary key={r.id} row={r} turn={turn} />) : null}
    </>
  );
}
