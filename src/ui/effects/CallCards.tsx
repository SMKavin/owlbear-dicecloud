/**
 * The rolls that wait for somebody, as the DM sees them: a player's spell on
 * three goblins, a dragon's breath on the party, a check the DM asked for.
 * The DM rolls for the monsters or clicks how it went; players roll for
 * their own characters on their own screens, and their rolls land here.
 */
import { useEffect, useMemo, useState } from "react";
import { type Call, type Called, askWords, avoided, dealtWords, groupResult, halves, isDecided, sparedHarm, toRoll, undecided } from "../../dm/calls";
import { changeCall, confirmCall, decide, dropCall, letFail, loadCalls, resist, rollAttacksOf, rollCall, settleCall, undoCall } from "../../dm/callStore";
import { onDm } from "../../dm/store";
import type { Hit } from "../../rules";
import { findDef } from "../../rules";
import { TokenPicture } from "../components";
import { useApp } from "../context";
import { WhoseCard } from "../dm/WhoseToken";
import { Icon } from "../Icon";
import { Markdown } from "../Markdown";
import { creatureOf, useCreatures } from "./creatures";
import { RequestCard } from "./RequestCard";
import { listNames } from "./words";

/** What waits now, kept current. */
export function useCalls(): Call[] {
  const [calls, setCalls] = useState<Call[]>([]);
  useEffect(() => {
    let alive = true;
    const read = () => void loadCalls().then((c) => alive && setCalls(c), () => undefined);
    read();
    const stop = onDm("calls", read);
    // What's done goes away after a while
    const timer = setInterval(read, 30_000);
    return () => {
      alive = false;
      stop();
      clearInterval(timer);
    };
  }, []);
  return calls;
}

const nameOf = (w: Called) => w.whose.name ?? "Someone";
const names = (list: readonly Called[]) => listNames([...new Set(list.map(nameOf))]);

const diceWords = (h: Hit): string => `${(h.times ?? 1) > 1 ? `${h.times} × ` : ""}${h.dice.replace(/-/g, "−")} ${h.heal ? "hit points" : (h.type ?? "damage")}${h.and ? ` and ${diceWords(h.and)}` : ""}`;

/** "28 fire, half on a save", "8d6 fire". */
export function harmWords(call: Pick<Call, "harm">): string {
  const { harm } = call;
  if (!harm) return "";
  const what = harm.dice ? diceWords(harm.dice) : harm.dealt?.length === 1 ? dealtWords(harm.dealt[0].full) : (harm.dealt ?? []).map((s) => dealtWords(s.full)).join("; ");
  if (!what) return "";
  const spared = harm.dealt?.length === 1 ? harm.dealt[0].spared : undefined;
  return `${what}${harm.by === "save" ? (spared ? `, ${spared.length ? dealtWords(spared) : "none"} on a save` : harm.half ? ", half on a save" : ", none on a save") : ""}`;
}

/** Who did what, as a sentence with its two names apart. */
export function callHead(call: Call): { who?: string; did: string; what: string; after?: string } {
  const [w] = call.who;
  if (call.then === "concentration") return { who: w && nameOf(w), did: "was hurt while concentrating on", what: call.title };
  if (call.then === "fortitude") return { who: w && nameOf(w), did: "dropped to 0 hit points:", what: call.title };
  if (call.near !== undefined) {
    const who = [...new Set(call.who.map(nameOf))];
    return { who: listNames(who), did: `${who.length > 1 ? "are" : "is"} within ${call.near} feet of ${call.source?.name ?? "it"}:`, what: call.title };
  }
  if (call.maybe && !call.asked) return { who: call.source?.name, did: "has", what: call.title };
  if (call.rest) return { did: "You called a", what: call.title.toLowerCase() };
  if (call.plain) return { did: "You asked for", what: call.title };
  const who = call.source?.name ?? call.player?.name;
  if (call.asked?.or) return { who, did: "tries a", what: call.title };
  const spell = findDef(call.cast?.name ?? call.title)?.def.kind === "spell";
  const did = spell ? "cast" : call.attack?.how === "weapon" ? "attacked with" : "used";
  return { who, did: who ? did : "", what: call.title };
}

/** What's asked of those it's about: "Dexterity save, DC 15", "17 to hit". */
export function askedWords(call: Call): string {
  const parts: string[] = [];
  // (What the DM asked for is called what it is)
  const roll = call.asked && askWords(call.asked);
  if (roll) parts.push([roll === call.title ? undefined : roll, call.dc !== undefined ? (call.asked?.or ? `against ${call.dc}` : `DC ${call.dc}`) : undefined].filter(Boolean).join(call.asked?.or ? " " : ", ") || "no DC");
  if (call.pool) parts.push(call.pool.total !== undefined ? `${call.pool.total} hit points of creatures` : "say who it reaches");
  const harm = harmWords(call);
  if (harm) parts.push(harm);
  return parts.join(" · ");
}

