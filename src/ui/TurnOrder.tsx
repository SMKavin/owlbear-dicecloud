/**
 * The turn order as players see it: the whole fight, with rounds, whose
 * turn it is, pictures, conditions and effects. Monsters show how hurt they
 * look, never their numbers; ones the GM hasn't revealed aren't listed.
 */
import type { MouseEvent, ReactNode } from "react";
import { useApp } from "./context";
import { useFight } from "./dm/hooks";
import { useScene } from "./sceneStore";
import { readLink } from "../obr/ids";
import { HEALTH_LABEL } from "../dm/instances";
import type { FightEffectChip, FightRow, FightView } from "../dm/combat";
import { conditionLabel } from "../dm/conditionNames";
import { Empty } from "./components";

export function TokenPicture({ src, name, size = 34 }: { src?: string; name: string; size?: number }) {
  if (src) return <img className="fr-pic" src={src} alt="" width={size} height={size} draggable={false} />;
  return (
    <span className="fr-pic fr-pic-empty" style={{ width: size, height: size }} aria-hidden>
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** An effect in a sentence: "Bless (from Ann): 3 rounds left. Adds 1d4…" */
export function effectTitle(e: FightEffectChip): string {
  return `${e.name}${e.from ? ` (from ${e.from})` : ""}${e.left !== undefined ? `: ${e.left} round${e.left === 1 ? "" : "s"} left` : ""}.${e.note ? ` ${e.note}` : ""}${e.secret ? " Only you see it." : ""}`;
}

export function Chips({ row, onCondition, onEffect, onConcentration }: { row: FightRow; onCondition?: (c: string) => void; onEffect?: (id: string) => void; onConcentration?: () => void }) {
  const effects = row.effects.filter((e) => !e.source);
  if (!row.conditions.length && !effects.length && !row.concentration) return null;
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
      {effects.map((e) => {
        const label = (
          <>
            {e.name}
            {e.left !== undefined ? <span className="fr-left"> {e.left}</span> : null}
          </>
        );
        const title = effectTitle(e);
        return onEffect ? (
          <button key={e.id} type="button" className={`chip effect small ${e.secret ? "secret" : ""}`} title={title} onClick={() => onEffect(e.id)}>
            {label}
          </button>
        ) : (
          <span key={e.id} className="chip effect small" title={title}>
            {label}
          </span>
        );
      })}
      {row.concentration ? (
        onConcentration ? (
          <button type="button" className="chip concentration small" title={`Concentrating on ${row.concentration}. Click for options.`} onClick={onConcentration}>
            ◎ {row.concentration}
          </button>
        ) : (
          <span className="chip concentration small" title={`Concentrating on ${row.concentration}`}>
            ◎ {row.concentration}
          </span>
        )
      ) : null}
    </span>
  );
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

function PlayerRow({ row, me }: { row: FightRow; me?: string }) {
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
        <Chips row={row} />
      </span>
    </li>
  );
}

/** Who acts after the current turn, among those this viewer sees. */
export function nextUp(view: FightView): FightRow | undefined {
  return view.next ? view.rows.find((r) => r.id === view.next) : undefined;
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
  const { player } = useApp();
  const { view, ready, loaded } = useFight();
  if (loaded && !ready) return <Empty>Open a scene to see its fight.</Empty>;
  if (!view) return <Empty>No fight right now. When the GM starts one, the turn order shows up here, for everyone.</Empty>;
  const next = view.started ? nextUp(view) : undefined;
  const mineNext = !!next && next.owner === player.id && !next.turn;
  return (
    <div className="player-fight">
      <div className="pf-head">
        <div>
          <FightHeadline view={view} me={player.id} />
        </div>
        {mineNext ? <div className="pf-next">You're next ({next!.name})</div> : next && !next.turn ? <div className="muted small">Next: {next.name}</div> : null}
      </div>
      {view.rows.length ? (
        <ol className="fr-list">
          {view.rows.map((r) => (
            <PlayerRow key={r.id} row={r} me={player.id} />
          ))}
        </ol>
      ) : (
        <Empty>Nobody's in the turn order yet.</Empty>
      )}
    </div>
  );
}

/**
 * "Round 2 · Goblin 1's turn", over the sheet while there's a fight. Opens
 * the turn order, and rolls initiative while the character hasn't any.
 */
export function TurnBanner({ onOpen, characterId, onRoll }: { onOpen?: () => void; characterId?: string; onRoll?: (e: MouseEvent) => void }) {
  const { player } = useApp();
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
    </div>
  );
}
