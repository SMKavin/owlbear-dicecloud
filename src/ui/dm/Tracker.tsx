/**
 * The DM's turn order: initiative, turns and rounds, HP at a glance, effects
 * and concentration. Players see their own view of it (CombatOrder).
 */
import { useEffect, useState } from "react";
import OBR from "@owlbear-rodeo/sdk";
import { inOwlbear } from "../../obr/env";
import { CONDITIONS } from "../../dm/monster";
import { HEALTH_LABEL, healthTier } from "../../dm/instances";
import { CombatState, effectTimeLeft, findCombatant } from "../../dm/combat";
import {
  ChangeResult,
  CombatRow,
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
  publish,
  removeFromCombat,
  restoreCombat,
  rollInitiative,
  setCombatantInitiative,
  setConcentrationOf,
  setConditionsOf,
  startEffect,
  stopConcentrating,
  toggleSkip,
  tokenImage,
} from "../../dm/combatStore";
import { useApp } from "../context";
import { Empty, IconButton, Menu, Spinner } from "../components";
import { Icon } from "../Icon";
import { useCombat, useDmSettings } from "./hooks";
import { EffectDialog, NewEffect } from "./EffectDialog";
import { InstanceSheet } from "./CombatSheet";


function cap(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** "-7", "7" → 7 damage; "+5" → 5 healing. */
export function parseHpInput(text: string): { amount: number; kind: "damage" | "healing" } | undefined {
  const t = text.trim().replace(/−/g, "-");
  const m = /^([+-]?)\s*(\d+)$/.exec(t);
  if (!m) return undefined;
  const amount = Number(m[2]);
  if (!amount) return undefined;
  return { amount, kind: m[1] === "+" ? "healing" : "damage" };
}

function selectToken(tokenId: string | undefined) {
  if (inOwlbear && tokenId) void OBR.player.select([tokenId]).catch(() => undefined);
}

function InitCell({ row, onSet }: { row: CombatRow; onSet: (v: number | undefined) => void }) {
  const [edit, setEdit] = useState(false);
  const [text, setText] = useState("");
  if (edit) {
    return (
      <input
        className="ct-init-input"
        autoFocus
        inputMode="numeric"
        value={text}
        aria-label={`Initiative for ${row.c.name}`}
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
    <button
      type="button"
      className="ct-init"
      title="Change initiative"
      onClick={() => {
        setText(row.c.initiative === undefined ? "" : String(row.c.initiative));
        setEdit(true);
      }}
    >
      {row.c.initiative ?? "–"}
    </button>
  );
}

function HpCell({ row, onApply }: { row: CombatRow; onApply: (amount: number, kind: "damage" | "healing") => void }) {
  const [edit, setEdit] = useState(false);
  const [text, setText] = useState("");
  if (row.hp === undefined) return <span className="ct-hp muted">–</span>;
  const tier = row.maxHp ? healthTier({ hp: row.hp, maxHp: row.maxHp }) : "unhurt";
  if (edit) {
    return (
      <input
        className="ct-hp-input"
        autoFocus
        placeholder="-7 / +5"
        value={text}
        aria-label={`Damage or heal ${row.c.name}`}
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
      className={`ct-hp ${tier}`}
      title="Damage (-7) or heal (+5)"
      onClick={() => {
        setText("");
        setEdit(true);
      }}
    >
      {row.hp}
      {row.maxHp ? <span className="muted">/{row.maxHp}</span> : null}
      {row.tempHp ? <span className="cs-temp"> +{row.tempHp}</span> : null}
    </button>
  );
}

function Chips({ row, state, onOpen }: { row: CombatRow; state: CombatState; onOpen: () => void }) {
  const effects = state.effects.filter((e) => e.targets.includes(row.c.id));
  if (!row.conditions.length && !effects.length && !row.concentration) return null;
  return (
    <span className="ct-chips" onClick={onOpen}>
      {row.conditions.map((c) => (
        <span key={c} className="chip condition on small">
          {cap(c)}
        </span>
      ))}
      {effects.map((e) => (
        <span key={e.id} className={`chip effect small ${e.secret ? "secret" : ""}`} title={`${e.name}: ${effectTimeLeft(e)}${e.note ? ` — ${e.note}` : ""}`}>
          {e.name}
          {e.turnsLeft !== undefined ? ` ${e.turnsLeft}` : ""}
        </span>
      ))}
      {row.concentration ? (
        <span className="chip concentration small" title={`Concentrating on ${row.concentration}`}>
          ◆ {row.concentration}
        </span>
      ) : null}
    </span>
  );
}

function Row({
  row,
  state,
  turn,
  onOpen,
  run,
}: {
  row: CombatRow;
  state: CombatState;
  turn: boolean;
  onOpen: () => void;
  run: (fn: () => Promise<unknown>) => void;
}) {
  const c = row.c;
  const img = tokenImage(row.token);
  return (
    <li className={`ct-row ${turn ? "turn" : ""} ${row.out ? "out" : ""} ${c.skip ? "skipped" : ""} ${row.missing ? "missing" : ""}`} aria-current={turn ? "step" : undefined}>
      <span className="ct-marker" aria-hidden>
        {turn ? "▶" : ""}
      </span>
      <InitCell row={row} onSet={(v) => run(() => setCombatantInitiative(c.id, v))} />
      <button type="button" className="ct-token" title={row.token ? "Select its token" : "No token on this map"} disabled={!row.token} onClick={() => selectToken(c.tokenId)}>
        {img ? <img src={img} alt="" /> : <span className="ct-token-blank">{c.name.slice(0, 1)}</span>}
      </button>
      <span className="ct-main">
        <button type="button" className="ct-name" onClick={onOpen}>
          {c.name}
          {row.hidden && c.tokenId ? (
            <span className="tag" title="Players can't see it">
              hidden
            </span>
          ) : null}
          {!c.tokenId ? (
            <span className="tag" title="Only you see it">
              {c.kind === "monster" ? "not revealed" : "yours"}
            </span>
          ) : null}
          {row.missing ? <span className="tag">not on map</span> : null}
          {c.skip ? <span className="tag">skipped</span> : null}
          {row.out ? <span className="tag">down</span> : null}
        </button>
        <Chips row={row} state={state} onOpen={onOpen} />
      </span>
      <span className="ct-ac" title="Armor Class">
        {row.ac ?? ""}
      </span>
      <HpCell row={row} onApply={(amount, kind) => run(() => changeHp(c.id, amount, kind))} />
      <span className="ct-move">
        <button type="button" title="Move up" aria-label={`Move ${c.name} up`} onClick={() => run(() => moveInOrder(c.id, -1))}>
          ▲
        </button>
        <button type="button" title="Move down" aria-label={`Move ${c.name} down`} onClick={() => run(() => moveInOrder(c.id, 1))}>
          ▼
        </button>
      </span>
    </li>
  );
}

/** One combatant up close: initiative, HP, conditions, effects, and a monster's sheet. */
function Detail({ row, state, run, onBack, onEffect }: { row: CombatRow; state: CombatState; run: (fn: () => Promise<unknown>) => void; onBack: () => void; onEffect: (targets: string[], source?: string) => void }) {
  const c = row.c;
  const [hpText, setHpText] = useState("");
  const [concDraft, setConcDraft] = useState("");
  const on = state.effects.filter((e) => e.targets.includes(c.id));
  const from = state.effects.filter((e) => e.source === c.id && !e.targets.includes(c.id));
  const apply = (kind: "damage" | "healing") => {
    const n = Number(hpText);
    if (!Number.isFinite(n) || n <= 0) return;
    run(() => changeHp(c.id, n, kind));
    setHpText("");
  };
  const effectLine = (e: (typeof state.effects)[number]) => (
    <li key={e.id} className="ct-effect">
      <span className="ct-effect-name">
        <b>{e.name}</b>
        {e.concentration ? <span className="tag">concentration</span> : null}
        {e.secret ? <span className="tag">only you</span> : null}
        <span className="muted small">
          {" "}
          {effectTimeLeft(e)}
          {e.source && e.source !== c.id ? ` · from ${findCombatant(state, e.source)?.name ?? "?"}` : ""}
          {e.targets.length > 1 || e.targets[0] !== c.id ? ` · on ${e.targets.map((t) => findCombatant(state, t)?.name).filter(Boolean).join(", ")}` : ""}
        </span>
        {e.conditions.length ? <span className="muted small"> · {e.conditions.map(cap).join(", ")}</span> : null}
        {e.note ? <span className="small"> — {e.note}</span> : null}
      </span>
      <span className="row gap">
        <button type="button" className="ghost small" title="One more round" onClick={() => run(() => extendEffect(e.id, 1))}>
          +1
        </button>
        {e.turnsLeft !== undefined && e.turnsLeft > 1 ? (
          <button type="button" className="ghost small" title="One round less" onClick={() => run(() => extendEffect(e.id, -1))}>
            −1
          </button>
        ) : null}
        <button type="button" className="ghost small danger-text" onClick={() => run(() => endEffect(e.id))}>
          End
        </button>
      </span>
    </li>
  );
  return (
    <div className="dm-page ct-detail">
      <div className="dm-page-head">
        <button type="button" className="link-btn" onClick={onBack}>
          ← Turn order
        </button>
        <span className="row gap">
          {row.token ? (
            <button type="button" className="ghost small" onClick={() => selectToken(c.tokenId)}>
              Find on map
            </button>
          ) : null}
          <button type="button" className="ghost small danger-text" onClick={() => run(async () => (await removeFromCombat(c.id), onBack()))}>
            Remove from fight
          </button>
        </span>
      </div>
      <div className="ct-detail-bar">
        <label className="ct-detail-init">
          Initiative
          <input
            key={c.initiative ?? "none"}
            inputMode="numeric"
            defaultValue={c.initiative ?? ""}
            aria-label="Initiative"
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              const t = (e.target as HTMLInputElement).value.trim();
              run(() => setCombatantInitiative(c.id, t === "" ? undefined : Number(t)));
            }}
            onBlur={(e) => {
              const t = e.target.value.trim();
              const v = t === "" ? undefined : Number(t);
              if (v !== c.initiative && (v === undefined || Number.isFinite(v))) run(() => setCombatantInitiative(c.id, v));
            }}
          />
        </label>
        {c.kind !== "character" ? (
          <button type="button" className="ghost small" onClick={() => run(() => rollInitiative({ ids: [c.id] }))}>
            Roll
          </button>
        ) : null}
        <button type="button" className="ghost small" title="Move up" onClick={() => run(() => moveInOrder(c.id, -1))}>
          ▲
        </button>
        <button type="button" className="ghost small" title="Move down" onClick={() => run(() => moveInOrder(c.id, 1))}>
          ▼
        </button>
        <label className="check-row">
          <input type="checkbox" checked={!!c.skip} onChange={() => run(() => toggleSkip(c.id))} /> Skip its turns
        </label>
      </div>

      {c.kind !== "monster" ? (
        <>
          <div className="cs-vitals">
            <span className="cs-box">
              <span className="cs-box-k">AC</span>
              <span className="cs-box-v">{row.ac ?? "–"}</span>
            </span>
            <span className={`cs-box cs-hp ${row.hp !== undefined && row.maxHp ? healthTier({ hp: row.hp, maxHp: row.maxHp }) : ""}`}>
              <span className="cs-box-k">HP{row.hp !== undefined && row.maxHp ? ` · ${HEALTH_LABEL[healthTier({ hp: row.hp, maxHp: row.maxHp })]}` : ""}</span>
              <span className="cs-box-v">
                {row.hp ?? "–"}
                {row.maxHp ? <span className="muted">/{row.maxHp}</span> : null}
                {row.tempHp ? <span className="cs-temp"> +{row.tempHp}</span> : null}
              </span>
            </span>
          </div>
          {row.hp !== undefined ? (
            <div className="cs-damage">
              <input
                type="number"
                min={0}
                className="cs-amount"
                placeholder="0"
                value={hpText}
                aria-label="Amount"
                onChange={(e) => setHpText(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && apply(e.shiftKey ? "healing" : "damage")}
              />
              <button type="button" className="danger" onClick={() => apply("damage")}>
                Damage
              </button>
              <button type="button" onClick={() => apply("healing")}>
                Heal
              </button>
            </div>
          ) : (
            <p className="hint small">{c.tokenId ? "Its token has no HP: link a character or set HP with Stat Bubbles." : "It has no token, so no HP."}</p>
          )}
          <div className="cs-conditions">
            {row.conditions.map((x) => (
              <button key={x} type="button" className="chip condition on" title="Remove" onClick={() => run(() => setConditionsOf(c.id, row.conditions.filter((y) => y !== x)))}>
                {cap(x)} ×
              </button>
            ))}
            <select className="cs-add-condition" value="" aria-label="Add a condition" onChange={(e) => e.target.value && run(() => setConditionsOf(c.id, [...row.conditions, e.target.value]))}>
              <option value="">+ Condition</option>
              {CONDITIONS.filter((x) => !row.conditions.includes(x)).map((x) => (
                <option key={x} value={x}>
                  {cap(x)}
                </option>
              ))}
            </select>
          </div>
          <div className="cs-row">
            {row.concentration ? (
              <span className="chip concentration">
                Concentrating: {row.concentration}
                <button type="button" className="chip-x" title="Stop concentrating" onClick={() => run(() => stopConcentrating({ combatant: c.id }, "stopped by the DM"))}>
                  ×
                </button>
              </span>
            ) : (
              <form
                className="cs-concentrate"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!concDraft.trim()) return;
                  run(() => setConcentrationOf(c.id, concDraft));
                  setConcDraft("");
                }}
              >
                <input value={concDraft} onChange={(e) => setConcDraft(e.target.value)} placeholder="Concentrating on…" aria-label="Concentrating on" />
              </form>
            )}
          </div>
        </>
      ) : null}

      <section className="ct-effects">
        <div className="section-title-row">
          <h3>Effects</h3>
          <button type="button" className="ghost small" onClick={() => onEffect([c.id], state.turn)}>
            + Effect on {c.name}
          </button>
        </div>
        {on.length ? <ul className="ct-effect-list">{on.map(effectLine)}</ul> : <p className="muted small">Nothing on {c.name}.</p>}
        {from.length ? (
          <>
            <h4 className="small muted">From {c.name}</h4>
            <ul className="ct-effect-list">{from.map(effectLine)}</ul>
          </>
        ) : null}
      </section>

      {c.kind === "monster" && c.instanceId ? <InstanceSheet id={c.instanceId} /> : null}
    </div>
  );
}