function Verdict({ call, w, i, busy, run }: { call: Call; w: Called; i: number; busy: boolean; run: (fn: () => Promise<unknown>) => void }) {
  const say = (what: Parameters<typeof decide>[2]) => run(() => decide(call.id, i, what));
  const pick = (yes: string, no: string, onYes: () => void, onNo: () => void) => (
    <span className="call-pick">
      <button type="button" className="chip small good" disabled={busy} onClick={onYes} aria-label={`${nameOf(w)}: ${yes}`}>
        {yes}
      </button>
      <button type="button" className="chip small bad" disabled={busy} onClick={onNo} aria-label={`${nameOf(w)}: ${no}`}>
        {no}
      </button>
    </span>
  );
  const flip = (good: boolean, text: string, change: () => void) => (
    <button type="button" className={`chip small ${good ? "good" : "bad"}`} disabled={busy || !!call.done} title={call.done ? undefined : "Click to change it"} onClick={change}>
      {text}
    </button>
  );
  if (call.rest) {
    return w.ok ? (
      <span className="small good-text">rested</span>
    ) : (
      <span className="small muted call-waits">
        <Icon name="hourglass" size={12} /> {w.player ? `${w.player.name} takes it` : "their player isn't here"}
      </span>
    );
  }
  if (call.pool) return w.spared === undefined ? pick("not reached", "reached", () => say({ spared: true }), () => say({ spared: false })) : flip(w.spared, w.spared ? "not reached" : "reached", () => say({ spared: !w.spared }));
  const attack = call.attack ? (
    w.missed === undefined ? (
      <>
        {w.toHit !== undefined ? <span className="small muted">{w.toHit} to hit:</span> : null}
        {pick("missed", "hit", () => say({ missed: true }), () => say({ missed: false }))}
      </>
    ) : (
      flip(w.missed, `${w.toHit !== undefined ? `${w.toHit} ` : ""}${w.missed ? "misses" : w.crit ? "critical hit" : "hits"}`, () => say({ missed: !w.missed }))
    )
  ) : null;
  if (!call.asked || w.missed) return attack;
  const contest = !!call.asked.or;
  const good = contest ? "held out" : call.asked.kind === "save" && !call.plain ? "saved" : "made it";
  const bad = contest ? "lost" : call.asked.kind === "save" && !call.plain ? "failed" : "didn't";
  return (
    <>
      {attack}
      {w.ok !== undefined ? (
        flip(w.ok, `${w.total !== undefined ? `${w.total} ` : ""}${w.resisted ? "saved, Legendary Resistance" : w.ok ? good : bad}`, () => say({ ok: !w.ok }))
      ) : call.plain && w.total !== undefined && call.dc === undefined ? (
        <b className="call-total">{w.total}</b>
      ) : (
        <>
          {w.total !== undefined ? (
            <span className="small">rolled {w.total}:</span>
          ) : w.player ? (
            <span className="small muted call-waits" title={`${w.player.name} rolls it on their own screen`}>
              <Icon name="hourglass" size={12} /> {w.player.name} rolls
            </span>
          ) : null}
          {call.plain && call.dc === undefined ? null : pick(good, bad, () => say({ ok: true }), () => say({ ok: false }))}
        </>
      )}
      {w.legendary && w.ok === false && !call.done ? (
        <button type="button" className="small call-lr" disabled={busy} title="It fails a save and chooses to succeed instead" onClick={() => run(() => resist(call.id, i))}>
          Legendary Resistance ({w.legendary} left)
        </button>
      ) : null}
    </>
  );
}

/** What a stat block says about it, folded away. */
function Words({ call }: { call: Call }) {
  if (!call.words) return null;
  return (
    <details className="call-words small">
      <summary className="link-btn small">What does it do?</summary>
      <Markdown text={call.words} />
    </details>
  );
}

