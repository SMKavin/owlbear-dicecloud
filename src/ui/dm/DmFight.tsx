/**
 * The DM's turn order: rounds and turns, everyone's HP at a glance, the
 * current monster's actions, conditions, effects and concentration. Players
 * see the same order (without monster numbers or hidden creatures) on their
 * own screens as soon as anything changes here.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { setTokensVisible } from "../../obr/conditionMarkers";
import OBR from "@owlbear-rodeo/sdk";
import { inOwlbear } from "../../obr/env";
import { CombatState, Effect, FightRow, FightView, effectTimeLeft, findCombatant } from "../../dm/combat";
import {
  ChangeResult,
  addNamed,
  addTokens,
  advanceTurn,
  backTurn,
  beginCombat,
  changeHp,
  endCombat,
  endEffect,
  extendEffect,
  fightersOnMap,
  moveInOrder,
  removeDown,
  removeFromCombat,
  renameCombatant,
  restoreCombat,
  rollInitiative,
  setCombatantInitiative,
  setEffectTargets,
  setEntryHidden,
  startEffect,
  stopConcentrating,
  toggleCondition,
  toggleSkip,
} from "../../dm/fightStore";
import { encounterToFight, revealEncounter } from "../../dm/encounters";
import { useApp } from "../context";
import { Empty, Menu, Spinner } from "../components";
import { Icon } from "../Icon";
import { useDmSettings, useEncounters, useFight, useFightLog, useScene, useSelection } from "./hooks";
import { EffectDialog, NewEffect } from "./EffectDialog";
import { InstanceSheet } from "./CombatSheet";
import { AcText, Chips, HpText, TokenPicture, nextUp } from "../TurnOrder";
import { LastRollCard } from "./TokenPopovers";
import { ConditionPicker } from "./ConditionPicker";
import { HEALTH_LABEL } from "../../dm/instances";
import { ROLL_SHARE_LABEL, RollShare, cardSharing } from "../../dm/tokens";
import { formulaCard } from "../../dm/rolls";
import { publishCard } from "../../obr/rollLog";
import { openPanel, openSheet } from "../panels";
import { readLink } from "../../obr/ids";
import { readJSON } from "../../storage";

/** "-7", "7" → 7 damage; "+5" → 5 healing. */
export function parseHpInput(text: string): { amount: number; kind: "damage" | "healing" } | undefined {
  const t = text.trim().replace(/−/g, "-");
  const m = /^([+-]?)\s*(\d+)$/.exec(t);
  if (!m) return undefined;
  const amount = Number(m[2]);
  if (!amount) return undefined;
  return { amount, kind: m[1] === "+" ? "healing" : "damage" };
}

async function focusToken(tokenId: string | undefined) {
  if (!inOwlbear || !tokenId) return;
  try {
    await OBR.player.select([tokenId]);
    const bounds = await OBR.scene.items.getItemBounds([tokenId]);
    const [vw, vh, scale] = await Promise.all([OBR.viewport.getWidth(), OBR.viewport.getHeight(), OBR.viewport.getScale()]);
    // Only move the view when the token is off screen
    const tl = await OBR.viewport.transformPoint(bounds.min);
    const br = await OBR.viewport.transformPoint(bounds.max);
    if (tl.x < 0 || tl.y < 0 || br.x > vw || br.y > vh) {
      const pos = await OBR.viewport.getPosition();
      const center = await OBR.viewport.transformPoint(bounds.center);
      await OBR.viewport.animateTo({
        position: {
          x: pos.x + vw / 2 - center.x,
          y: pos.y + vh / 2 - center.y,
        },
        scale,
      });
    }
  } catch {
    /* no scene */
  }
}

function InitCell({ row, onSet, onRoll }: { row: FightRow; onSet: (v: number | undefined) => void; onRoll: () => void }) {
  const [edit, setEdit] = useState(false);
  const [text, setText] = useState("");
  if (edit) {
    return (
      <input
        className="fr-init-input"
        autoFocus
        inputMode="numeric"
        value={text}
        aria-label={`Initiative for ${row.name}`}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => setEdit(false)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setEdit(false);
          if (e.key === "Enter") {
            const v = text.trim() === "" ? undefined : Number(text);
            if (v === undefined || Number.isFinite(v)) onSet(v);
            setEdit(false);
          }
        }}
      />
    );
  }
  return (
    <span className="fr-init-cell">
      <button
        type="button"
        className={`fr-init ${row.init === undefined ? "missing" : ""}`}
        title={row.init === undefined ? "No initiative yet. Click to type it in" : "Change initiative"}
        onClick={() => {
          setText(row.init === undefined ? "" : String(row.init));
          setEdit(true);
        }}
      >
        {row.init ?? "–"}
      </button>
      {row.init === undefined ? (
        <button
          type="button"
          className="fr-init-roll"
          title={row.kind === "character" ? `Roll initiative for ${row.name} (or they roll it on their sheet)` : `Roll initiative for ${row.name}`}
          aria-label={`Roll initiative for ${row.name}`}
          onClick={onRoll}
        >
          <Icon name="d20" size={14} />
        </button>
      ) : null}
    </span>
  );
}

