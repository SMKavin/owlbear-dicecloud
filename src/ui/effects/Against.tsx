/**
 * Under the card of an attack, a blast or a cure: who is it for? One click
 * for an attack, several creatures for a blast. The DM's browser does the
 * rest: whether it hits, the saves, and the damage.
 */
import { useMemo, useState } from "react";
import type { ActionUse } from "../../dm/actionEffects";
import type { CharacterStore } from "../../sheet/store";
import { TokenPicture } from "../components";
import { useApp } from "../context";
import { useScene, useSelection } from "../dm/hooks";
import { Icon } from "../Icon";
import { readRules } from "../../obr/openCalls";
import { THE_GM, ask } from "../../obr/ask";
import { CallCard, useCalls } from "./CallCards";
import { type Creature, creatureOf, useCreatures } from "./creatures";
import { aimerOf } from "./aim";
import { EffectWindow } from "./EffectWindow";
import { sendStrike } from "./sendStrike";
import { type Strike, isAimed, lastTargets, likely, saveOfStrike } from "./strike";

/** So many are shown at first: a map can be full of them. */
const FEW = 8;

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The same for the DM's monsters, whose cards are docked under any page. */
export function MonsterStrike() {
  const app = useApp();
  return app.strike?.by ? <ByMonster strike={app.strike} /> : null;
}

function ByMonster({ strike }: { strike: Strike }) {
  const app = useApp();
  const creatures = useCreatures();
  const calls = useCalls();
  const [using, setUsing] = useState<ActionUse>();
  const by = creatureOf(creatures, strike.by!);
  const call = strike.sent?.about ? calls.find((c) => c.id === strike.sent!.about) : undefined;
  /** Those it hit: what else its action does is for them. */
  const hit = call?.done ? call.who.filter((w) => !w.missed).flatMap((w) => creatureOf(creatures, w.whose) ?? []) : [];
  const keys = [...new Set(hit.map((c) => c.key))];
  return (
    <div className="after-roll" role="group" aria-label="What goes with this roll">
      <Against key={strike.card} strike={strike} by={by} creatures={creatures} onChange={app.setStrike} />
      {keys.length
        ? strike.uses?.map((u, i) => (
            <button key={i} type="button" className="small" title={`What else ${strike.title} does to whoever it hits`} onClick={() => setUsing(u)}>
              <Icon name="sparkle" size={13} /> {u.label} on {keys.length === 1 ? hit[0].name : `${keys.length} creatures`}…
            </button>
          ))
        : null}
      {using ? <EffectWindow creatures={creatures} source={by?.key} targets={keys} title={`${strike.by!.name}: ${strike.title}`} start={using} onClose={() => setUsing(undefined)} /> : null}
    </div>
  );
}

export function Against({ strike, by, creatures, store, onChange }: { strike: Strike; by?: Creature; creatures: readonly Creature[]; store?: CharacterStore; onChange: (s: Strike | undefined) => void }) {
  const app = useApp();
  const gm = app.player.role === "GM";
  const rules = readRules(useScene().metadata);
  const selection = useSelection();
  const calls = useCalls();
  const [picked, setPicked] = useState<readonly string[]>([]);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const mine = aimerOf(by);
  const last = useMemo(() => lastTargets(mine), [mine]);
  const list = likely(creatures, strike, by, last);
  const fighting = list.some((c) => c.fighting);
  const near = fighting ? list.filter((c) => c.fighting || last.includes(c.token ?? "")) : list;
  const shown = all ? list : near.slice(0, FEW);
  const aimed = isAimed(strike);
  const save = saveOfStrike(strike);
  const n = strike.shots.length;

  const send = async (keys: readonly string[]) => {
    const targets = keys.flatMap((k) => creatures.find((c) => c.key === k) ?? []);
    if (!targets.length) return;
    setBusy(true);
    try {
      onChange(await sendStrike(strike, by, targets, { role: app.player.role, store }));
    } catch (err) {
      app.showToast((err as Error)?.message || String(err), "error");
    } finally {
      setBusy(false);
      setPicked([]);
    }
  };

  if (strike.sent) {
    const { sent } = strike;
    const call = gm && sent.about ? calls.find((c) => c.id === sent.about) : undefined;
    if (call) return <CallCard call={call} />;
    return (
      <div className="against sent small">
        <span>{sent.text}</span>
        {sent.roll ? (
          <button
            type="button"
            className="primary small"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void ask(THE_GM, { op: "rollfor", call: sent.roll! })
                .then((a) => {
                  if (!a.ok) throw new Error(a.text);
                  onChange({ ...strike, sent: { ...sent, roll: undefined, text: a.text ?? "Rolled." } });
                })
                .catch((err) => app.showToast((err as Error)?.message || "The GM's browser didn't answer.", "error"))
                .finally(() => setBusy(false));
            }}
          >
            <Icon name="d20" size={13} /> Roll their saves
          </button>
        ) : null}
      </div>
    );
  }
  if (!list.length || (!gm && !rules.targets)) return null;

  const click = (c: Creature) => {
    if (!aimed) return setPicked((p) => (p.includes(c.key) ? p.filter((k) => k !== c.key) : [...p, c.key]));
    const next = [...picked, c.key];
    if (next.length < n) return setPicked(next);
    void send(next);
  };
  const selected = aimed ? [] : list.filter((c) => c.token && selection.includes(c.token) && !picked.includes(c.key));
  const question = strike.heals
    ? "Who is healed?"
    : aimed
      ? n > 1
        ? `Who is number ${picked.length + 1} of ${n} aimed at?`
        : "Who is it aimed at?"
      : save
        ? `Who has to make the ${cap(save)} save${strike.dc !== undefined ? ` (DC ${strike.dc})` : ""}?`
        : "Who does it hit?";
  const several = picked.length > 1 ? `${picked.length} creatures` : (creatures.find((c) => c.key === picked[0])?.name ?? "");
  return (
    <div className="against" role="group" aria-label={question}>
      <div className="against-head small">
        <b>{question}</b>
        <button type="button" className="icon-btn small" aria-label="Nobody" title="Leave it: the GM can still deal it from the log" onClick={() => onChange(undefined)}>
          <Icon name="close" size={13} />
        </button>
      </div>
      <div className="against-who">
        {shown.map((c) => {
          const count = picked.filter((k) => k === c.key).length;
          return (
            <button key={c.key} type="button" className={`chip ew-target ${count ? "on" : ""} ${c.out ? "faded" : ""}`} aria-pressed={!!count} disabled={busy} onClick={() => click(c)}>
              <TokenPicture src={c.image} name={c.name} size={18} />
              {c.name}
              {c.mine && !gm ? <span className="small ew-you"> (you)</span> : null}
              {aimed && count > 1 ? ` ×${count}` : ""}
            </button>
          );
        })}
        {list.length > shown.length ? (
          <button type="button" className="link-btn small" onClick={() => setAll(true)}>
            {list.length - shown.length} more…
          </button>
        ) : null}
        {selected.length ? (
          <button type="button" className="link-btn small" onClick={() => setPicked((p) => [...p, ...selected.map((c) => c.key)])}>
            + the {selected.length === 1 ? "selected token" : `${selected.length} selected tokens`}
          </button>
        ) : null}
      </div>
      {aimed ? null : (
        <button type="button" className="primary small" disabled={!picked.length || busy} onClick={() => void send(picked)}>
          {busy ? "One moment…" : !picked.length ? "Choose who" : strike.heals ? `Heal ${several}` : save ? `${several} ${picked.length > 1 ? "have" : "has"} to save` : `It hits ${several}`}
        </button>
      )}
    </div>
  );
}