/** One of them. `bare`: in a window of its own, which has the title already. `onOpen`: something bigger opens over it, or closes. */
export function CallCard({ call, bare, onOpen }: { call: Call; bare?: boolean; onOpen?: (open: boolean) => void }) {
  const app = useApp();
  const creatures = useCreatures();
  const [busy, setBusy] = useState(false);
  const run = (fn: () => Promise<unknown>) => {
    setBusy(true);
    void fn()
      .catch((err) => app.showToast((err as Error)?.message || String(err), "error"))
      .finally(() => setBusy(false));
  };
  const head = callHead(call);
  const rows = call.rest ? [] : toRoll(call);
  const mine = rows.filter(({ w }) => !w.player);
  const theirs = rows.filter(({ w }) => !!w.player);
  const away = [...new Set(call.who.filter((w) => w.away && w.ok === undefined).map(nameOf))];
  const group = groupResult(call);
  const { done } = call;

  if (done && !call.plain) {
    return (
      <div className="call done">
        <div className="call-head">
          <div className="small">
            {done.lines.some((l) => l.startsWith(call.title)) ? null : (
              <div className="muted">
                {[call.source?.name, call.title].filter(Boolean).join(": ")}
              </div>
            )}
            {done.lines.map((l, i) => (
              <div key={i}>{l}</div>
            ))}
            <Words call={call} />
          </div>
          <span className="call-end">
            {done.hp?.length || done.made?.length || done.refused ? (
              <button type="button" className="link-btn small" disabled={busy} title={call.request ? "It waits for your answer again" : "Give the hit points back and take the effect off. You can then change how it went"} onClick={() => run(() => undoCall(call.id))}>
                Undo
              </button>
            ) : null}
            <button type="button" className="icon-btn small" aria-label={`Close: ${call.title}`} disabled={busy} onClick={() => run(() => dropCall(call.id))}>
              <Icon name="close" size={13} />
            </button>
          </span>
        </div>
      </div>
    );
  }

  if (call.request && call.cast) return <RequestCard call={call} creatures={creatures} onOpen={onOpen} />;
  if (call.whose) return <WhoseCard call={call} />;

  if (call.maybe) {
    const heals = !!call.harm?.dealt?.[0]?.full[0]?.heal;
    const asks = call.asked && call.who.some((w) => !!w.player);
    return (
      <div className="call maybe" role="group" aria-label={call.title}>
        <div className="call-head">
          <div>
            <div className="small call-title">
              {head.who ? <b>{head.who}</b> : null} {head.did} <b>{head.what}</b>
            </div>
            <div className="small muted">{askedWords(call)}</div>
          </div>
        </div>
        <p className="small call-note">
          {call.maybe} <Words call={call} />
        </p>
        <div className="call-do">
          <button type="button" className="primary small" disabled={busy} onClick={() => run(() => confirmCall(call.id))}>
            {heals ? "It does: heal it" : asks ? `Ask ${names(call.who)} to roll` : "It does"}
          </button>
          <button type="button" className="small ghost" disabled={busy} onClick={() => run(() => dropCall(call.id))}>
            Not this time
          </button>
        </div>
      </div>
    );
  }

  const decided = isDecided(call);
  const got = call.who.filter((w) => !avoided(call, w));
  const heals = !!(call.harm?.dice?.heal ?? call.harm?.dealt?.[0]?.full[0]?.heal);
  const goLabel = () => {
    if (call.then) return "Carry on";
    if (call.asked?.or && !call.cast) return got.length ? `${call.title} works` : "Carry on";
    const puts = !!call.cast && got.length > 0;
    // (Nothing to deal on a miss, or on a save that spares them all of it)
    const deals = !!call.harm && !call.keepHp && call.who.some((w) => !sparedHarm(call, w) || (!w.missed && halves(call.harm) && !w.evasion));
    if (deals) return `${heals ? "Heal them" : "Deal the damage"}${puts ? ` and put it on ${got.length === 1 ? nameOf(got[0]) : `${new Set(got.map(nameOf)).size}`}` : ""}`;
    if (puts) return `Put it on ${names(got)}`;
    if (call.who.every((w) => w.missed)) return "It missed";
    return call.asked && call.who.every((w) => w.missed || w.ok) ? (call.who.length > 1 ? "Everyone saved" : `${nameOf(call.who[0])} saved`) : "Nobody has it";
  };
  const legendary = call.who.some((w) => w.legendary && w.ok === false);
  return (
    <div className={`call ${call.secret ? "secret" : ""}`} role="group" aria-label={call.title}>
      <div className="call-head">
        <div>
          {bare ? null : (
            <div className="small call-title">
              {head.who ? <b>{head.who}</b> : null} {head.did} <b>{head.what}</b>
            </div>
          )}
          <div className="small muted">{askedWords(call)}</div>
          <Words call={call} />
        </div>
        {bare ? null : (
          <button type="button" className="icon-btn small" title={call.plain ? (done ? "Close" : "Drop it: nobody is asked any more") : "Drop it: nothing happens"} aria-label={`Drop ${call.title}`} disabled={busy} onClick={() => run(() => dropCall(call.id))}>
            <Icon name="close" size={13} />
          </button>
        )}
      </div>
      <ul className="call-who">
        {call.who.map((w, i) => {
          const c = creatureOf(creatures, w.whose);
          return (
            <li key={i} className={undecided(call, w) ? "open" : ""}>
              <span className="call-name">
                <TokenPicture src={c?.image} name={nameOf(w)} size={20} />
                <span>
                  {nameOf(w)}
                  {w.ray ? <span className="muted"> ({w.ray})</span> : null}
                  {w.evasion ? (
                    <span className="tag" title="No damage instead of half on a successful save, and half instead of all of it on a failed one">
                      {w.evasion}
                    </span>
                  ) : null}
                </span>
              </span>
              <span className="call-verdict">
                <Verdict call={call} w={w} i={i} busy={busy} run={run} />
              </span>
            </li>
          );
        })}
      </ul>
      {away.length && !call.rest ? <p className="small muted call-note">{listNames(away)}: their player isn't here, so you roll.</p> : null}
      {group ? (
        <p className="small call-note">
          {group.ok} of {group.of} made it: <b className={group.success ? "good-text" : "bad-text"}>the group {group.success ? "succeeds" : "fails"}</b>
        </p>
      ) : null}
      {done ? null : (
        <div className="call-do">
          {call.attack?.bonus !== undefined && call.who.some((w) => w.missed === undefined && w.toHit === undefined) ? (
            <button type="button" className="primary small" disabled={busy} onClick={() => run(() => rollAttacksOf(call.id))}>
              <Icon name="d20" size={13} /> Roll the attack{call.who.length > 1 ? "s" : ""}
            </button>
          ) : null}
          {mine.length ? (
            <button type="button" className="primary small" disabled={busy} onClick={() => run(() => rollCall(call.id))}>
              <Icon name="d20" size={13} /> {mine.length === 1 ? `Roll for ${nameOf(mine[0].w)}` : `Roll ${mine.length} ${call.asked!.kind}s`}
            </button>
          ) : null}
          {theirs.length && !mine.length ? (
            <button type="button" className="small ghost" disabled={busy} title="With the bonus from their sheet" onClick={() => run(() => rollCall(call.id, "all"))}>
              Roll for {names(theirs.map((t) => t.w))} yourself
            </button>
          ) : null}
          {decided ? (
            <>
              {legendary && !call.held ? (
                <button type="button" className="primary small" disabled={busy} onClick={() => run(() => letFail(call.id))}>
                  Let it fail
                </button>
              ) : (
                <button type="button" className="primary small" disabled={busy} onClick={() => run(() => settleCall(call.id))}>
                  {goLabel()}
                </button>
              )}
              {call.harm && !legendary ? (
                <label className="check-row small">
                  <input type="checkbox" checked={!call.keepHp} disabled={busy} onChange={(e) => run(() => changeCall(call.id, { keepHp: !e.target.checked, held: true }))} /> {heals ? "give them the hit points" : "take it off their hit points"}
                </label>
              ) : null}
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}

/** Everything that waits, oldest first, and under it what was just done, newest first. `of`: only what a creature has to roll for itself, and what happened to it by itself. */
export function CallCards({ of }: { of?: string }) {
  const all = useCalls();
  /** What was done before the last one stays out of the way, with its Undo at hand. */
  const [earlier, setEarlier] = useState(false);
  const { calls, more } = useMemo(() => {
    const some = of ? all.filter((c) => (c.who.length ? !!c.then && c.who.some((w) => w.whose.token === of) : c.source?.token === of)) : all;
    const done = some.filter((c) => c.done && !c.plain).sort((a, b) => b.done!.at - a.done!.at);
    return { calls: [...some.filter((c) => !c.done || c.plain), ...done.slice(0, earlier ? 8 : 1)], more: Math.min(8, done.length) - 1 };
  }, [all, of, earlier]);
  if (!calls.length) return null;
  return (
    <div className="calls" role="group" aria-label="Rolls that wait for somebody">
      {calls.map((c) => (
        <CallCard key={c.id} call={c} />
      ))}
      {more > 0 ? (
        <button type="button" className="link-btn small calls-earlier" aria-expanded={earlier} onClick={() => setEarlier(!earlier)}>
          {earlier ? "Hide what came before" : `Show ${more} earlier`}
        </button>
      ) : null}
    </div>
  );
}