function HpCell({ row, onApply }: { row: FightRow; onApply: (amount: number, kind: "damage" | "healing") => void }) {
  const [edit, setEdit] = useState(false);
  const [text, setText] = useState("");
  if (row.hp === undefined) return null;
  if (edit) {
    return (
      <input
        className="fr-hp-input"
        autoFocus
        placeholder="-7 / +5"
        value={text}
        aria-label={`Damage or heal ${row.name}`}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => setEdit(false)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setEdit(false);
          if (e.key === "Enter") {
            const p = parseHpInput(text);
            if (p) onApply(p.amount, p.kind);
            setEdit(false);
          }
        }}
      />
    );
  }
  return (
    <button
      type="button"
      className="fr-hp-btn"
      title="Damage (type 7 or -7) or heal (+5)"
      onClick={() => {
        setText("");
        setEdit(true);
      }}
    >
      <HpText row={row} />
    </button>
  );
}

function hpPct(row: FightRow): number | undefined {
  if (row.hp === undefined || !row.maxHp) return undefined;
  return Math.max(0, Math.min(100, Math.round((row.hp / row.maxHp) * 100)));
}

interface RowActions {
  run: <T>(fn: () => Promise<ChangeResult<T> | T | undefined>, ok?: string) => Promise<void>;
  openEffect: (opts: { targets?: string[]; source?: string; name?: string }) => void;
  openEffectInfo: (id: string) => void;
  openConcentration: (row: FightRow) => void;
  /** Out of the turn order, with a way back. */
  remove: (row: FightRow) => void;
}

