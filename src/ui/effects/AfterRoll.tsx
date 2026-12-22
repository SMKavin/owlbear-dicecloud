/**
 * After a roll from a sheet: the effect of the spell or feature goes where
 * it belongs (on the character by itself; for others it asks who), and the
 * card gets buttons for what can still be added to the roll: Guidance's
 * 1d4, Bardic Inspiration, Hex's damage, a smite.
 */
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { Offer } from "../../engine/situation";
import type { CharacterStore } from "../../sheet/store";
import type { OnCharacter } from "../../sheet/onCharacter";
import { titleOf } from "../../rules";
import { type Aftermath, useApp } from "../context";
import { Icon } from "../Icon";
import { type Follow, type MissingDice, endAfter, endingsOf, followOf, missingDice, offerLabel, offerPart, putSelf, stoppedBy } from "./after";
import { type Creature, sheetCreature, useCreatures } from "./creatures";
import { type EffectStart, EffectWindow } from "./EffectWindow";

interface Asking {
  start: EffectStart;
  targets?: string[];
}

const names = (list: readonly string[]) => (list.length < 2 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`);

export function useAfterRoll(store: CharacterStore, on: OnCharacter): { extras?: ReactNode; dialog?: ReactNode } {
  const app = useApp();
  const creatures = useCreatures(store);
  const [asking, setAsking] = useState<Asking>();
  /** What was offered with this card and is used by now, by its place in the list. */
  const [spent, setSpent] = useState<readonly number[]>([]);
  const [rolledDice, setRolledDice] = useState(false);
  /** The choice its dice go by: its effect's, or said here. */
  const [pick, setPick] = useState<string>();
  /** The spell's effect is on somebody by now. */
  const [placed, setPlaced] = useState(false);
  const seen = useRef<string>();
  const now = useRef({ on, creatures });
  now.current = { on, creatures };

  const aftermath = app.aftermath?.store === store ? app.aftermath : undefined;
  const follow = aftermath && followOf(aftermath.after, aftermath.card, store);

  /** Who it's from: the sheet's character. */
  const me = (list: readonly Creature[]) => sheetCreature(list, store.id);

  const ask = (f: Pick<Follow, "start" | "def">, dice?: MissingDice) => {
    const mine = me(now.current.creatures);
    // One creature that's willing: most often it's the caster (Mage Armor)
    const own = f.def.on !== "foe" && f.def.most === 1 && f.def.kind === "spell" && mine ? [mine.key] : f.def.on === "self" && mine ? [mine.key] : undefined;
    // Dice the sheet hadn't, and that decide who it's on, go with it: the attack, Sleep's hit points
    const first = dice?.parts[0];
    setAsking({ start: { ...f.start, dice: first && (first.attack || first.as === "roll") ? dice!.parts : undefined }, targets: own });
  };

  const settle = async ({ after, card }: Aftermath) => {
    const from = { role: app.player.role, store };
    const { on: here, creatures: all } = now.current;
    const mine = me(all);
    const what = endingsOf(after, card);
    const ended = await endAfter(what, [...after.used.map((u) => u.id), ...stoppedBy(after, store)], here, from);
    const over = ended.length ? `${names(ended)} ended.` : "";
    const f = app.settings.placeEffects ? followOf(after, card, store) : undefined;
    if (!f) {
      if (over) app.showToast(over);
      return;
    }
    const whose = { ...(mine?.whose ?? { character: store.id, name: store.sheet?.name }) };
    const others = all.some((c) => c.key !== mine?.key);
    if (f.how === "ask" && others) {
      if (over) app.showToast(over);
      ask(f, missingDice(after, card, store));
      return;
    }
    // Nobody else is here: a spell for friends can only be on the caster, one for enemies on nobody
    if (f.how === "ask" && f.def.on === "foe") {
      if (over) app.showToast(over);
      return;
    }
    if (f.how === "ask" && f.def.picks && !f.start.pick) return ask(f);
    const put = await putSelf(f, whose, from);
    setPlaced(!put.failed);
    const text = f.how === "place" && !put.failed ? `${f.title} is there.` : put.text;
    app.showToast([over, text].filter(Boolean).join(" "), put.failed ? "error" : "info", put.undo ? { label: "Undo", run: put.undo, done: `${f.title} taken back.` } : undefined);
  };

  useEffect(() => {
    if (!aftermath || seen.current === aftermath.card.id) return;
    seen.current = aftermath.card.id;
    setSpent([]);
    setRolledDice(false);
    setPick(undefined);
    setPlaced(false);
    setAsking(undefined);
    settle(aftermath).catch((err) => app.showToast((err as Error)?.message || String(err), "error"));
    // Once for each roll, with what's on the sheet by then
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aftermath]);

  const use = async (offer: Offer, i: number) => {
    if (!aftermath) return;
    const part = offerPart(offer, aftermath.card);
    if (!part) return;
    setSpent((s) => [...s, i]);
    const card = await app.roll(store, { kind: "extra", title: offer.title, subtitle: `for ${aftermath.card.title}`, parts: [part] });
    if (!card) {
      setSpent((s) => s.filter((x) => x !== i));
      return;
    }
    if (offer.once && offer.id) await endAfter([], [offer.id], on, { role: app.player.role, store }).catch(() => []);
    // What it leaves on whoever was hit: a smite's fire
    if (offer.then && creatures.some((c) => c.whose.character !== store.id)) setAsking({ start: { name: offer.then, dc: spellDc(aftermath) } });
  };

  if (!aftermath) return {};
  const offers = aftermath.after.offers.map((offer, i) => ({ offer, i })).filter(({ offer, i }) => !spent.includes(i) && offerPart(offer, aftermath.card));
  const dice = rolledDice ? undefined : missingDice(aftermath.after, aftermath.card, store, pick);
  const canPut = follow && !placed && !asking;
  const extras =
    offers.length || dice || canPut ? (
      <div className="after-roll" role="group" aria-label="What goes with this roll">
        {offers.map(({ offer, i }) => (
          <button key={i} type="button" className="small" disabled={app.rolling > 0} onClick={() => void use(offer, i)}>
            <Icon name="d20" size={13} /> {offerLabel(offer)}
            {offer.when ? <span className="muted"> {offer.when}</span> : null}
          </button>
        ))}
        {dice?.picks ? (
          <select className="small" value={dice.pick} onChange={(e) => setPick(e.target.value)} aria-label={`${dice.title}: which`}>
            {dice.picks.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        ) : null}
        {dice ? (
          <button
            type="button"
            className="small"
            disabled={app.rolling > 0}
            onClick={() => {
              setRolledDice(true);
              void app.roll(store, { kind: "extra", title: dice.title, parts: dice.parts });
            }}
          >
            <Icon name="d20" size={13} /> Roll {dice.label}
          </button>
        ) : null}
        {canPut ? (
          <button type="button" className="small ghost" onClick={() => ask(follow, dice)}>
            <Icon name="sparkle" size={13} /> Put {follow.title} on…
          </button>
        ) : null}
      </div>
    ) : undefined;
  const dialog = asking ? (
    <EffectWindow
      key={`${aftermath.card.id}:${asking.start.name}`}
      asked
      creatures={creatures}
      source={me(creatures)?.key}
      targets={asking.targets}
      start={asking.start}
      store={store}
      title={asking.start.name === follow?.def.name || !asking.start.name ? undefined : `${titleOf(asking.start.name, asking.start.pick)}: on whom?`}
      onPlaced={(with_) => {
        if (asking.start.name !== follow?.def.name) return;
        setPlaced(true);
        setPick(with_);
        if (asking.start.dice) setRolledDice(true);
      }}
      onClose={() => setAsking(undefined)}
    />
  ) : undefined;
  return { extras, dialog };
}

/** The DC of the caster's spells, for what a smite leaves. */
const spellDc = (a: Aftermath): number | undefined => a.store.sheet?.spellGroups.find((g) => g.list?.dc?.value !== undefined)?.list?.dc?.value as number | undefined;
