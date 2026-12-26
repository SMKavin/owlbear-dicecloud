/**
 * "Who is surprised?", before a fight or in its first round: the DM's
 * browser rolls Stealth for the monsters, or the players roll theirs, and
 * whoever notices nobody is chosen. The DM can change that, and click.
 */
import { useEffect, useMemo, useState } from "react";
import { openCall, rollCall } from "../../dm/callStore";
import type { CombatState } from "../../dm/combat";
import { rollSaves } from "../../dm/fightStore";
import { takeBack } from "../../dm/placing";
import { type Fighter, fightersOf, setSurprised, surprisedIn, unaware } from "../../dm/surprise";
import { useApp } from "../context";
import { Dialog } from "../components";
import { useCalls } from "../effects/CallCards";
import { listNames } from "../effects/words";
import { Icon } from "../Icon";
import { useScene } from "./hooks";

type Hid = { name: string; total: number }[];
const STEALTH = { kind: "check", ability: "dexterity", skill: "stealth" } as const;

export function SurpriseDialog({ state, onClose }: { state: CombatState; onClose: () => void }) {
  const app = useApp();
  const { items } = useScene();
  const calls = useCalls();
  const [everyone, setEveryone] = useState<Fighter[]>([]);
  const [picked, setPicked] = useState<readonly string[]>(() => surprisedIn(state));
  const [hid, setHid] = useState<{ side: Fighter["side"]; stealth: Hid }>();
  /** The players were asked for Stealth: the call that waits for them. */
  const [asked, setAsked] = useState<string>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    void fightersOf(state, items).then((f) => alive && setEveryone(f));
    return () => {
      alive = false;
    };
  }, [state, items]);

  const sides = useMemo(() => ({ party: everyone.filter((f) => f.side === "party"), monsters: everyone.filter((f) => f.side === "monsters") }), [everyone]);
  const compare = (side: Fighter["side"], stealth: Hid) => {
    setHid({ side, stealth });
    setPicked(unaware(stealth.map((s) => s.total), sides[side === "party" ? "monsters" : "party"]));
  };
  const attempt = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      app.showToast((err as Error)?.message || String(err), "error");
    } finally {
      setBusy(false);
    }
  };
  const call = asked ? calls.find((c) => c.id === asked) : undefined;
  const waitsFor = call && !call.done ? call.who.filter((w) => w.total === undefined).map((w) => w.whose.name ?? "someone") : [];
  const rolled = !!call?.done;
  useEffect(() => {
    if (!rolled || !call) return;
    compare("party", call.who.flatMap((w) => (w.total === undefined ? [] : [{ name: w.whose.name ?? "someone", total: w.total }])));
    // Once, when the last of them has rolled
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rolled]);

  const chosen = everyone.filter((f) => picked.includes(f.id));
  const had = surprisedIn(state);
  const same = had.length === chosen.length && chosen.every((f) => had.includes(f.id));
  const watchers = hid ? sides[hid.side === "party" ? "monsters" : "party"] : [];
  const aware = watchers.filter((w) => w.passive !== undefined && hid!.stealth.some((s) => s.total < w.passive!));
  const chip = (f: Fighter) => (
    <button key={f.id} type="button" className={`chip ew-target ${picked.includes(f.id) ? "on" : ""}`} aria-pressed={picked.includes(f.id)} title={f.passive === undefined ? undefined : `Passive Perception ${f.passive}`} onClick={() => setPicked((p) => (p.includes(f.id) ? p.filter((x) => x !== f.id) : [...p, f.id]))}>
      {f.name}
      {f.passive === undefined ? null : <span className="muted"> {f.passive}</span>}
    </button>
  );
  return (
    <Dialog
      title="Who is surprised?"
      className="surprise-dialog"
      onClose={onClose}
      actions={
        <button
          type="button"
          className="primary"
          disabled={busy || same}
          onClick={() =>
            void attempt(async () => {
              const put = await setSurprised(state, picked);
              const undo = put?.made.length ? { label: "Undo", run: () => takeBack(put.made), done: "Taken back." } : undefined;
              app.showToast(chosen.length ? `Surprised: ${listNames(chosen.map((f) => f.name))}.` : "Nobody is surprised.", "info", undo);
              onClose();
            })
          }
        >
          {chosen.length ? `Surprised: ${chosen.length > 3 ? `${chosen.length} of them` : listNames(chosen.map((f) => f.name))}` : had.length ? "Nobody is surprised" : "Choose who is"}
        </button>
      }
    >
      <p className="hint">Whoever is surprised can't move or act on their first turn, or react before it's over. It ends by itself.</p>
      <div className="row gap surprise-hid">
        {sides.monsters.length ? (
          <button
            type="button"
            className="small"
            disabled={busy}
            title="With each one's own bonus. Only you see the roll"
            onClick={() =>
              void attempt(async () => {
                const out = await rollSaves(sides.monsters.map((f) => ({ combatant: f.id })), STEALTH, undefined, "the party's passive Perception", true);
                compare("monsters", out);
              })
            }
          >
            <Icon name="d20" size={13} /> The monsters hid: roll their Stealth
          </button>
        ) : null}
        {sides.party.length ? (
          <button
            type="button"
            className="small"
            disabled={busy || waitsFor.length > 0}
            title="Each player gets a button to roll it"
            onClick={() =>
              void attempt(async () => {
                const c = await openCall({ title: "Stealth check", asked: STEALTH, plain: true, targets: sides.party.map((f) => ({ combatant: f.id, name: f.name })) });
                setAsked(c.id);
              })
            }
          >
            <Icon name="public" size={13} /> The party hid: ask for their Stealth
          </button>
        ) : null}
      </div>
      {waitsFor.length ? (
        <p className="small call-waits">
          <Icon name="hourglass" size={13} /> Waiting for {listNames(waitsFor)} to roll.{" "}
          <button type="button" className="link-btn small" disabled={busy} onClick={() => void attempt(async () => void (await rollCall(call!.id, "all")))}>
            Roll for {waitsFor.length > 1 ? "them" : waitsFor[0]} yourself
          </button>
        </p>
      ) : null}
      {hid ? (
        <p className="small surprise-why" role="status">
          Stealth: {hid.stealth.map((s) => `${s.name} ${s.total}`).join(", ")}.{" "}
          {aware.length ? `${listNames(aware.map((w) => `${w.name} (${w.passive})`))} ${aware.length > 1 ? "notice" : "notices"} somebody.` : "Nobody notices them."}
        </p>
      ) : null}
      {(["party", "monsters"] as const).map((side) =>
        sides[side].length ? (
          <div key={side} className="ask-group" role="group" aria-label={side === "party" ? "The party" : "The monsters"}>
            <span className="ask-label">{side === "party" ? "Party" : "Monsters"}</span>
            <div className="ask-chips">{sides[side].map(chip)}</div>
          </div>
        ) : null,
      )}
      <p className="hint small">The number is their passive Perception. Somebody who can't be surprised (the Alert feat) you leave out.</p>
    </Dialog>
  );
}