function DmRow({ row, expanded, onExpand, act, first, last, fresh }: { row: FightRow; expanded: boolean; onExpand: () => void; act: RowActions; first: boolean; last: boolean; fresh: boolean }) {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(row.name);
  const shown = useRef<HTMLLIElement>(null);
  // Just added (from a token's menu, say): bring it into view
  useEffect(() => {
    if (fresh) shown.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [fresh]);
  const pct = hpPct(row);
  const revealToken = (visible: boolean) => {
    if (!row.tokenId) return;
    void act.run(
      async () => {
        await setTokensVisible([row.tokenId!], visible);
        return undefined;
      },
      visible ? `${row.name} is shown to players.` : `${row.name} is hidden from players.`,
    );
  };
  const showSheet = () => {
    if (row.kind === "monster") onExpand();
    else if (row.kind === "character" && row.tokenId && inOwlbear) {
      void OBR.scene.items.getItems([row.tokenId]).then(([token]) => {
        const link = token && readLink(token.metadata);
        if (link) void openSheet({ characterId: link.characterId, itemId: token.id, ownerId: link.ownerId });
      });
    }
  };
  return (
    <li
      className={`fr dm ${row.turn ? "turn" : ""} ${row.out ? "out" : ""} ${row.hidden ? "hidden" : ""} ${row.skip ? "skipped" : ""} ${expanded ? "expanded" : ""} ${fresh ? "fresh" : ""}`}
      aria-current={row.turn ? "step" : undefined}
      ref={shown}
    >
      <div className="fr-top">
        <span className="fr-marker" aria-hidden>
          {row.turn ? "▶" : ""}
        </span>
        <InitCell row={row} onSet={(v) => void act.run(() => setCombatantInitiative(row.id, v))} onRoll={() => void act.run(() => rollInitiative({ ids: [row.id] }))} />
        <button type="button" className="fr-pic-btn" title={row.tokenId ? "Select on the map" : undefined} onClick={() => void focusToken(row.tokenId)} disabled={!row.tokenId}>
          <TokenPicture src={row.image} name={row.name} />
        </button>
        <div className="fr-main">
          <div className="fr-line">
            {renaming ? (
              <input
                className="fr-rename"
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                onBlur={() => setRenaming(false)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setRenaming(false);
                  if (e.key === "Enter") {
                    if (name.trim()) void act.run(() => renameCombatant(row.id, name.trim()));
                    setRenaming(false);
                  }
                }}
                aria-label="Name"
              />
            ) : (
              <button
                type="button"
                className="fr-name"
                onClick={row.kind === "monster" ? onExpand : () => void focusToken(row.tokenId)}
                title={row.kind === "monster" ? "Show its actions" : "Select on the map"}
              >
                {row.name}
              </button>
            )}
            {row.hidden && !row.missing ? (
              <button
                type="button"
                className="tag hidden-tag"
                title="Players can't see it yet. Click to reveal it."
                onClick={() => (row.tokenId ? revealToken(true) : void act.run(() => setEntryHidden(row.id, false)))}
              >
                <Icon name="eye-off" size={12} /> hidden
              </button>
            ) : null}
            {row.missing ? <span className="tag warn">not on the map</span> : null}
            {row.skip ? <span className="tag">skipped</span> : null}
            {row.out ? <span className="tag health down">down</span> : row.health && row.health !== "unhurt" ? <span className={`tag health ${row.health}`}>{HEALTH_LABEL[row.health]}</span> : null}
            <span className="fr-stats">
              <HpCell row={row} onApply={(amount, kind) => void act.run(() => changeHp(row.id, amount, kind))} />
              <AcText row={row} />
            </span>
            <Menu label={<Icon name="more" size={16} />} align="right">
              {row.kind === "monster" ? (
                <button type="button" onClick={onExpand}>
                  {expanded ? "Hide its sheet" : "Show its sheet here"}
                </button>
              ) : null}
              {row.kind === "monster" && row.tokenId ? (
                <button type="button" onClick={() => void openPanel(`monster:${row.tokenId}`)}>
                  Pop out its sheet
                </button>
              ) : null}
              {row.kind === "character" ? (
                <button type="button" onClick={showSheet}>
                  Open their sheet
                </button>
              ) : null}
              <button type="button" onClick={() => act.openEffect({ targets: [row.id] })}>
                Put an effect on {row.name}…
              </button>
              <button type="button" onClick={() => act.openEffect({ source: row.id, name: row.concentration })}>
                {row.name} casts something…
              </button>
              <div className="menu-sep" />
              {!first ? (
                <button type="button" onClick={() => void act.run(() => moveInOrder(row.id, -1))}>
                  Move up
                </button>
              ) : null}
              {!last ? (
                <button type="button" onClick={() => void act.run(() => moveInOrder(row.id, 1))}>
                  Move down
                </button>
              ) : null}
              <button type="button" onClick={() => void act.run(() => toggleSkip(row.id))}>
                {row.skip ? "Stop skipping its turns" : "Skip its turns"}
              </button>
              {row.tokenId && !row.missing ? (
                <button type="button" onClick={() => revealToken(row.hidden)}>
                  {row.hidden ? "Show it to players" : "Hide it from players"}
                </button>
              ) : !row.tokenId ? (
                <button type="button" onClick={() => void act.run(() => setEntryHidden(row.id, !row.hidden))}>
                  {row.hidden ? "Show it to players" : "Hide it from players"}
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  setName(row.name);
                  setRenaming(true);
                }}
              >
                Rename in the turn order
              </button>
              <button type="button" className="danger-text" onClick={() => act.remove(row)}>
                Remove from the turn order
              </button>
            </Menu>
          </div>
          {pct !== undefined ? (
            <span className={`hp-bar thin ${row.health ?? ""}`} aria-hidden>
              <span style={{ width: `${pct}%` }} />
            </span>
          ) : null}
          <div className="fr-chips-line">
            <Chips
              row={row}
              onCondition={(c) => void act.run(() => toggleCondition(row.id, c, false), `${row.name} is no longer ${c}.`)}
              onEffect={(id) => act.openEffectInfo(id)}
              onConcentration={() => act.openConcentration(row)}
            />
            <ConditionPicker have={row.conditions} label="+ Condition" className="fr-add" onPick={(c) => void act.run(() => toggleCondition(row.id, c, true))} />
            <button type="button" className="fr-add" onClick={() => act.openEffect({ targets: [row.id] })} title={`Put an effect on ${row.name}: Bless, Haste, Hold Person…`}>
              + Effect
            </button>
          </div>
        </div>
      </div>
      {expanded && row.kind === "monster" && row.tokenId ? (
        <div className="fr-sheet">
          <InstanceSheet id={row.tokenId} compact />
          <div className="fr-sheet-foot">
            <button type="button" className="link-btn small" onClick={onExpand}>
              Hide
            </button>
            <button type="button" className="link-btn small" onClick={() => void openPanel(`monster:${row.tokenId}`)}>
              Pop out
            </button>
          </div>
        </div>
      ) : null}
    </li>
  );
}

