/**
 * What anyone can do on their turn, whatever their sheet says: Dodge, Help,
 * Hide, grapple somebody. Each says what it does, and does what can be done
 * by itself: the effect goes on, Stealth is rolled, a grapple is settled
 * against the other's Athletics or Acrobatics.
 */
import { useState } from "react";
import { resolveCast } from "../dm/askHost";
import type { Cast, Whose } from "../obr/ask";
import { skillNamed } from "../sheet/numbers";
import type { CharacterStore } from "../sheet/store";
import { readJSON, writeJSON } from "../storage";
import { Dialog, TokenPicture } from "./components";
import { useApp } from "./context";
import { aimNow, aimedAt } from "./effects/aim";
import { type Creature, sheetCreature, useCreatures } from "./effects/creatures";
import { placeEffect } from "./effects/place";
import { likely } from "./effects/strike";
import { Icon } from "./Icon";

type Kind = "self" | "help" | "hide" | "grapple" | "shove";

interface Common {
  name: string;
  /** The effect it puts on whoever does it, or on an ally. */
  effect?: string;
  kind: Kind;
  button: string;
  text: string;
}

export const COMMON: readonly Common[] = [
  { name: "Dodge", effect: "Dodge", kind: "self", button: "Dodge", text: "Until your next turn, attacks against you have disadvantage and your Dexterity saves have advantage." },
  { name: "Dash", effect: "Dash", kind: "self", button: "Dash", text: "Move your speed once more this turn." },
  { name: "Disengage", effect: "Disengage", kind: "self", button: "Disengage", text: "Walk away from enemies this turn without opportunity attacks." },
  { name: "Help", effect: "Helped", kind: "help", button: "Help…", text: "An ally has advantage on its next check, or on its next attack against an enemy next to you." },
  { name: "Hide", kind: "hide", button: "Hide", text: "Roll Stealth. Whoever doesn't notice you with their passive Perception loses track of you." },
  { name: "Grapple", kind: "grapple", button: "Grapple…", text: "Your Athletics against its Athletics or Acrobatics. If you win, it can't move away. It takes the place of one attack." },
  { name: "Shove", kind: "shove", button: "Shove…", text: "Your Athletics against its Athletics or Acrobatics. If you win, it falls prone or is pushed 5 feet. It takes the place of one attack." },
  { name: "Ready", effect: "Ready an action", kind: "self", button: "Ready", text: "Say what you wait for and what you'll do then. It takes your reaction when it happens." },
];

const OPEN_KEY = "common.open";

function Choose({ kind, creatures, me, first, busy, onGo, onClose }: { kind: "help" | "grapple" | "shove"; creatures: readonly Creature[]; me?: Creature; first?: Creature; busy: boolean; onGo: (who: Creature, prone: boolean) => void; onClose: () => void }) {
  const friends = kind === "help";
  const list = likely(creatures, { heals: friends }, me, []).filter((c) => c.key !== me?.key && !c.out);
  const [picked, pick] = useState<string | undefined>(() => (first && list.some((c) => c.key === first.key) ? first.key : list.length === 1 ? list[0].key : undefined));
  const [prone, setProne] = useState(true);
  const [all, setAll] = useState(false);
  const who = list.find((c) => c.key === picked);
  const shown = all ? list : list.slice(0, 10);
  const words = kind === "help" ? "Who do you help?" : kind === "grapple" ? "Who do you grapple?" : "Who do you shove?";
  return (
    <Dialog
      title={words}
      onClose={onClose}
      actions={
        <>
          <span className="grow" />
          <button type="button" className="primary" disabled={!who || busy} onClick={() => who && onGo(who, prone)}>
            {friends ? `Help ${who?.name ?? ""}`.trim() : (
              <>
                <Icon name="d20" size={15} /> Roll Athletics
              </>
            )}
          </button>
        </>
      }
    >
      {list.length ? (
        <div className="against-who">
          {shown.map((c) => (
            <button key={c.key} type="button" className={`chip ew-target ${c.key === picked ? "on" : ""}`} aria-pressed={c.key === picked} onClick={() => pick(c.key)}>
              <TokenPicture src={c.image} name={c.name} size={18} />
              {c.name}
            </button>
          ))}
          {list.length > shown.length ? (
            <button type="button" className="link-btn small" onClick={() => setAll(true)}>
              {list.length - shown.length} more…
            </button>
          ) : null}
        </div>
      ) : (
        <p className="muted small">Nobody else is on the map.</p>
      )}
      {kind === "shove" ? (
        <div className="row gap top-gap" role="radiogroup" aria-label="What the shove does">
          {[
            [true, "Knock it prone"],
            [false, "Push it 5 feet away"],
          ].map(([value, label]) => (
            <button key={String(value)} type="button" role="radio" aria-checked={prone === value} className={`chip ${prone === value ? "on" : ""}`} onClick={() => setProne(value as boolean)}>
              {label}
            </button>
          ))}
        </div>
      ) : null}
      <p className="hint">{COMMON.find((c) => c.kind === kind)!.text}</p>
    </Dialog>
  );
}