function AddMenu({ run, onNamed }: { run: (fn: () => Promise<unknown>) => void; onNamed: () => void }) {
  const add = (fn: () => Promise<unknown>) => run(fn);
  const addFrom = (opts: Parameters<typeof fightersOnMap>[0]) =>
    add(async () => {
      const items = await fightersOnMap(opts);
      if (!items.length) throw new Error(opts.monsters && !opts.characters ? "No monsters on the map." : "No characters or monsters on the map. Link tokens to characters, or make them monsters.");
      return addTokens(items.map((i) => i.id));
    });
  return (
    <Menu
      label={
        <>
          <Icon name="plus" size={14} /> Add
        </>
      }
    >
      <button
          type="button"
          onClick={() =>
            add(async () => {
              const ids = (await OBR.player.getSelection()) ?? [];
              if (!ids.length) throw new Error("Select tokens on the map first.");
              return addTokens(ids);
            })
          }
        >
          Selected tokens
        </button>
        <button type="button" onClick={() => addFrom({ characters: true, monsters: true })}>
          Everyone on the map
        </button>
        <button type="button" onClick={() => addFrom({ characters: true })}>
          Characters on the map
        </button>
        <button type="button" onClick={() => addFrom({ monsters: true, hidden: true })}>
          Monsters on the map, hidden ones too
        </button>
        <button type="button" onClick={onNamed}>
          A name (lair actions…)
        </button>
    </Menu>
  );
}