function EffectInfo({ effect, state, selected, onClose, act }: { effect: Effect; state: CombatState; selected: string[]; onClose: () => void; act: RowActions }) {
  const nameOf = (id?: string) => (id ? findCombatant(state, id)?.name : undefined);
  const [targets, setTargets] = useState(effect.targets);
  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog effect-info" role="dialog" aria-label={effect.name}>
        <div className="dialog-head">
          <h2>
            {effect.concentration ? "◎ " : ""}
            {effect.name}
          </h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            <Icon name="close" size={16} />
          </button>
        </div>
        <div className="dialog-body">
          <p className="small">
            {effect.source ? (
              <>
                From <b>{nameOf(effect.source)}</b>
                {effect.concentration ? " (concentration)" : ""}.{" "}
              </>
            ) : null}
            {effectTimeLeft(effect).replace(/^./, (c) => c.toUpperCase())}
            {effect.turnsLeft !== undefined ? `, counted at the ${effect.when} of ${nameOf(effect.on ?? effect.source ?? effect.targets[0]) ?? "its"}'s turns` : ""}.
            {effect.secret ? " Only you see it." : ""}
          </p>
          {effect.note ? <p className="small muted">{effect.note}</p> : null}
          {effect.conditions.length ? <p className="small">Gives: {effect.conditions.join(", ")}</p> : null}
          <div className="ed-targets">
            {state.combatants.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`chip ${targets.includes(c.id) ? "on" : ""}`}
                aria-pressed={targets.includes(c.id)}
                onClick={() => setTargets((t) => (t.includes(c.id) ? t.filter((x) => x !== c.id) : [...t, c.id]))}
              >
                {c.name}
              </button>
            ))}
            {selected.length ? (
              <button type="button" className="link-btn small" onClick={() => setTargets([...new Set([...targets, ...selected])])}>
                + the selected tokens
              </button>
            ) : null}
          </div>
        </div>
        <div className="dialog-actions">
          <button
            type="button"
            className="danger"
            onClick={() => {
              void act.run(() => endEffect(effect.id), `${effect.name} ended.`);
              onClose();
            }}
          >
            End it
          </button>
          <span className="grow" />
          {effect.turnsLeft !== undefined && effect.turnsLeft > 1 ? (
            <button type="button" onClick={() => void act.run(() => extendEffect(effect.id, -1))}>
              −1 round
            </button>
          ) : null}
          <button type="button" onClick={() => void act.run(() => extendEffect(effect.id, 1))}>
            +1 round
          </button>
          {!targets.length ? (
            <span className="small warn-text">Choose who it's on, or end it.</span>
          ) : targets.join() !== effect.targets.join() ? (
            <button
              type="button"
              className="primary"
              onClick={() => {
                void act.run(() => setEffectTargets(effect.id, targets));
                onClose();
              }}
            >
              Save targets
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function ConcentrationInfo({ row, effects, onClose, act }: { row: FightRow; effects: Effect[]; onClose: () => void; act: RowActions }) {
  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-label="Concentration">
        <div className="dialog-head">
          <h2>◎ {row.concentration}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            <Icon name="close" size={16} />
          </button>
        </div>
        <div className="dialog-body">
          <p className="small">
            {row.name} is concentrating on {row.concentration}.
            {effects.length ? ` Stopping ends ${effects.map((e) => e.name).join(", ")} on everyone it's on.` : " No effect in the turn order needs it yet."}
            {row.kind === "character" ? " Their sheet drops it too." : ""}
          </p>
        </div>
        <div className="dialog-actions">
          <button
            type="button"
            className="danger"
            onClick={() => {
              void act.run(() => stopConcentrating({ combatant: row.id }), `${row.name} stopped concentrating.`);
              onClose();
            }}
          >
            Stop concentrating
          </button>
          <span className="grow" />
          {!effects.length ? (
            <button
              type="button"
              className="primary"
              onClick={() => {
                act.openEffect({ source: row.id, name: row.concentration });
                onClose();
              }}
            >
              Add it as an effect…
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function FightLog({ fightId }: { fightId: string }) {
  const log = useFightLog(fightId);
  if (!log.length) return null;
  return (
    <details className="fight-log">
      <summary className="small muted">Fight log ({log.length})</summary>
      <ol>
        {[...log].reverse().map((e, i) => (
          <li key={i} className="small">
            <span className="muted">R{e.round}</span> {e.text}
          </li>
        ))}
      </ol>
    </details>
  );
}

function RollBox() {
  const app = useApp();
  const [settings, saveSettings] = useDmSettings();
  const [formula, setFormula] = useState("");
  return (
    <form
      className="dm-roll"
      onSubmit={(e) => {
        e.preventDefault();
        const f = formula.trim();
        if (!f) return;
        const card = formulaCard(
          {
            inst: { id: "dm", name: "DM" },
            player: app.player,
            ...cardSharing(settings.rollVisibility),
          },
          f,
        );
        if (!card) {
          app.showToast(`Couldn't roll “${f}”. Try something like 2d6 + 3 or 1d20.`, "error");
          return;
        }
        app.showCard(card);
        void publishCard(card, app.player);
        setFormula("");
      }}
    >
      <Icon name="d20" size={16} />
      <input value={formula} onChange={(e) => setFormula(e.target.value)} placeholder="Roll: 1d20+5, 8d6…" aria-label="Roll dice" />
      <select
        value={settings.rollVisibility}
        onChange={(e) =>
          saveSettings({
            ...settings,
            rollVisibility: e.target.value as RollShare,
          })
        }
        aria-label="Who sees your rolls"
        title="Who sees your rolls (monsters, initiative, custom rolls), and how much of them"
      >
        {(Object.keys(ROLL_SHARE_LABEL) as RollShare[]).map((k) => (
          <option key={k} value={k}>
            {ROLL_SHARE_LABEL[k]}
          </option>
        ))}
      </select>
    </form>
  );
}

function AddBar({ state, compact, act }: { state?: CombatState; compact?: boolean; act: RowActions }) {
  const scene = useScene();
  const selection = useSelection();
  const { encounters } = useEncounters();
  const [other, setOther] = useState(false);
  const [otherName, setOtherName] = useState("Lair actions");
  const [otherInit, setOtherInit] = useState("20");
  const inFight = new Set(state?.combatants.map((c) => c.tokenId).filter(Boolean));
  const selectedTokens = scene.items.filter((i) => selection.includes(i.id) && (i.layer === "CHARACTER" || i.layer === "MOUNT") && !inFight.has(i.id));
  const waiting = encounters.filter((e) => e.members.length && e.members.some((m) => !inFight.has(m.id)));
  const addParty = async () => {
    const items = await fightersOnMap({ characters: true });
    const fresh = items.filter((i) => !inFight.has(i.id));
    if (!fresh.length) throw new Error(items.length ? "The party is already in the turn order." : "No character tokens on the map yet: link a token to a character first.");
    return addTokens(fresh.map((i) => i.id));
  };
  return (
    <div className={`fight-add ${compact ? "compact" : ""}`}>
      <button
        type="button"
        disabled={!selectedTokens.length}
        onClick={() =>
          void act.run(() =>
            addTokens(
              selectedTokens.map((t) => t.id),
              { roll: true },
            ),
          )
        }
        title="Add the tokens selected on the map (their initiative is rolled)"
      >
        <Icon name="plus" size={14} /> Selected
        {selectedTokens.length ? ` (${selectedTokens.length})` : ""}
      </button>
      <button type="button" onClick={() => void act.run(addParty)} title="Every character token on the map">
        <Icon name="public" size={14} /> Party
      </button>
      {waiting.length ? (
        <select
          value=""
          onChange={(e) => {
            const id = e.target.value;
            if (!id) return;
            const enc = waiting.find((x) => x.enc.id === id);
            void act.run(
              async () => {
                const n = await encounterToFight(id);
                if (!n) throw new Error("Its tokens are already in the fight.");
                return undefined;
              },
              `${enc?.enc.name ?? "The encounter"} joined the fight.${enc && enc.hidden ? " It's still hidden from players: reveal it when they see it." : ""}`,
            );
          }}
          aria-label="Add an encounter"
        >
          <option value="">+ Encounter…</option>
          {waiting.map((e) => (
            <option key={e.enc.id} value={e.enc.id}>
              {e.enc.name} ({e.members.length}
              {e.hidden ? `, ${e.hidden === e.members.length ? "hidden" : `${e.hidden} hidden`}` : ""})
            </option>
          ))}
        </select>
      ) : null}
      <button type="button" onClick={() => setOther((v) => !v)} aria-expanded={other} title="A lair action, a trap, a timer…">
        <Icon name="plus" size={14} /> Other
      </button>
      <button type="button" onClick={() => act.openEffect({})} title="Bless, Hold Person, Hex…">
        <Icon name="sparkle" size={14} /> Effect
      </button>
      {other ? (
        <form
          className="fight-other"
          onSubmit={(e) => {
            e.preventDefault();
            const n = Number(otherInit);
            void act.run(() => addNamed(otherName, otherInit.trim() === "" || !Number.isFinite(n) ? undefined : n, true));
            setOther(false);
          }}
        >
          <input value={otherName} onChange={(e) => setOtherName(e.target.value)} aria-label="Name" />
          <input className="fight-other-init" inputMode="numeric" value={otherInit} onChange={(e) => setOtherInit(e.target.value)} aria-label="Initiative" title="Initiative (lair actions go on 20)" />
          <button type="submit" className="primary">
            Add
          </button>
          <span className="muted small">Hidden from players until you show it.</span>
        </form>
      ) : null}
    </div>
  );
}

export function DmFight({ compact }: { compact?: boolean }) {
  const app = useApp();
  const { state, view, ready, loaded } = useFight("GM");
  const selection = useSelection();
  const [expanded, setExpanded] = useState<string>();
  const [effectDialog, setEffectDialog] = useState<{
    targets?: string[];
    source?: string;
    name?: string;
  }>();
  const [effectInfo, setEffectInfo] = useState<string>();
  const [concRow, setConcRow] = useState<FightRow>();
  const [notices, setNotices] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const lastTurn = useRef<string>();

  // A new turn: the current monster's sheet opens, last turn's notes go
  useEffect(() => {
    const key = view?.started ? `${view.round}:${view.turn}` : undefined;
    if (key === lastTurn.current) return;
    lastTurn.current = key;
    const current = view?.rows.find((r) => r.turn);
    setExpanded(current?.kind === "monster" && !compact ? current.id : undefined);
  }, [view, compact]);

  const run = <T,>(fn: () => Promise<ChangeResult<T> | T | undefined>, ok?: string): Promise<void> => {
    setBusy(true);
    return fn()
      .then((r) => {
        const n = r && typeof r === "object" && "notices" in (r as object) ? (r as ChangeResult<T>).notices : [];
        if (n.length) setNotices((list) => [...n, ...list].slice(0, 6));
        if (ok) app.showToast(ok);
      })
      .catch((err) => app.showToast((err as Error)?.message || String(err), "error"))
      .finally(() => setBusy(false));
  };

  const selectedCombatants = useMemo(() => (state ? state.combatants.filter((c) => c.tokenId && selection.includes(c.tokenId)).map((c) => c.id) : []), [state, selection]);
  const act: RowActions = {
    run,
    openEffect: (o) =>
      setEffectDialog({
        targets: o.targets ?? (o.source ? [] : selectedCombatants.length || state?.combatants.length !== 1 ? selectedCombatants : [state.combatants[0].id]),
        source: o.source,
        name: o.name,
      }),
    openEffectInfo: (id) => setEffectInfo(id),
    openConcentration: (row) => setConcRow(row),
    remove: (row) =>
      void run(async () => {
        const r = await removeFromCombat(row.id);
        if (r?.result.removed.length) {
          app.showToast(`${row.name} left the turn order.`, "info", { label: "Undo", run: () => restoreCombat(r.result.before), done: `${row.name} is back in the turn order.` });
        }
        return r;
      }),
  };
  const fresh = useFreshRows(view);

  const next = () => {
    setNotices([]);
    void run(() => (state?.started ? advanceTurn() : beginCombat()));
  };
  const back = () => void run(() => backTurn());
  const end = () => {
    void run(async () => {
      const before = await endCombat();
      if (before) {
        app.showToast("The fight is over.", "info", {
          label: "Undo",
          run: () => restoreCombat(before),
          done: "The fight goes on.",
        });
      }
      return undefined;
    });
  };

  // Keys: N next turn, B back (when not typing)
  const keys = useRef({ next, back });
  keys.current = { next, back };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, [contenteditable=true]") || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "n" || e.key === "N") keys.current.next();
      if (e.key === "b" || e.key === "B") keys.current.back();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!loaded) return <Spinner />;
  if (!inOwlbear) return <Empty>Open this in Owlbear Rodeo to run a fight.</Empty>;
  if (!ready) return <Empty>Open a scene to run a fight on it.</Empty>;

  const missingInit = state ? state.combatants.filter((c) => c.kind !== "character" && c.initiative === undefined).length : 0;
  const down = view ? view.rows.filter((r) => r.out).length : 0;
  const waitingFor = view ? view.rows.filter((r) => r.kind === "character" && r.init === undefined) : [];
  const current = view?.rows.find((r) => r.turn);
  const upNext = view?.started ? nextUp(view) : undefined;
  const info = effectInfo ? state?.effects.find((e) => e.id === effectInfo) : undefined;

  return (
    <div className={`dm-fight ${compact ? "compact" : ""}`}>
      {!state || !view ? (
        <div className="fight-empty">
          <p className="lead">No fight on this scene.</p>
          <p className="hint">
            Add who's fighting below: the tokens you've selected, the whole party, or an encounter you've set up. Monsters' initiative is rolled for you; players roll theirs from their sheets.
          </p>
          <AddBar act={act} compact={compact} />
        </div>
      ) : (
        <>
          <div className="fight-head">
            <div className="fight-status">
              {view.started ? (
                <>
                  <span className="fight-round">Round {view.round}</span>
                  <span className="fight-turn">
                    {current ? `${current.name}'s turn` : <span className="muted small">Nobody can act: everyone is down or skipped</span>}
                    {upNext && upNext.id !== current?.id ? <span className="muted small"> · next: {upNext.name}</span> : null}
                  </span>
                </>
              ) : (
                <>
                  <span className="fight-round">Not started</span>
                  <span className="fight-turn muted small">
                    {view.rows.length} in the order
                    {view.hiddenCount ? ` · ${view.hiddenCount} hidden from players` : ""}
                  </span>
                </>
              )}
            </div>
            <div className="fight-buttons">
              {view.started ? (
                <button type="button" className="icon-btn" title="Back a turn (B)" aria-label="Back a turn" onClick={back} disabled={busy}>
                  <Icon name="prev" />
                </button>
              ) : missingInit ? (
                <button type="button" onClick={() => void run(() => rollInitiative())} title="Roll for monsters and others without initiative">
                  Roll initiative ({missingInit})
                </button>
              ) : null}
              <button
                type="button"
                className="primary fight-next"
                onClick={next}
                disabled={busy || !view.rows.length}
                title={view.started ? "Next turn (N)" : "Start the fight at the top of the order"}
              >
                {view.started ? "Next turn" : "Start fight"} <Icon name="next" size={16} />
              </button>
              <Menu label={<Icon name="more" size={18} />} align="right">
                <button type="button" onClick={() => void run(() => rollInitiative({ reroll: true }))}>
                  Re-roll monsters' initiative
                </button>
                {missingInit ? (
                  <button type="button" onClick={() => void run(() => rollInitiative())}>
                    Roll missing initiative ({missingInit})
                  </button>
                ) : null}
                <button type="button" onClick={() => void openPanel("fight")}>
                  Pop out the turn order
                </button>
                {down ? (
                  <button
                    type="button"
                    onClick={() =>
                      void run(async () => {
                        const r = await removeDown();
                        if (r) app.showToast(`${r.result.removed.join(", ")} left the turn order.`, "info", { label: "Undo", run: () => restoreCombat(r.result.before) });
                        return r;
                      })
                    }
                  >
                    Take out {down === 1 ? "the monster that's down" : `the ${down} monsters that are down`}
                  </button>
                ) : null}
                <div className="menu-sep" />
                <button type="button" className="danger-text" onClick={end}>
                  End the fight
                </button>
              </Menu>
            </div>
          </div>
          <RevealAll view={view} />
          {waitingFor.length ? (
            <div className="reveal-bar">
              <Icon name="hourglass" size={14} />
              <span className="small">
                No initiative yet: {waitingFor.map((r) => r.name).join(", ")}. {waitingFor.length === 1 ? "They roll it" : "They each roll it"} with INIT on their sheet, or you can roll it here.
              </span>
              <button type="button" className="primary small" onClick={() => void run(() => rollInitiative({ ids: waitingFor.map((r) => r.id) }))}>
                Roll it
              </button>
            </div>
          ) : null}
          {notices.length ? (
            <div className="fight-notices">
              {notices.map((n, i) => (
                <div key={i} className="fight-notice small">
                  <span>{n}</span>
                  <button type="button" className="chip-x" aria-label="Dismiss" onClick={() => setNotices((l) => l.filter((_, k) => k !== i))}>
                    ×
                  </button>
                </div>
              ))}
            </div>
          ) : null}
          {view.rows.length ? (
            <ol className="fr-list">
              {view.rows.map((r, i) => (
                <DmRow
                  key={r.id}
                  row={r}
                  expanded={expanded === r.id}
                  onExpand={() => setExpanded((x) => (x === r.id ? undefined : r.id))}
                  act={act}
                  first={i === 0}
                  last={i === view.rows.length - 1}
                  fresh={fresh.has(r.id)}
                />
              ))}
            </ol>
          ) : (
            <Empty>Nobody's in the turn order yet.</Empty>
          )}
          <AddBar state={state} act={act} compact={compact} />
          {state.effects.length ? (
            <section className="fight-effects">
              <h3 className="small muted">Effects</h3>
              <ul>
                {state.effects.map((e) => {
                  const from = e.source ? findCombatant(state, e.source)?.name : undefined;
                  const on = e.targets.map((t) => findCombatant(state, t)?.name).filter(Boolean);
                  return (
                    <li key={e.id}>
                      <button type="button" className="fe-row" onClick={() => setEffectInfo(e.id)}>
                        <span className="fe-name">
                          {e.concentration ? "◎ " : ""}
                          {e.name}
                          {e.secret ? <span className="tag">secret</span> : null}
                        </span>
                        <span className="fe-who muted small">
                          {on.length ? `on ${on.join(", ")}` : <span className="warn-text">on nobody: click to choose</span>}
                          {from ? ` · from ${from}` : ""}
                        </span>
                        <span className="fe-left small">{e.turnsLeft === undefined ? "∞" : `${e.turnsLeft} rd`}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
          <FightLog fightId={state.id} />
        </>
      )}
      <RollBox />
      <LastRollCard />
      {effectDialog && state ? (
        <EffectDialog
          combatants={state.combatants.map((c) => ({
            ...c,
            concentration: view?.rows.find((r) => r.id === c.id)?.concentration,
          }))}
          targets={effectDialog.targets ?? []}
          source={effectDialog.source}
          name={effectDialog.name}
          selectedTargets={selectedCombatants}
          onAdd={(e: NewEffect) => run(() => startEffect(e), `${e.name} added.`)}
          onClose={() => setEffectDialog(undefined)}
        />
      ) : effectDialog && !state ? (
        <div className="dialog-backdrop" onMouseDown={() => setEffectDialog(undefined)}>
          <div className="dialog">
            <div className="dialog-body">
              <p>Start a fight first: effects count down with its turns.</p>
            </div>
          </div>
        </div>
      ) : null}
      {info && state ? <EffectInfo effect={info} state={state} selected={selectedCombatants} onClose={() => setEffectInfo(undefined)} act={act} /> : null}
      {concRow && state ? <ConcentrationInfo row={concRow} effects={state.effects.filter((e) => e.concentration && e.source === concRow.id)} onClose={() => setConcRow(undefined)} act={act} /> : null}
    </div>
  );
}

/** Rows added a moment ago, here or from a token's menu, to point them out. */
function useFreshRows(view: FightView | undefined): Set<string> {
  const known = useRef<{ fight: string; ids: Set<string> }>();
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const ids = view?.rows.map((r) => r.id).join();
  useEffect(() => {
    if (!view) {
      known.current = undefined;
      return;
    }
    const now = new Set(view.rows.map((r) => r.id));
    const before = known.current?.fight === view.id ? known.current.ids : undefined;
    known.current = { fight: view.id, ids: now };
    // Opened by adding a token: that one is new, though everything is new to this page
    const added = readJSON<{ ids: string[]; at: number } | null>("fight.added", null);
    const just = added && Date.now() - added.at < 6000 ? added.ids : [];
    const next = [...now].filter((id) => (before ? !before.has(id) : just.includes(id)));
    if (!next.length) return;
    setFresh(new Set(next));
    const timer = setTimeout(() => setFresh(new Set()), 2600);
    return () => clearTimeout(timer);
    // Only when someone comes or goes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view?.id, ids]);
  return fresh;
}

/** While hidden combatants are in the fight, a one-click way to reveal them. */
function RevealAll({ view }: { view: FightView }) {
  const app = useApp();
  const { encounters } = useEncounters();
  const [settings] = useDmSettings();
  const hidden = view.rows.filter((r) => r.hidden && r.tokenId && !r.missing);
  if (!hidden.length) return null;
  // Group by encounter, so "Reveal the goblins" is one click
  const ids = new Set(hidden.map((r) => r.tokenId!));
  const groups = encounters.filter((e) => e.members.some((m) => ids.has(m.id) && !m.visible));
  return (
    <div className="reveal-bar">
      <Icon name="eye-off" size={14} />
      <span className="small">
        {hidden.length} in the fight {hidden.length === 1 ? "is" : "are"} hidden from players.
      </span>
      {groups.length === 1 ? (
        <button
          type="button"
          className="primary small"
          onClick={() =>
            void revealEncounter(groups[0].enc.id, true, { location: settings.revealLocation })
              .then(() => app.showToast(`${groups[0].enc.name} revealed.`))
              .catch((err) => app.showToast(String(err), "error"))
          }
        >
          Reveal {groups[0].enc.name}
        </button>
      ) : null}
      <button
        type="button"
        className={groups.length === 1 ? "small" : "primary small"}
        onClick={() =>
          void setTokensVisible(
            hidden.map((r) => r.tokenId!),
            true,
          )
            .then(() => app.showToast("Revealed."))
            .catch((err) => app.showToast(String(err), "error"))
        }
      >
        Reveal all
      </button>
    </div>
  );
}
