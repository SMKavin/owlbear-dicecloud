/**
 * After a roll from a sheet: the effect of the spell or feature goes where
 * it belongs (on the character by itself; for others it asks who), an attack
 * or a blast asks who it's for, and the card gets buttons for what can still
 * be added to the roll: Guidance's 1d4, Bardic Inspiration, Hex's damage, a
 * smite.
 */
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { Offer } from "../../engine/situation";
import type { CharacterStore } from "../../sheet/store";
import type { OnCharacter } from "../../sheet/onCharacter";
import { titleOf } from "../../rules";
import { type Aftermath, useApp } from "../context";
import { Icon } from "../Icon";
import { type Follow, type MissingDice, endAfter, endingsOf, followOf, missingDice, offerLabel, offerPart, putSelf, stoppedBy } from "./after";
import { addToCall } from "../../dm/callStore";
import { outcomeText } from "../../dm/calls";
import { THE_GM, ask as askBrowser } from "../../obr/ask";
import { readRules } from "../../obr/openCalls";
import { noteReaction, takesReaction } from "./reaction";
import { readShots } from "../../sheet/shots";
import { getSceneSnapshot } from "../sceneStore";
import { Against } from "./Against";
import { type Creature, sheetCreature, useCreatures } from "./creatures";
import { type EffectStart, EffectWindow } from "./EffectWindow";
import { aimNow, aimedAt } from "./aim";
import { sendStrike } from "./sendStrike";
import { isAimed, strikeOf, withMore } from "./strike";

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
  /** ...or the window that asks for it was answered, at least: as it closes, the state is still the old one. */
  const answered = useRef(false);
  /** When the last roll was made. */
  const rolledAt = useRef(0);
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
    // ...and one enemy: whoever it's aimed at
    const target = f.def.on === "foe" ? aimedAt(aimNow(store.id), now.current.creatures) : undefined;
    // Dice the sheet hadn't, and that decide who it's on, go with it: the attack, Sleep's hit points
    const first = dice?.parts[0];
    setAsking({ start: { ...f.start, dice: first && (first.attack || first.as === "roll") ? dice!.parts : undefined }, targets: own ?? (target ? [target.key] : undefined) });
  };

  /** An attack goes to its target. Without one, or for a blast, who it's for is asked under its card. */
  const aim = (after: Aftermath["after"], card: Aftermath["card"]) => {
    if (card.visibility === "self" || !store.editable || !readRules(getSceneSnapshot().metadata).targets) return;
    const strike = strikeOf(after, card, store, app.settings.placeEffects);
    app.setStrike(strike);
    const list = now.current.creatures;
    const target = strike && !strike.heals && isAimed(strike) ? aimedAt(aimNow(store.id), list) : undefined;
    if (!strike || !target) return;
    sendStrike(strike, me(list), Array<Creature>(strike.shots.length).fill(target), { role: app.player.role, store })
      .then(app.setStrike)
      .catch((err) => app.showToast((err as Error)?.message || String(err), "error"));
  };

  const settle = async ({ after, card, aimed }: Aftermath) => {
    const from = { role: app.player.role, store };
    const { on: here, creatures: all } = now.current;
    const mine = me(all);
    if (!aimed) aim(after, card);
    // Shield, an opportunity attack: that was its reaction
    if (after.did && here.combatant && store.editable && readRules(getSceneSnapshot().metadata).reactions && takesReaction(store.prop(after.did.propId))) {
      void noteReaction({ combatant: here.combatant, character: store.id }, true, app.player.role).catch(() => undefined);
    }
    const what = endingsOf(after, card);
    const ended = await endAfter(what, [...after.used.map((u) => u.id), ...stoppedBy(after, store)], here, from);
    const over = ended.length ? `${names(ended)} ended.` : "";
    const f = app.settings.placeEffects ? followOf(after, card, store) : undefined;
    // (Whatever nobody says any more of who it's on: DiceCloud's copy is on the character, for as long as it lasts)
    if (!f) {
      store.keepTime();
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
      store.keepTime();
      if (over) app.showToast(over);
      return;
    }
    if (f.how === "ask" && f.def.picks && !f.start.pick) return ask(f);
    const put = await putSelf(f, whose, from);
    if (put.failed) store.keepTime();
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
    // Nobody will be asked about the one before any more
    if (!answered.current && rolledAt.current) store.keepTime(rolledAt.current);
    answered.current = false;
    rolledAt.current = aftermath.card.time;
    setAsking(undefined);
    settle(aftermath).catch((err) => app.showToast((err as Error)?.message || String(err), "error"));
    // Once for each roll, with what's on the sheet by then
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aftermath]);

  /** Bardic Inspiration on the attack, Sneak Attack's dice on its damage: it counts for whoever that attack is for. */
  const addMore = async (part: NonNullable<ReturnType<typeof offerPart>>, card: Aftermath["card"], title: string) => {
    const strike = app.strike;
    if (!strike) return;
    const d20 = part.to?.kind === "attack" ? card.entries.find((e) => e.kind === "attack" && typeof e.total === "number") : undefined;
    const dealt = part.to ? [] : readShots(card).shots.flatMap((s) => s.full);
    const more = { toHit: d20 ? Number(d20.total) : undefined, dealt: dealt.length ? dealt : undefined };
    if (more.toHit === undefined && !more.dealt) return;
    if (!strike.sent) return app.setStrike(withMore(strike, more));
    const { about } = strike.sent;
    if (!about) return;
    if (app.player.role === "GM") {
      const c = await addToCall(about, { ...more, title });
      if (c?.done) app.showToast(c.done.lines.join(" ") || (outcomeText(c) ?? ""));
      return;
    }
    const a = await askBrowser(THE_GM, { op: "more", call: about, ...more, title });
    if (!a.ok) throw new Error(a.text ?? "It couldn't be added.");
    if (a.text) app.showToast(a.text);
  };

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
    await addMore(part, card, offer.title).catch((err) => app.showToast((err as Error)?.message || String(err), "error"));
    // What it leaves on whoever was hit: a smite's fire
    if (offer.then && creatures.some((c) => c.whose.character !== store.id)) setAsking({ start: { name: offer.then, dc: spellDc(aftermath) } });
  };

  if (!aftermath) return {};
  const offers = aftermath.after.offers.map((offer, i) => ({ offer, i })).filter(({ offer, i }) => !spent.includes(i) && offerPart(offer, aftermath.card));
  const dice = rolledDice ? undefined : missingDice(aftermath.after, aftermath.card, store, pick);
  const canPut = follow && !placed && !asking;
  const against = app.strike ? <Against key={app.strike.card} strike={app.strike} by={me(creatures)} creatures={creatures} store={store} onChange={app.setStrike} /> : null;
  const extras =
    offers.length || dice || canPut || against ? (
      <div className="after-roll" role="group" aria-label="What goes with this roll">
        {against}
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
              void app.roll(store, { kind: "extra", title: dice.title, parts: dice.parts, aimed: true }).then((card) => card && aim(aftermath.after, card));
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
        answered.current = true;
        setPlaced(true);
        setPick(with_);
        if (asking.start.dice) setRolledDice(true);
      }}
      onClose={() => {
        setAsking(undefined);
        if (!answered.current && asking.start.name === follow?.def.name) store.keepTime();
      }}
    />
  ) : undefined;
  return { extras, dialog };
}

/** The DC of the caster's spells, for what a smite leaves. */
const spellDc = (a: Aftermath): number | undefined => a.store.sheet?.spellGroups.find((g) => g.list?.dc?.value !== undefined)?.list?.dc?.value as number | undefined;