function NamedDialog({ onClose, run }: { onClose: () => void; run: (fn: () => Promise<unknown>) => void }) {
  const [name, setName] = useState("Lair actions");
  const [init, setInit] = useState("20");
  return (
    <div className="ct-named">
      <input value={name} onChange={(e) => setName(e.target.value)} aria-label="Name" autoFocus />
      <input className="ct-init-input" inputMode="numeric" value={init} onChange={(e) => setInit(e.target.value)} aria-label="Initiative" />
      <button
        type="button"
        className="primary small"
        onClick={() => {
          const v = init.trim() === "" ? undefined : Number(init);
          run(() => addNamed(name, v !== undefined && Number.isFinite(v) ? v : undefined));
          onClose();
        }}
      >
        Add
      </button>
      <button type="button" className="ghost small" onClick={onClose}>
        Cancel
      </button>
    </div>
  );
}

export function Tracker() {
  const app = useApp();
  const { state, rows, ready, loaded, foreign } = useCombat();
  const [settings, saveSettings] = useDmSettings();
  const [detail, setDetail] = useState<string>();
  const [notices, setNotices] = useState<string[]>([]);
  const [effectFor, setEffectFor] = useState<{ targets: string[]; source?: string }>();
  const [named, setNamed] = useState(false);
  const [busy, setBusy] = useState(false);

  // A combatant that left the fight closes its page
  useEffect(() => {
    if (detail && state && !findCombatant(state, detail)) setDetail(undefined);
  }, [detail, state]);

  const run = (fn: () => Promise<unknown>) => {
    setBusy(true);
    void fn()
      .then((r) => {
        const notes = (r as ChangeResult<unknown> | undefined)?.notices;
        if (notes?.length) setNotices(notes);
      })
      .catch((err) => app.showToast((err as Error)?.message || String(err), "error"))
      .finally(() => setBusy(false));
  };

  const turnRun = (fn: () => Promise<ChangeResult<unknown> | undefined>) => {
    setBusy(true);
    void fn()
      .then((r) => {
        setNotices(r?.notices ?? []);
        // Looking at someone's page: follow the turn
        if (detail && r?.state.turn) setDetail(r.state.turn);
      })
      .catch((err) => app.showToast((err as Error)?.message || String(err), "error"))
      .finally(() => setBusy(false));
  };

  const end = () => {
    setBusy(true);
    void endCombat()
      .then((before) => {
        setNotices([]);
        setDetail(undefined);
        if (before) app.showToast("The fight is over.", "info", { label: "Undo", run: () => void restoreCombat(before) });
      })
      .catch((err) => app.showToast((err as Error)?.message || String(err), "error"))
      .finally(() => setBusy(false));
  };

  if (!inOwlbear) return <p className="hint">Open this in Owlbear Rodeo to run a fight.</p>;
  if (!loaded)
    return (
      <div className="center-pad">
        <Spinner />
      </div>
    );
  if (!ready) return <p className="hint">Open a scene to run a fight on it.</p>;

  if (foreign) {
    return (
      <Empty>
        This scene's fight is being run from another browser, so its details aren't here.{" "}
        <button type="button" className="link-btn" onClick={() => run(() => publish(undefined))}>
          End it
        </button>{" "}
        to start a new one here.
      </Empty>
    );
  }

  const current = state ? findCombatant(state, state.turn) : undefined;
  const detailRow = detail ? rows.find((r) => r.c.id === detail) : undefined;
  const needRolls = rows.some((r) => r.c.kind !== "character" && r.c.initiative === undefined);
  const waiting = rows.filter((r) => r.c.kind === "character" && r.c.initiative === undefined).map((r) => r.c.name);

  return (
    <div className={`tracker ${busy ? "busy" : ""}`}>
      <div className="ct-head">
        <div className="ct-round">
          {state?.started ? (
            <>
              <b>Round {state.round}</b>
              {current ? <span className="muted small"> · {current.name}'s turn</span> : null}
            </>
          ) : (
            <b>{state ? "Not started" : "No fight"}</b>
          )}
        </div>
        <div className="row gap">
          {state?.started ? (
            <>
              <IconButton icon="back" label="Previous turn" onClick={() => turnRun(backTurn)} />
              <button type="button" className="primary" disabled={busy} onClick={() => turnRun(advanceTurn)}>
                Next turn
              </button>
            </>
          ) : state ? (
            <button type="button" className="primary" disabled={busy || !rows.length} onClick={() => turnRun(beginCombat)}>
              Start
            </button>
          ) : null}
        </div>
      </div>

      {detailRow && state ? (
        <Detail row={detailRow} state={state} run={run} onBack={() => setDetail(undefined)} onEffect={(targets, source) => setEffectFor({ targets, source })} />
      ) : (
        <>
          <div className="dm-toolbar">
            <AddMenu run={run} onNamed={() => setNamed(true)} />
            {state ? (
              <>
                <Menu label="Initiative">
                  <button type="button" onClick={() => run(() => rollInitiative())}>
                    Roll for monsters without it
                  </button>
                  <button type="button" onClick={() => run(() => rollInitiative({ reroll: true }))}>
                    Roll again for all monsters
                  </button>
                  <label className="check-row">
                    <input type="checkbox" checked={settings.groupInitiative} onChange={(e) => saveSettings({ ...settings, groupInitiative: e.target.checked })} /> One roll per kind of monster
                  </label>
                </Menu>
                <button type="button" className="ghost small" disabled={!rows.length} onClick={() => setEffectFor({ targets: [], source: state.turn })}>
                  <Icon name="sparkle" size={14} /> Effect
                </button>
                <button type="button" className="ghost small danger-text" onClick={end}>
                  End fight
                </button>
              </>
            ) : null}
          </div>
          {named ? <NamedDialog onClose={() => setNamed(false)} run={run} /> : null}

          {notices.length ? (
            <div className="ct-notices" role="status">
              <ul>
                {notices.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
              <IconButton icon="close" label="Dismiss" onClick={() => setNotices([])} />
            </div>
          ) : null}

          {!state ? (
            <Empty>
              No fight on this scene. <b>Add</b> the characters and monsters on the map, or right-click tokens and choose <b>Add to combat</b>. Hidden monsters stay hidden from players until you show their tokens.
            </Empty>
          ) : (
            <>
              {needRolls && !state.started ? (
                <p className="hint small">
                  Some monsters have no initiative yet.{" "}
                  <button type="button" className="link-btn" onClick={() => run(() => rollInitiative())}>
                    Roll for them
                  </button>
                </p>
              ) : null}
              {waiting.length ? <p className="hint small">Waiting for initiative from {waiting.join(", ")} (players roll it on their sheets, or type it in).</p> : null}
              <ul className="ct-list">
                {rows.map((r) => (
                  <Row key={r.c.id} row={r} state={state} turn={!!state.started && state.turn === r.c.id} onOpen={() => setDetail(r.c.id)} run={run} />
                ))}
              </ul>
              <details className="ct-log small">
                <summary>Combat log</summary>
                <ol reversed>
                  {[...state.log].reverse().slice(0, 80).map((l, i) => (
                    <li key={i}>
                      <span className="muted">R{l.round}</span> {l.text}
                    </li>
                  ))}
                </ol>
              </details>
            </>
          )}
        </>
      )}

      {effectFor && state ? (
        <EffectDialog
          combatants={rows.map((r) => r.c)}
          targets={effectFor.targets}
          source={effectFor.source}
          onClose={() => setEffectFor(undefined)}
          onAdd={async (e: NewEffect) => {
            const r = await startEffect(e);
            if (r?.notices.length) setNotices(r.notices);
          }}
        />
      ) : null}
    </div>
  );
}

