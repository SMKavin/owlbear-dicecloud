/**
 * The turn order as players see it: the whole fight, with rounds, whose
 * turn it is, pictures, conditions and effects. Monsters show how hurt they
 * look, never their numbers; ones the GM hasn't revealed aren't listed.
 */
import { type MouseEvent, type ReactNode, useMemo, useState } from "react";
import { useApp } from "./context";
import { useFight } from "./dm/hooks";
import { useScene } from "./sceneStore";
import { readLink } from "../obr/ids";
import { readRules } from "../obr/openCalls";
import { HEALTH_LABEL } from "../dm/instances";
import type { CombatState, FightRow, FightView } from "../dm/combat";
import { conditionLabel } from "../dm/conditionNames";
import { heldBy, sameEffect } from "../rules";
import { Empty, TokenPicture } from "./components";
import { AskedOfOthers } from "./effects/Asked";
import { EffectChip } from "./effects/Chip";
import type { Holder } from "./effects/change";
import { useCreatures } from "./effects/creatures";
import { EffectInfo } from "./effects/EffectInfo";
import { EffectWindow } from "./effects/EffectWindow";
import { endMyTurn, noteReaction } from "./effects/reaction";
import { Todos } from "./effects/Todos";

export function Chips({ row, onCondition, onEffect, onConcentration }: { row: FightRow; onCondition?: (c: string) => void; onEffect?: (id: string) => void; onConcentration?: () => void }) {
  const { effects } = row;
  // What it concentrates on is said once: with its effect, if there is one
  const listed = !!row.concentration && effects.some((e) => e.mine && e.concentration && sameEffect(heldBy(e.on.name), row.concentration!));
  const concentration = listed ? undefined : row.concentration;
  if (!row.conditions.length && !effects.length && !concentration) return null;
  return (
    <span className="fr-chips">
      {row.conditions.map((c) =>
        onCondition ? (
          <button key={c} type="button" className="chip condition on small" title="Remove" onClick={() => onCondition(c)}>
            {conditionLabel(c)} <span aria-hidden>×</span>
          </button>
        ) : (
          <span key={c} className="chip condition on small">
            {conditionLabel(c)}
          </span>
        ),
      )}
      {effects.map((e) => (
        <EffectChip key={e.id} chip={e} onClick={onEffect && (() => onEffect(e.id))} />
      ))}
      {concentration ? (
        onConcentration ? (
          <button type="button" className="chip concentration small" title={`Concentrating on ${concentration}. Click for options.`} onClick={onConcentration}>
            ◎ {concentration}
          </button>
        ) : (
          <span className="chip concentration small" title={`Concentrating on ${concentration}`}>
            ◎ {concentration}
          </span>
        )
      ) : null}
    </span>
  );
}

/** What everyone at the table should know about someone, before its chips: it can't act, attacks against it have advantage. */
export function RowHints({ row }: { row: FightRow }) {
  const { against, cantAct, dying } = row;
  const [made, failed] = dying ?? [0, 0];
  return (
    <>
      {dying ? (
        <span className={`chip small dying ${failed >= 3 ? "dead" : made >= 3 ? "stable" : ""}`} title={failed >= 3 ? "Three failed death saves" : made >= 3 ? "At 0 hit points, and stable: no more death saves unless it's hurt" : `At 0 hit points. Death saves: ${made} made, ${failed} failed`}>
          {failed >= 3 ? "dead" : made >= 3 ? "stable" : `dying: ${made} ✓ ${failed} ✗`}
        </span>
      ) : null}
      {cantAct ? (
        <span className="chip small cant" title={`${cantAct}: can't take actions`}>
          can't act
        </span>
      ) : null}
      {against ? (
        <span className={`chip small against ${against.adv < 0 ? "dis" : against.adv ? "adv" : ""}`} title={against.why}>
          {against.label} against it
        </span>
      ) : null}
    </>
  );
}

/** Whether it still has its reaction. `change`: for whoever may say so. */
export function Reaction({ row, started, change }: { row: FightRow; started: boolean; change?: (used: boolean) => void }) {
  const { reactions } = readRules(useScene().metadata);
  if (!reactions || !started) return null;
  if (row.reacted) {
    const title = `${row.name}'s reaction is used, until ${row.name}'s next turn starts`;
    return change ? (
      <button type="button" className="chip small reacted" title={`${title}. Click to give it back`} onClick={() => change(false)}>
        reaction used <span aria-hidden>×</span>
      </button>
    ) : (
      <span className="chip small reacted" title={title}>
        reaction used
      </span>
    );
  }
  return change && row.health !== "down" ? (
    <button type="button" className="fr-add" title={`${row.name} used its reaction (an opportunity attack, Shield): it has none until its next turn starts`} onClick={() => change(true)}>
      Reaction
    </button>
  ) : null;
}