export function CommonActions({ store }: { store: CharacterStore }) {
  const app = useApp();
  const creatures = useCreatures(store);
  const [open, setOpen] = useState(() => readJSON<boolean>(OPEN_KEY, false));
  const [asking, setAsking] = useState<"help" | "grapple" | "shove">();
  const [busy, setBusy] = useState(false);
  if (!store.editable) return null;
  const me = sheetCreature(creatures, store.id);
  const mine: Whose = me?.whose ?? { character: store.id, name: store.sheet?.name };
  const from = { role: app.player.role, store };
  const run = (fn: () => Promise<unknown>) => {
    setBusy(true);
    void fn()
      .catch((err) => app.showToast((err as Error)?.message || String(err), "error"))
      .finally(() => setBusy(false));
  };
  const put = async (effect: string, on: Whose) => {
    const r = await placeEffect({ name: effect, source: mine, targets: [on] }, from);
    app.showToast(r.text, r.failed ? "error" : "info", r.undo ? { label: "Undo", run: r.undo, done: `${effect} taken back.` } : undefined);
  };
  const contest = async (who: Creature, title: "Grapple" | "Shove", effect: string | undefined) => {
    const skill = skillNamed(store.sheet!, "athletics");
    const card = skill ? await app.roll(store, { kind: "skill", propId: skill._id }) : await app.roll(store, { kind: "formula", formula: "1d20" });
    const total = card?.entries.find((e) => typeof e.total === "number")?.total;
    if (total === undefined) return;
    const cast: Cast = { name: effect ?? title, title, source: mine, dc: Number(total), fresh: true, ask: { contest: true }, strike: effect ? undefined : true, targets: [who.whose] };
    // (The GM's own character: the roll against it waits on the turn order page like any other)
    const r = app.player.role === "GM" ? await resolveCast(cast).then((a) => ({ text: a.text || `Roll for ${who.name} on the turn order page.`, failed: !a.ok })) : await placeEffect(cast, from);
    if (r.text) app.showToast(r.text, r.failed ? "error" : "info");
  };
  const use = (c: Common) => {
    if (c.kind === "help" || c.kind === "grapple" || c.kind === "shove") return setAsking(c.kind);
    if (c.kind === "hide") {
      const skill = skillNamed(store.sheet!, "stealth");
      if (skill) run(() => app.roll(store, { kind: "skill", propId: skill._id }));
      return;
    }
    run(() => put(c.effect!, mine));
  };
  const toggle = () => {
    setOpen(!open);
    writeJSON(OPEN_KEY, !open);
  };
  return (
    <section className={`common-actions ${open ? "" : "folded"}`} aria-label="What anyone can do">
      <button type="button" className="ca-head" aria-expanded={open} onClick={toggle}>
        <Icon name="chevron" size={15} />
        <span>
          <b>What anyone can do</b>
          {open ? null : <span className="muted small"> {COMMON.map((c) => c.name).join(", ")}</span>}
        </span>
      </button>
      {open ? (
        <ul>
          {COMMON.map((c) => (
            <li key={c.name}>
              <span className="ca-text">
                <b>{c.name}</b>
                <span className="muted small">{c.text}</span>
              </span>
              <button type="button" className="small" disabled={busy || app.rolling > 0} onClick={() => use(c)}>
                {c.button}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {asking ? (
        <Choose
          kind={asking}
          creatures={creatures}
          me={me}
          first={asking === "help" ? undefined : aimedAt(aimNow(store.id), creatures)}
          busy={busy}
          onClose={() => setAsking(undefined)}
          onGo={(who, prone) => {
            const kind = asking;
            setAsking(undefined);
            run(() => (kind === "help" ? put("Helped", who.whose) : kind === "grapple" ? contest(who, "Grapple", "Grappled") : contest(who, "Shove", prone ? "Prone" : undefined)));
          }}
        />
      ) : null}
    </section>
  );
}