export function HpText({ row }: { row: FightRow }) {
  if (row.hp === undefined) return null;
  return (
    <span className={`fr-hp ${row.health ?? ""}`} title="Hit points">
      ♥ {row.hp}
      {row.maxHp ? <span className="muted">/{row.maxHp}</span> : null}
      {row.tempHp ? <span className="cs-temp"> +{row.tempHp}</span> : null}
    </span>
  );
}

/** Armor Class, with what the fight does to it ("17: 15, Haste +2"). */
export function AcText({ row }: { row: FightRow }) {
  if (row.ac === undefined) return null;
  const changed = row.acOwn !== undefined && !!row.acWhy?.length;
  return (
    <span
      className={`fr-ac ${changed && row.ac !== row.acOwn ? (row.ac > row.acOwn! ? "raised" : "lowered") : ""}`}
      title={changed ? `Armor Class ${row.ac}: ${row.acOwn} on ${row.kind === "monster" ? "its stat block" : "the sheet"}. ${row.acWhy!.join(", ")}` : "Armor Class"}
    >
      🛡 {row.ac}
    </span>
  );
}

function PlayerRow({ row, me, started, onEffect, onAdd, onReaction, children }: { row: FightRow; me?: string; started: boolean; onEffect: (id: string) => void; onAdd?: () => void; onReaction?: (used: boolean) => void; children?: ReactNode }) {
  const mine = !!me && row.owner === me;
  return (
    <li className={`fr ${row.turn ? "turn" : ""} ${row.health === "down" ? "out" : ""} ${mine ? "mine" : ""}`} aria-current={row.turn ? "step" : undefined}>
      <span className="fr-init" title="Initiative">
        {row.init ?? "–"}
      </span>
      <TokenPicture src={row.image} name={row.name} />
      <span className="fr-main">
        <span className="fr-line">
          <span className="fr-name">{row.name}</span>
          {mine ? <span className="tag yours">you</span> : null}
          {row.health && row.kind === "monster" ? <span className={`tag health ${row.health}`}>{HEALTH_LABEL[row.health]}</span> : null}
          <span className="fr-stats">
            <HpText row={row} />
            <AcText row={row} />
          </span>
        </span>
        <span className="fr-chips-line">
          <RowHints row={row} />
          <Chips row={row} onEffect={onEffect} />
          {onAdd ? (
            <button type="button" className="fr-add" onClick={onAdd} title={`Put an effect on ${row.name}: a spell, a potion, a condition…`}>
              + Effect
            </button>
          ) : null}
          <Reaction row={row} started={started} change={onReaction} />
        </span>
        {children}
      </span>
    </li>
  );
}

/** Someone in the turn order, for what's done about an effect on them. */
export function holderOf(row: FightRow, state: CombatState | undefined): Holder {
  return { combatant: row.id, token: row.tokenId, character: state?.combatants.find((c) => c.id === row.id)?.characterId, name: row.name, monster: row.kind === "monster", owner: row.owner };
}

/** Who acts after the current turn, among those this viewer sees. */
export function nextUp(view: FightView): FightRow | undefined {
  return view.next ? view.rows.find((r) => r.id === view.next) : undefined;
}

/** On the player's own turn: over to the next, if the GM lets players do that. */
export function EndTurn({ view }: { view: FightView }) {
  const { player, showToast } = useApp();
  const { endTurn } = readRules(useScene().metadata);
  const [busy, setBusy] = useState(false);
  const current = view.started ? view.rows.find((r) => r.turn) : undefined;
  if (!endTurn || !current || !player.id || current.owner !== player.id) return null;
  return (
    <button
      type="button"
      className="primary small end-turn"
      disabled={busy}
      title={`${current.name} is done: the next in the turn order is up`}
      onClick={() => {
        setBusy(true);
        void endMyTurn({ combatant: current.id })
          .catch((err) => showToast((err as Error)?.message || String(err), "error"))
          .finally(() => setBusy(false));
      }}
    >
      End turn
    </button>
  );
}

/** The rows of the player's own characters. */
function ownRows(view: FightView, me?: string, characterTokens?: string[]): FightRow[] {
  return view.rows.filter((r) => (characterTokens ? !!r.tokenId && characterTokens.includes(r.tokenId) : !!me && r.owner === me));
}

export function FightHeadline({ view, me, mineTokens }: { view: FightView; me?: string; mineTokens?: string[] }): ReactNode {
  const current = view.rows.find((r) => r.turn);
  if (!view.started) {
    const own = ownRows(view, me, mineTokens);
    const rolled = own.filter((r) => r.init !== undefined);
    if (own.length && rolled.length === own.length) {
      return (
        <>
          <b>A fight is about to start.</b> {own.length === 1 ? `Your initiative: ${own[0].init}` : own.map((r) => `${r.name}: ${r.init}`).join(", ")}
        </>
      );
    }
    return <b>A fight is about to start. Roll initiative from your sheet.</b>;
  }
  const mine = !!me && current?.owner === me;
  return (
    <>
      <b>Round {view.round}</b>
      {current ? <> · {mine ? <b className="your-turn">Your turn ({current.name})</b> : `${current.name}'s turn`}</> : null}
    </>
  );
}

/** Players' turn order. */
export function PlayerFight() {
  const { player, showToast } = useApp();
  const { state, view, ready, loaded } = useFight();
  const creatures = useCreatures();
  const tell = (what: Promise<unknown>) => void what.catch((err) => showToast((err as Error)?.message || String(err), "error"));
  const [info, setInfo] = useState<{ row: string; effect: string }>();
  const [adding, setAdding] = useState<string>();
  const names = useMemo(() => new Map(view?.rows.map((r) => [r.id, r.name])), [view]);
  if (loaded && !ready) return <Empty>Open a scene to see its fight.</Empty>;
  if (!view || !state) return <Empty>No fight right now. When the GM starts one, the turn order shows up here, for everyone.</Empty>;
  const next = view.started ? nextUp(view) : undefined;
  const mineNext = !!next && next.owner === player.id && !next.turn;
  const row = info && view.rows.find((r) => r.id === info.row);
  const effect = row?.effects.find((e) => e.id === info!.effect);
  return (
    <div className="player-fight">
      <div className="pf-head">
        <div>
          <FightHeadline view={view} me={player.id} />
        </div>
        {mineNext ? <div className="pf-next">You're next ({next!.name})</div> : next && !next.turn ? <div className="muted small">Next: {next.name}</div> : null}
        <EndTurn view={view} />
      </div>
      <AskedOfOthers />
      {view.rows.length ? (
        <ol className="fr-list">
          {view.rows.map((r) => {
            const mine = !!player.id && r.owner === player.id;
            return (
              <PlayerRow
                key={r.id}
                row={r}
                me={player.id}
                started={view.started}
                onEffect={(id) => setInfo({ row: r.id, effect: id })}
                onAdd={mine ? () => setAdding(r.id) : undefined}
                onReaction={mine ? (used) => tell(noteReaction({ combatant: r.id }, used, player.role)) : undefined}
              >
                {mine ? <Todos state={state} only={r.id} names={names} /> : null}
              </PlayerRow>
            );
          })}
        </ol>
      ) : (
        <Empty>Nobody's in the turn order yet.</Empty>
      )}
      {row && effect ? <EffectInfo chip={effect} holder={holderOf(row, state)} fight={state} view={view} onClose={() => setInfo(undefined)} /> : null}
      {adding ? <EffectWindow creatures={creatures} targets={[adding]} onClose={() => setAdding(undefined)} /> : null}
    </div>
  );
}

/**
 * "Round 2 · Goblin 1's turn", over the sheet while there's a fight. Opens
 * the turn order, and rolls initiative while the character hasn't any.
 */
export function TurnBanner({ onOpen, characterId, onRoll }: { onOpen?: () => void; characterId?: string; onRoll?: (e: MouseEvent) => void }) {
  const { player, showToast } = useApp();
  const { items } = useScene();
  const { view } = useFight();
  if (!view || !view.rows.length) return null;
  const current = view.rows.find((r) => r.turn);
  const mine = view.started && !!current && current.owner === player.id;
  const next = view.started ? nextUp(view) : undefined;
  const mineNext = !mine && !!next && next.owner === player.id;
  // This sheet's character: does it still need to roll?
  const tokens = characterId ? items.filter((i) => readLink(i.metadata)?.characterId === characterId).map((i) => i.id) : undefined;
  const here = tokens ? view.rows.filter((r) => r.tokenId && tokens.includes(r.tokenId)) : [];
  const own = here.find((r) => r.owner === player.id);
  const toRoll = !!onRoll && (here.length ? here.some((r) => r.init === undefined) : !view.started && !!tokens?.length);
  return (
    <div className={`turn-banner ${mine ? "mine" : ""} ${mineNext ? "soon" : ""}`}>
      <button type="button" className="turn-banner-main" onClick={onOpen} disabled={!onOpen} title={onOpen ? "Open the turn order" : undefined}>
        <span>
          <FightHeadline view={view} me={player.id} mineTokens={here.length ? tokens : undefined} />
          {mineNext ? <span className="muted"> · you're next</span> : null}
        </span>
        {onOpen && !toRoll ? <span className="muted small">Turn order ›</span> : null}
      </button>
      {toRoll ? (
        <button type="button" className="primary small" onClick={onRoll}>
          Roll initiative
        </button>
      ) : null}
      {own && !toRoll ? (
        <Reaction
          row={own}
          started={view.started}
          change={(used) => void noteReaction({ combatant: own.id }, used, player.role).catch((err) => showToast((err as Error)?.message || String(err), "error"))}
        />
      ) : null}
      {mine ? <EndTurn view={view} /> : null}
    </div>
  );
}
