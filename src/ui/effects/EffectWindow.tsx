/**
 * The one window for putting an effect on creatures, wherever it's opened:
 * the sheet, the turn order, a monster, the party list, or after a spell was
 * cast. Pick something from the 2014 rules (or make it up), say who it's on,
 * and it's there with everything it does. What they can save against, or an
 * attack can miss, waits for those rolls first (dm/callStore.ts): the DM sees
 * its card here, a player only says who it's on.
 */
import { useEffect, useMemo, useState } from "react";
import { DURATIONS } from "../../dm/combat";
import { hitEntries, hitText, rollHit, shotsFrom, timesOf } from "../../dm/casting";
import { type Call, type Parts, decidesAnything, decidesOf, scaledHit } from "../../dm/calls";
import { type NewCall, findCall, openCall, rollAttacksOf, undoCall } from "../../dm/callStore";
import { saidInFull } from "../../dm/useCast";
import { conditionLabel } from "../../dm/conditionNames";
import { getMonster } from "../../dm/library";
import { madeInstead, settleChanged } from "../../dm/requests";
import { cardSharing } from "../../dm/tokens";
import { cardOf } from "../../dm/rolls";
import { type Cast, type CastAsk, type Harm, type Shot, THE_GM, ask } from "../../obr/ask";
import { publishCard } from "../../obr/rollLog";
import {
  ABILITIES,
  type Ability,
  type Again,
  type EffectDef,
  type Fx,
  type Section,
  againLine,
  againOf,
  concOf,
  condsOf,
  findDef,
  growsWithSlot,
  heldBy,
  hitOf,
  isInstant,
  saveOf,
  lasts,
  lastsLine,
  linesOf,
  mostOf,
  paramsOf,
  roundsOf,
  sameEffect,
  titleOf,
} from "../../rules";
import type { ExtraPart } from "../../sheet/rollJobs";
import { perRay, readShots } from "../../sheet/shots";
import type { CharacterStore } from "../../sheet/store";
import { rollGift } from "../../sheet/ownEffects";
import { useApp } from "../context";
import { Dialog, TokenPicture } from "../components";
import { useDmSettings, useMonster, useScene, useSelection } from "../dm/hooks";
import { readRules } from "../../obr/openCalls";
import { CallCard, useCalls } from "./CallCards";
import { type Caster, casterOfMonster, casterOfSheet, dcFor, numFor, pickFor } from "./caster";
import { type Creature, sheetCreature } from "./creatures";
import { EffectPicker, rememberEffect } from "./EffectPicker";
import { EMPTY_OWN, OwnFields, draftOf, ownFx } from "./OwnFields";
import { type Placed, placeEffect } from "./place";
import { likelyFrom, reachesInto } from "./quick";
import { askingWords, howMany, kindText, listNames } from "./words";

/** What the window starts from: a spell being cast, or one somebody concentrates on. */
export interface EffectStart {
  name?: string;
  pick?: string;
  level?: number;
  num?: number;
  dc?: number;
  /** The spell on the sheet, for the list it's on. */
  propId?: string;
  /** What its caster rolled: the attack, or how many hit points of creatures. */
  rolled?: Cast["rolled"];
  /** The damage it dealt, all in all. */
  damage?: number;
  /** ...and to whom: each of its attacks, or one blast for everybody. */
  dealt?: Shot[];
  /** What its card asks of them, for what the library doesn't know. */
  ask?: CastAsk;
  /** Still to be rolled from the sheet, as it decides who it's on: the attack, or how many hit points of creatures. */
  dice?: ExtraPart[];
  /** A monster's own action, read from its stat block: it isn't in the library. */
  def?: EffectDef;
  /** The attack it comes with was rolled already. */
  landed?: boolean;
  /** The save against it, and how long it lasts, as the stat block has them. */
  save?: Ability;
  rounds?: number | null;
  countOn?: "source" | "target";
  when?: "start" | "end";
  /** As a player filled it in: what one they made up does and gives, whether it needs concentration, the save that ends it, and their note. */
  own?: Fx;
  conds?: readonly string[];
  conc?: boolean;
  again?: Again;
  note?: string;
  /** The attack it comes with, as the DM's browser keeps it (Cast.follows). */
  follows?: string;
}

/** The window as it was for this cast. */
export const startOf = (c: Omit<Cast, "targets">): EffectStart => ({ name: c.name, pick: c.pick, level: c.level, num: c.num, dc: c.dc, rounds: c.rounds, countOn: c.countOn, when: c.when, own: c.own, conds: c.conds, conc: c.conc, again: c.again, note: c.note });

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const NOBODY: Caster = {};

/** A player whose DM lets them roll the monsters' saves against their spell. */
async function rollFor(call: string): Promise<string> {
  const a = await ask(THE_GM, { op: "rollfor", call });
  if (!a.ok) throw new Error(a.text ?? "The GM rolls for them.");
  return a.text ?? "Rolled.";
}

/** GM: a player's request, the way the GM wants it. */
async function answerWith(request: Call, cast: Cast): Promise<Placed> {
  const done = await settleChanged(request, cast);
  return { text: done.lines.join(" "), undo: () => undoCall(request.id) };
}

/** GM: what it waits for, in the window it was cast from. It closes once that's settled. */
function Waiting({ ids, title, onClose }: { ids: readonly string[]; title: string; onClose: () => void }) {
  const app = useApp();
  const calls = useCalls();
  const [seen, setSeen] = useState(false);
  const mine = calls.filter((c) => ids.includes(c.id));
  const open = mine.filter((c) => !c.done);
  const over = seen && !open.length;
  useEffect(() => {
    if (mine.length) setSeen(true);
  }, [mine.length]);
  useEffect(() => {
    if (!over) return;
    const lines = mine.flatMap((c) => c.done?.lines ?? []);
    const back = mine.filter((c) => c.done?.hp?.length || c.done?.made?.length);
    if (lines.length) app.showToast(lines.join(" "), "info", back.length ? { label: "Undo", run: () => Promise.all(back.map((c) => undoCall(c.id))), done: `${title} taken back.` } : undefined);
    onClose();
    // Once, when the last of them is settled
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [over]);
  return (
    <Dialog
      title={title}
      onClose={onClose}
      className="effect-dialog"
      actions={
        <button type="button" onClick={onClose} title="It stays at the top of the turn order until it's settled">
          Close, it waits in the turn order
        </button>
      }
    >
      <div className="calls">
        {open.map((c) => (
          <CallCard key={c.id} call={c} bare />
        ))}
      </div>
    </Dialog>
  );
}

/** What the one it's from brings to it. */
export function useCaster(source: Creature | undefined, store: CharacterStore | undefined, spellId: string | undefined): Caster {
  const monster = useMonster(source?.monsterId);
  const sheet = store?.sheet;
  return useMemo(() => {
    if (!source) return NOBODY;
    if (sheet && source.whose.character === store!.id) return casterOfSheet(store, spellId);
    return source.monsterId ? casterOfMonster(monster) : (source.caster ?? NOBODY);
  }, [source, sheet, store, spellId, monster]);
}

/** GM: the conditions each of these can't have, by its stat block. */
function useImmunities(targets: readonly Creature[]): ReadonlyMap<string, readonly string[]> {
  const ids = [...new Set(targets.flatMap((t) => t.monsterId ?? []))].sort().join("\n");
  const [known, setKnown] = useState<ReadonlyMap<string, readonly string[]>>(new Map());
  useEffect(() => {
    if (!ids) return;
    let alive = true;
    void Promise.all(ids.split("\n").map(async (id) => [id, (await getMonster(id).catch(() => undefined))?.conditionImmunities ?? []] as const)).then((list) => alive && setKnown(new Map(list)));
    return () => {
      alive = false;
    };
  }, [ids]);
  return known;
}

export interface EffectWindowProps {
  creatures: readonly Creature[];
  /** Chosen from the start, by key. */
  targets?: readonly string[];
  source?: string;
  start?: EffectStart;
  /** It was just cast from the sheet: only who it's on is asked. */
  asked?: boolean;
  /** Only its damage or healing, for one that's there already: Spiritual Weapon's next attack. */
  hitOnly?: boolean;
  /** The part of the library to begin with. */
  section?: Section;
  /** The sheet it's opened from. */
  store?: CharacterStore;
  title?: string;
  /** Another way to add one, at the end of the list. */
  more?: { label: string; run: () => void };
  /** GM: a player asked for it. What's put on here is the answer to that. */
  request?: Call;
  onClose: () => void;
  /** It's on somebody now, with this choice. */
  onPlaced?: (pick?: string) => void;
}

/** What the window asks once something was cast from a sheet. */
function askedTitle(name: string, is: { onlyPick: boolean; place: boolean; attack: boolean; save: boolean; heals: boolean }): string {
  if (is.onlyPick) return `${name.replace(/ \([^)]*\)$/, "")}: choose one`;
  if (is.place) return name;
  if (is.heals) return `Who does ${name} heal?`;
  if (is.attack) return `Who is ${name} aimed at?`;
  return is.save ? `Who has to save against ${name}?` : `Who is ${name} on?`;
}

export function EffectWindow({ creatures, targets: firstTargets = [], source: firstSource, start, asked, hitOnly, section, store, title, more, request, onClose, onPlaced }: EffectWindowProps) {
  const app = useApp();
  const gm = app.player.role === "GM";
  const [settings] = useDmSettings();
  const selection = useSelection();
  const rules = readRules(useScene().metadata);
  const [def, setDef] = useState<EffectDef | undefined>(() => (start?.own ? undefined : (start?.def ?? findDef(start?.name)?.def)));
  const [began] = useState(def);
  /** The name of one somebody makes up. */
  const [ownName, setOwnName] = useState<string | undefined>(() => (start?.name && (start.own || !findDef(start.name)) ? start.name : undefined));
  const [draft, setDraft] = useState(() => (start?.own ? draftOf(start.own, start.conds) : EMPTY_OWN));
  const [pick, setPick] = useState<string | undefined>(() => start?.pick ?? findDef(start?.name)?.pick);
  const [level, setLevel] = useState<number | undefined>(start?.level);
  const [numTyped, setNumTyped] = useState<string>();
  const [dcTyped, setDcTyped] = useState<string>();
  const [picked, setPicked] = useState<readonly string[]>(firstTargets);
  const [from, setFrom] = useState<string | undefined>(firstSource);
  /** Undefined: as the library says. null: until it's removed. */
  const [rounds, setRounds] = useState<number | null | undefined>(start?.rounds);
  const [changeLength, setChangeLength] = useState(!!request && start?.rounds !== undefined);
  const [when, setWhen] = useState<"start" | "end" | undefined>(start?.when);
  const [countOn, setCountOn] = useState<"source" | "target" | undefined>(start?.countOn);
  const [conc, setConc] = useState(!!start?.conc);
  /** A save that ends it, for what the library has none for. */
  const [endSave, setEndSave] = useState<Ability | "">(start?.again?.save ?? "");
  const [endAt, setEndAt] = useState<"start" | "end">(start?.again?.at === "start" ? "start" : "end");
  const [note, setNote] = useState(start?.note ?? "");
  const [secret, setSecret] = useState(false);
  const [remind, setRemind] = useState(false);
  const [deal, setDeal] = useState(true);
  /** Which creature each ray or dart is for, by its place, where somebody chose. */
  const [aims, setAims] = useState<Readonly<Record<number, string>>>({});
  /** GM: what it waits for now that it's cast, shown here instead of the rest. */
  const [waiting, setWaiting] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState(false);

  const byKey = useMemo(() => new Map(creatures.map((c) => [c.key, c])), [creatures]);
  // Someone may leave while this is open
  const targets = picked.flatMap((k) => byKey.get(k) ?? []);
  const custom = !def && ownName !== undefined;
  const self = def?.on === "self";
  /** A player puts something on somebody else: it's from their own character. */
  const onOthers = !gm && targets.some((t) => !t.mine);
  const ofTheirs = onOthers && from === undefined ? ((store && sheetCreature(creatures, store.id)) || creatures.find((c) => c.mine)) : undefined;
  // Rage, Shield, Dodge: from whoever they're on
  const source = byKey.get(from ?? "") ?? (self && targets.length === 1 ? targets[0] : ofTheirs);
  const caster = useCaster(source, store, start?.propId);
  const receiver = useCaster(def?.numOf === "target" ? targets[0] : undefined, store, undefined);

  // --- What it is, with the choices made so far ----------------------------
  /** Its numbers, unless another one was chosen instead. */
  const asStarted = def === began ? start : undefined;
  const chosenPick = pick ?? pickFor(def, caster) ?? def?.picks?.[0];
  const numText = def?.num === undefined ? undefined : (numTyped ?? (asStarted?.num !== undefined ? String(asStarted.num) : numFor(def, def.numOf === "target" ? receiver : caster, start?.damage)) ?? String(def.numDefault ?? 0));
  const numRolls = /d/i.test(numText ?? "");
  const num = numText === undefined ? undefined : numRolls ? def!.numDefault : Math.trunc(Number(numText.replace("−", "-"))) || 0;
  const p = def && paramsOf(def, { pick: chosenPick, level, num });
  const hit = def && p ? hitOf(def, p) : undefined;
  const grows = !!def && !!p && growsWithSlot(def, p);
  const instant = !!def && (!!hitOnly || isInstant(def, p));
  const place = !!def && def.on === "none" && !instant;
  const reaches = !!def && !!p && place && reachesInto(def, p);
  const itsAgain = def && p ? againOf(def, p) : undefined;
  /** A monster's poison, a dragon's fear: which save ends it, and when, isn't in the library. */
  const asksEnd = !instant && !place && !itsAgain && (custom || def?.kind === "condition");
  const given: Again | undefined = asksEnd && endSave ? { save: endSave, at: endAt } : undefined;
  const again = given ?? itsAgain;
  /** The stat block's own words, as long as nothing else was chosen. */
  const made = !!def && def === start?.def;
  const decided = decidesOf(def, p, hit);
  // (A weapon's own attack was rolled by whoever swung it)
  if (decided.attack === "weapon" && !start?.dealt?.some((x) => x.toHit !== undefined)) decided.attack = undefined;
  if (made || (!!def && def === findDef(start?.name)?.def) || start?.ask) {
    decided.save ??= start?.save ?? start?.ask?.save;
    decided.attack ??= start?.ask?.attack;
    if (start?.landed) decided.attack = undefined;
  }
  const hasSave = !!decided.save || !!hit?.save || !!again?.save || !!again?.check;
  const attackOnly = !hasSave && !!decided.attack;
  const asksDc = (hasSave && !given) || (gm && attackOnly);
  const dc = dcTyped !== undefined ? (/^\s*[+-]?\d+\s*$/.test(dcTyped) ? Number(dcTyped) + (attackOnly ? 8 : 0) : undefined) : (asStarted?.dc ?? dcFor(def, caster));
  const needsConc = custom ? conc && !!source : !!def && !!p && concOf(def, p);
  const most = def && p ? mostOf(def, p.level) : undefined;
  const ruleRounds = def && p ? roundsOf(def, p) : undefined;
  const lasting = rounds === undefined ? (custom ? 10 : ruleRounds) : (rounds ?? undefined);
  const own = custom ? ownFx(draft) : undefined;
  /** What the dice of its damage need, when the effect itself doesn't ask for a number. */
  const hitNum = def?.num === undefined && !!hit && /\bnum\b/.test(hit.dice);
  const castMod = hitNum ? (numTyped !== undefined ? Math.trunc(Number(numTyped.replace("−", "-"))) || 0 : (caster.cast ?? 3)) : 0;
  const told = { pick: p?.pick || undefined, level: grows ? p?.level : undefined };
  const hitTold = { ...told, level: p?.level, num: hitNum ? castMod : (num ?? caster.cast ?? 0), characterLevel: caster.level };
  const heading = made ? def.name : def ? titleOf(def.name, p?.pick) : (ownName?.trim() ?? "");

  // --- Who ------------------------------------------------------------------
  // (A spell with a save of its own for the damage, and another for the effect: they're asked for apart)
  const itsSave = def && p ? saveOf(def, p) : undefined;
  const twoSaves = !!itsSave && !!hit?.save && itsSave !== hit.save;
  /** It does something to their hit points: rolled already on the caster's sheet, or here. */
  const deals = !!start?.dealt?.length || (!!hit && !hit.what && !asked && !(request && asStarted) && (gm || instant) && (!place || reaches));
  const rays = def && hit && !hit.heal ? timesOf(def, hitTold) : 1;
  const dealt = start?.dealt && perRay(start.dealt, rays);
  /** How many of them there are to aim: each ray or dart goes to one creature. */
  const shots = Math.max(rays, dealt?.length ?? 1);
  const aimed = (i: number): Creature | undefined => (aims[i] && targets.find((t) => t.key === aims[i])) || targets[i % Math.max(1, targets.length)];
  /** Who it's for: everyone, or one for each ray. */
  const aimedAt = shots > 1 && targets.length ? Array.from({ length: shots }, (_, i) => aimed(i)!) : targets;
  const conds = def && p ? condsOf(def, p) : draft.conds;
  const immunities = useImmunities(gm && conds.length ? targets : []);
  const immune = targets.flatMap((t) => {
    const cant = conds.filter((c) => t.monsterId && immunities.get(t.monsterId)?.includes(c));
    return cant.length ? [`${t.name} can't be ${listNames(cant)}`] : [];
  });

  const choose = (d: EffectDef, choice?: string) => {
    setDef(d);
    setOwnName(undefined);
    setPick(choice);
    setLevel(undefined);
    setNumTyped(undefined);
    setDcTyped(undefined);
    setRounds(undefined);
    setChangeLength(false);
    setWhen(undefined);
    setCountOn(undefined);
    setAims({});
    setEndSave("");
    // On whoever does it (Rage, Dodge)
    const doer = byKey.get(from ?? "");
    if (d.on === "self" && !picked.length && doer) setPicked([doer.key]);
    if (from !== undefined) return;
    const by = likelyFrom(d, targets, { creatures, store, gm, pick: choice });
    if (!by) return;
    setFrom(by.key);
    // Who made it isn't in it
    if (d.on === "none") setPicked(picked.filter((k) => k !== by.key));
  };
  const makeUp = (name: string) => {
    setDef(undefined);
    setOwnName(name);
    setRounds(undefined);
    setChangeLength(false);
  };
  const toggle = (key: string) => setPicked((t) => (t.includes(key) ? t.filter((x) => x !== key) : most === 1 && !self ? [key] : [...t, key]));

  // --- Doing it ----------------------------------------------------------------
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
  const roller = () => {
    const share = gm && !store ? cardSharing(settings.rollVisibility) : { visibility: app.visibility === "blind" ? ("gm" as const) : app.visibility };
    return { inst: { id: source?.key ?? "dm", name: source?.name ?? store?.sheet?.name ?? "DM" }, player: app.player, ...share, ...(secret ? { visibility: "self" as const } : {}) };
  };
  /** Its dice, thrown here for everyone to see: nobody's hit points change yet. */
  const throwDice = (): Shot[] => {
    const r = def && rollHit(def, hitTold);
    if (!r) return [];
    const card = cardOf(roller(), heading, hitEntries(r), saveWords);
    void publishCard(card, app.player);
    app.showCard(card);
    return shotsFrom(r);
  };
  const saveWords = hit?.save && dc !== undefined ? `DC ${dc} ${cap(hit.save)} save` : undefined;

  /** What only the GM sees is kept in the turn order: a sheet is its player's. */
  const cantHide = gm && secret ? [...targets, ...(place && source ? [source] : [])].filter((c) => !c.fighting) : [];
  const missing = !def && !custom ? "Choose an effect" : custom && !ownName!.trim() ? "Give it a name" : own?.bad ? "Check the numbers" : place && !source && !(reaches && targets.length) ? "Say who cast it" : !place && !targets.length && !(instant && hit) ? "Choose who it's on" : !gm && !source?.mine && targets.some((t) => !t.mine) ? "Say it's from your character" : cantHide.length ? `${listNames(cantHide.map((c) => c.name))} ${cantHide.length > 1 ? "aren't" : "isn't"} in the turn order` : undefined;
  const nothing = instant && !hit;

  /** `straight`: it's on them already, with nothing to roll first. */
  const submit = (straight = false) =>
    attempt(async () => {
      if (missing || (!def && !custom)) return;
      const said: string[] = [];
      const undo: (() => Promise<unknown>)[] = [];
      let failed = false;
      if (def && !made) rememberEffect(def.name);
      // Its caster's sheet had no dice for it: they're thrown now, as it's known who it's for
      let rolled = start?.rolled;
      let fresh = dealt;
      if (start?.dice && store && targets.length) {
        const card = await app.roll(store, { kind: "extra", title: heading, parts: start.dice, aimed: true });
        if (!card) return;
        const pool = hit?.what ? card.entries.find((e) => e.kind === "roll")?.total : undefined;
        if (pool !== undefined) rolled = { ...rolled, pool: Number(pool) };
        const read = readShots(card).shots;
        if (read.length) fresh = perRay(read, rays);
      } else if (instant && !gm && !fresh) fresh = throwDice();
      else if (instant && !targets.length) throwDice();
      const total = fresh?.reduce((n, x) => n + x.full.reduce((m, d) => m + d.amount, 0), 0);

      const rolledNum = numRolls ? rollGift(numText!).total : def?.numFrom === "damage" && numTyped === undefined && total !== undefined ? total : num;
      const cast: Omit<Cast, "targets"> = {
        name: def?.name ?? ownName!.trim(),
        ...told,
        num: def?.num !== undefined ? rolledNum : undefined,
        dc: hasSave ? dc : undefined,
        own: own?.fx,
        again: given,
        conds: custom && draft.conds.length ? draft.conds : undefined,
        note: note.trim() || undefined,
        rounds: rounds !== undefined ? rounds : custom ? 10 : undefined,
        conc: custom ? conc && !!source : undefined,
        secret: (gm && secret) || undefined,
        remind: (gm && remind) || undefined,
        countOn,
        when,
        rolled,
        source: source?.whose,
        follows: asStarted?.follows,
      };
      // What a stat block says goes with it: nobody else can look it up
      if (made && p) Object.assign(cast, saidInFull(def, p, { note, rounds, countOn, when }));
      const put = async (c: Omit<Cast, "targets">, on: readonly Creature[]) => {
        const full = { ...c, targets: on.map((x) => x.whose) };
        const r: Placed = request && !c.place ? await answerWith(request, full) : await placeEffect(full, { role: app.player.role, store });
        if (r.undo) undo.push(r.undo);
        failed ||= !!r.failed;
        return r;
      };
      if (!instant) {
        // Its caster has it there already: somebody else is in it now, for as long as it lasts
        const there = place && targets.length ? source?.places?.find((x) => sameEffect(x.name, def!.name)) : undefined;
        if (there && rounds === undefined) cast.rounds = there.left ?? null;
        // A web, a wall: how long it's there is kept with its caster
        if (place && source && !there) {
          const r = await put({ ...cast, place: true }, [source]);
          said.push(r.failed ? r.text : `${heading} is there${lasting ? ` for ${lasts(lasting)}` : ""}.`);
        }
      }
      if (self && !instant && targets.length > 1 && from === undefined) for (const t of targets) said.push((await put({ ...cast, source: t.whose }, [t])).text);
      else if (targets.length && (!place || reaches)) {
        const calls = gm && !straight ? callsFor(cast, fresh) : [];
        if (calls.length) {
          const open: string[] = [];
          for (const c of calls) {
            // (What comes of a player's own spell is told to them, unless that gives something away)
            let call = await openCall(request && !secret && targets.every((t) => !t.hidden) ? { ...c, player: request.player } : c);
            // The DM's own spell: casting it is the attack
            if (c.attack?.bonus !== undefined && !c.harm?.dealt) {
              await rollAttacksOf(call.id);
              call = (await findCall(call.id)) ?? call;
            }
            if (!call.done) open.push(call.id);
            else {
              said.push(...call.done.lines);
              if (call.done.hp?.length || call.done.made?.length) undo.push(() => undoCall(call.id));
            }
          }
          if (request) await madeInstead(request, heading, { secret, rolls: calls.some(decidesAnything) });
          if (open.length) {
            if (said.length) app.showToast(said.join(" "));
            onPlaced?.(p?.pick || undefined);
            return setWaiting(open);
          }
        } else {
          const r = await put({ ...cast, fresh: asked || instant || undefined, dealt: fresh?.length ? fresh : undefined, ask: start?.ask }, aimedAt);
          said.push(r.text);
          // What's added to it later (Hex's dice) goes the same way
          if (r.about && fresh?.length) app.setStrike({ card: r.about, title: heading, shots: fresh, sent: { text: r.text, about: r.about, targets: aimedAt.map((t) => t.whose) } });
          if (r.call) {
            // The DM lets whoever cast it roll for the monsters
            const call = r.call;
            app.showToast(said.join(" "), "info", { label: "Roll their saves", busy: "Rolling…", run: () => rollFor(call) });
            onPlaced?.(p?.pick || undefined);
            return onClose();
          }
        }
      }
      if (request && !failed) await madeInstead(request, heading, { secret });
      if (said.length) app.showToast(said.filter(Boolean).join(" "), failed ? "error" : "info", undo.length ? { label: "Undo", run: () => Promise.all(undo.map((u) => u())), done: `${heading} taken back.` } : undefined);
      if (!failed) onPlaced?.(p?.pick || undefined);
      onClose();
    });

  /** GM: what has to be known first, and what it deals. Nothing: it's simply on them. */
  const callsFor = (cast: Omit<Cast, "targets">, dealtNow: readonly Shot[] | undefined): NewCall[] => {
    const parts: Parts = {};
    if (decided.attack) parts.attack = { how: decided.attack, bonus: dc !== undefined && decided.attack !== "weapon" ? dc - 8 : undefined };
    if (decided.save) parts.asked = { kind: "save", ability: decided.save, magic: def?.kind === "spell" || undefined };
    if (decided.pool) parts.pool = { dice: def && scaledHit(def, hitTold)?.dice, total: cast.rolled?.pool };
    const by = decided.attack && (hit?.attack || !hit) ? ("attack" as const) : (hit?.save ?? (hit ? undefined : decided.save)) ? ("save" as const) : undefined;
    const harm: Harm | undefined =
      !deals || !deal
        ? undefined
        : dealtNow?.length
          ? { by, dealt: [...dealtNow], half: hit?.half ?? start?.ask?.half, plain: hit ? hit.plain : start?.ask?.plain }
          : def && hit && !hit.what
            ? { by, dice: scaledHit(def, hitTold), half: hit.half, plain: hit.plain }
            : undefined;
    const about = { title: heading, source: source?.whose, dc, secret: secret || undefined };
    const effect = instant ? undefined : { ...cast, rolled: undefined };
    // (Someone who jumps back from a wall of fire is still in it)
    const stays = (!instant && !itsSave && !!hit?.save && !!decided.save && !start?.save && !start?.ask?.save) || undefined;
    if (twoSaves && harm) {
      return [
        { ...about, asked: { kind: "save", ability: hit!.save!, magic: parts.asked?.magic }, harm: { ...harm, by: "save" }, targets: targets.map((t) => t.whose) },
        { ...about, ...parts, cast: effect, targets: targets.map((t) => t.whose) },
      ];
    }
    if (!decided.attack && !decided.save && !decided.pool && !harm) return [];
    return [{ ...about, ...parts, harm, cast: effect, stays, numFromHarm: (def?.numFrom === "damage" && numTyped === undefined && !dealtNow?.length) || undefined, targets: aimedAt.map((t) => t.whose) }];
  };

  if (waiting.length) return <Waiting ids={waiting} title={heading} onClose={onClose} />;

  if (!def && !custom) {
    return (
      <Dialog title={title ?? (request ? "Put on something else" : "Add an effect")} onClose={onClose} className="effect-dialog dialog-tall">
        <EffectPicker section={section} onChoose={choose} onMake={makeUp} more={more} />
      </Dialog>
    );
  }

  // --- What's shown ----------------------------------------------------------
  /** A spell on its caster, just cast: only its choice is left. */
  const onlyPick = !!asked && ((self && targets.length > 0) || (place && !reaches));
  const lines = [...(def && p ? linesOf(def, p, hasSave ? dc : undefined) : []), ...(given ? [againLine(given, dc)!] : [])];
  const gives = conds.filter((c) => c !== def?.name.toLowerCase());
  const stops = source?.concentration && needsConc && !sameEffect(source.concentration, def ? heldBy(def.name) : heading) ? source.concentration : undefined;
  const wantsSource = custom || onOthers || place || needsConc || hasSave || !!def?.mine || (gm && !self && (def?.kind === "spell" || (def?.num !== undefined && !!def.numFrom)));
  const words = hit && def ? hitText(def, hitTold) : undefined;
  const fighting = creatures.filter((c) => c.fighting);
  const others = creatures.filter((c) => !c.fighting);
  const selected = creatures.filter((c) => c.token && selection.includes(c.token) && !targets.includes(c));
  const askNum = !asked && (def?.num !== undefined || hitNum);
  const heals = hit ? !!hit.heal : !!start?.dealt?.[0]?.full[0]?.heal;
  /** A player's, with nothing to roll first: whoever has the say about them is asked. */
  const asking = gm || instant || decided.save || decided.attack || decided.pool ? undefined : askingWords(targets);
  const goLabel = (() => {
    if (busy) return "One moment…";
    if (missing) return missing;
    const names = (list: readonly Creature[]) => (list.length === 1 ? list[0].name : `${list.length} creatures`);
    if (instant && !targets.length) return `Roll ${words}`;
    if (heals && instant) return `Heal ${names(targets)}`;
    if (asked && decided.attack) return `${start?.dice ? "Roll to hit" : "Aim it at"} ${names(targets)}`;
    if (asked && decided.save) return targets.length === 1 ? `${targets[0].name} has to save` : `${targets.length} creatures have to save`;
    if (place && !targets.length) return "Put it there";
    if (asking) return asking.button || "The GM isn't here";
    return `${asked || !(instant || decided.save || decided.attack || decided.pool) ? "Put it on" : def?.kind === "spell" ? "Cast it on" : "Use it on"} ${names(targets)}`;
  })();
  /** Who rolls what, for players: they only say who has to. */
  const whoRolls = asked && decided.save && !gm ? `The GM rolls for monsters.${rules.saves === "player" ? " Players roll for their own characters." : ""}` : undefined;
  const sourceField = (
    <>
      <label className="ed-label" htmlFor="ew-from">
        From
      </label>
      <div>
        <select id="ew-from" value={source?.key ?? ""} onChange={(e) => setFrom(e.target.value)}>
          <option value="">Nobody in particular</option>
          {creatures.map((c) => (
            <option key={c.key} value={c.key}>
              {c.name}
            </option>
          ))}
        </select>
        {stops ? <div className="hint small">{`${source!.name} stops concentrating on ${stops}.`}</div> : null}
        {!source && !custom && def && p && concOf(def, p) ? <div className="hint small">Say who cast it, and it ends with their concentration.</div> : null}
      </div>
    </>
  );
  const chip = (c: Creature) => {
    const is = targets.includes(c);
    return (
      <button key={c.key} type="button" className={`chip ew-target ${is ? "on" : ""} ${c.out ? "faded" : ""}`} aria-pressed={is} onClick={() => toggle(c.key)}>
        <TokenPicture src={c.image} name={c.name} size={18} />
        {c.name}
        {c.mine && !gm ? <span className="small ew-you"> (you)</span> : null}
      </button>
    );
  };

  return (
    <Dialog
      title={title ?? (request ? `Change what ${request.player?.name ?? "they"} asked for` : asked && def ? askedTitle(heading, { onlyPick: onlyPick && !!def.picks, place: def.on === "none" && !instant, attack: !!decided.attack, save: !!decided.save && instant, heals: heals && instant }) : "Add an effect")}
      onClose={onClose}
      className="effect-dialog"
      actions={
        <>
          {asked ? (
            <button type="button" onClick={onClose} title="It isn't put on anyone. You can still add it later">
              Skip
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setDef(undefined);
                setOwnName(undefined);
              }}
            >
              ‹ Back
            </button>
          )}
          {gm && !asked && !instant && !missing && (decided.save || decided.attack || decided.pool) ? (
            <button type="button" disabled={busy} title={`It's on them already: no ${decided.save ? "save" : decided.attack ? "attack roll" : "roll"} first`} onClick={() => void submit(true)}>
              Just put it on
            </button>
          ) : null}
          {nothing ? null : (
            <button type="button" className="primary" disabled={!!missing || busy || asking?.button === ""} onClick={() => void submit()}>
              {goLabel}
            </button>
          )}
        </>
      }
    >
      <div className="ew-chosen">
        {custom ? (
          <input data-autofocus className="ew-own-name" value={ownName} onChange={(e) => setOwnName(e.target.value)} placeholder="Its name: Cursed, Mother's blessing…" aria-label="Name" />
        ) : (
          <div className="ew-name">
            <b>{heading}</b> <span className="muted small">{[kindText(def!), needsConc ? "concentration" : ""].filter(Boolean).join(" · ")}</span>
          </div>
        )}
        {lines.length || gives.length ? (
          <ul className="ew-lines small">
            {gives.length && !custom ? <li>{listNames(gives.map(conditionLabel))}</li> : null}
            {lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        ) : null}
        {words && !asked ? (
          <p className="ew-hit small">
            {hit!.heal ? "Heals" : hit!.what ? "Rolls" : "Deals"} {words}
            {hit!.save ? ` (${cap(hit!.save)} save ${hit!.half ? "for half" : "for none"})` : hit!.attack ? ` (${hit!.attack} spell attack)` : ""}.
          </p>
        ) : null}
        {nothing ? <p className="hint small">It's over at once, so there's nothing to keep track of.</p> : null}
      </div>

      {custom ? <OwnFields draft={draft} onChange={setDraft} /> : null}
      {own?.bad ? <p className="small warn-text">{own.bad}.</p> : null}

      <div className="ed-grid">
        {def?.picks ? (
          <>
            <span className="ed-label">{def.pickName ?? "Which"}</span>
            {def.picks.length > 12 ? (
              <select value={p?.pick} onChange={(e) => setPick(e.target.value)} aria-label={def.pickName ?? "Which"}>
                {def.picks.map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            ) : (
              <div className="ed-conditions" role="radiogroup" aria-label={def.pickName ?? "Which"}>
                {def.picks.map((x) => (
                  <button key={x} type="button" role="radio" aria-checked={p?.pick === x} className={`chip small ${p?.pick === x ? "on" : ""}`} onClick={() => setPick(x)}>
                    {x}
                  </button>
                ))}
              </div>
            )}
          </>
        ) : null}

        {def && grows && !asked ? (
          <>
            <span className="ed-label">Spell slot</span>
            <div className="ed-conditions" role="radiogroup" aria-label="Spell slot level">
              {Array.from({ length: 10 - Math.max(1, def.lv ?? 1) }, (_, i) => Math.max(1, def.lv ?? 1) + i).map((l) => (
                <button key={l} type="button" role="radio" aria-checked={p?.level === l} className={`chip small ew-level ${p?.level === l ? "on" : ""}`} onClick={() => setLevel(l)} title={`Level ${l}`}>
                  {l}
                </button>
              ))}
            </div>
          </>
        ) : null}

        {askNum ? (
          <>
            <label className="ed-label" htmlFor="ew-num">
              {def!.num ?? "Spellcasting modifier"}
            </label>
            <div className="ew-dc">
              <input id="ew-num" className="ed-rounds ew-num" value={numTyped ?? (hitNum ? String(castMod) : numText)} onChange={(e) => setNumTyped(e.target.value)} />
              {numRolls ? <span className="muted small">rolled when you add it</span> : null}
            </div>
          </>
        ) : null}

        {place ? <p className="hint small ew-wide">{reaches ? "It's on a place. How long it lasts is kept with its caster. Whoever is in it now, if anyone, goes below." : "It's on a place or a thing, so how long it lasts is kept with its caster."}</p> : null}

        {(!place || reaches) && !nothing && !onlyPick ? (
          <>
            <span className="ed-label">
              {place ? "In it" : heals && instant ? "Heals" : "On"}
              {most !== undefined && !self ? <span className="muted small ew-most"> {howMany(most)}</span> : null}
            </span>
            <div className={`ed-targets ew-who ${!targets.length && !place ? "wanted" : ""}`} role="group" aria-label={place ? "Who is in it" : "Who it's on"}>
              {fighting.map(chip)}
              {fighting.length && others.length ? <span className="ew-group muted small">Not in the turn order</span> : null}
              {others.map(chip)}
              {selected.length ? (
                <button type="button" className="link-btn small" onClick={() => setPicked((t) => [...t, ...selected.map((c) => c.key)])}>
                  + the {selected.length === 1 ? "selected token" : `${selected.length} selected tokens`}
                </button>
              ) : null}
              {!creatures.length ? <span className="small muted">Nobody's here yet: open a scene with tokens, or add them to the turn order.</span> : null}
            </div>
          </>
        ) : null}
        {most !== undefined && !self && targets.length > most ? (
          <p className="small warn-text ew-wide">
            The rules say {howMany(most)}
            {grows ? ` at level ${p?.level}` : ""}.
          </p>
        ) : null}
        {immune.length ? <p className="small warn-text ew-wide">{immune.join(". ")}, says the stat block.</p> : null}

        {wantsSource && !asked ? sourceField : null}

        {asksDc && (!asked || dc === undefined || dcTyped !== undefined) ? (
          <>
            <label className="ed-label" htmlFor="ew-dc">
              {attackOnly ? "Spell attack" : "Save DC"}
            </label>
            <div className="ew-dc">
              <input id="ew-dc" className="ed-rounds" inputMode="numeric" value={dcTyped ?? (dc === undefined ? "" : attackOnly ? `+${dc - 8}` : String(dc))} placeholder="?" onChange={(e) => setDcTyped(e.target.value)} />
              {dc === undefined ? <span className="muted small">{attackOnly ? "its bonus to hit" : "Without it, the GM says if a save is enough"}</span> : null}
            </div>
          </>
        ) : null}

        {shots > 1 && targets.length > 1 ? (
          <>
            <span className="ed-label">Which one</span>
            <div className="ew-aims">
              {aimedAt.map((t, i) => (
                <label key={i} className="small">
                  {i + 1}
                  <select value={t.key} onChange={(e) => setAims((a) => ({ ...a, [i]: e.target.value }))} aria-label={`Number ${i + 1} is for`}>
                    {targets.map((x) => (
                      <option key={x.key} value={x.key}>
                        {x.name}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </>
        ) : null}
        {whoRolls && targets.length ? <p className="hint small ew-wide">{whoRolls}</p> : null}
        {asking ? <p className="hint small ew-wide">{asking.hint}</p> : null}

        {!instant ? (
          <>
            <span className="ed-label">Lasts</span>
            {changeLength || custom || (def?.kind === "condition" && ruleRounds === undefined) ? (
              <div className="ed-durations">
                {DURATIONS.map((d) => (
                  <button key={d.label} type="button" className={`chip small ${lasting === d.rounds ? "on" : ""}`} title={d.label} onClick={() => setRounds(d.rounds ?? null)}>
                    {d.short}
                  </button>
                ))}
                <input
                  className="ed-rounds"
                  inputMode="numeric"
                  value={lasting === undefined ? "" : String(lasting)}
                  placeholder="∞"
                  aria-label="Rounds"
                  onChange={(e) => {
                    const n = Math.floor(Number(e.target.value));
                    setRounds(e.target.value.trim() === "" ? null : Number.isFinite(n) && n > 0 ? n : (lasting ?? null));
                  }}
                />
                <span className="muted small">rounds</span>
              </div>
            ) : (
              <div className="ew-lasts small">
                {def && p ? cap(lastsLine(def, p)) : ""}{" "}
                <button type="button" className="link-btn small" onClick={() => setChangeLength(true)}>
                  Change
                </button>
              </div>
            )}
          </>
        ) : null}

        {asksEnd ? (
          <>
            <label className="ed-label" htmlFor="ew-again">
              A save ends it
            </label>
            <div className="ew-dc ew-again">
              <select id="ew-again" value={endSave} onChange={(e) => setEndSave(e.target.value as Ability | "")}>
                <option value="">No</option>
                {ABILITIES.map((a) => (
                  <option key={a} value={a}>
                    {cap(a)}
                  </option>
                ))}
              </select>
              {given ? (
                <>
                  <label className="small" htmlFor="ew-again-dc">
                    DC
                  </label>
                  <input id="ew-again-dc" className="ed-rounds" inputMode="numeric" value={dcTyped ?? (dc === undefined ? "" : String(dc))} placeholder="?" title={dc === undefined ? "Without it, the GM says if a save is enough" : undefined} onChange={(e) => setDcTyped(e.target.value)} />
                  <span className="small">at the</span>
                  <select value={endAt} onChange={(e) => setEndAt(e.target.value as "start" | "end")} aria-label="When it saves">
                    <option value="end">end</option>
                    <option value="start">start</option>
                  </select>
                  <span className="small">of its turns</span>
                </>
              ) : null}
            </div>
          </>
        ) : null}
      </div>

      {gm && deals && !instant && targets.length && words ? (
        <label className="check-row">
          <input type="checkbox" checked={deal} onChange={(e) => setDeal(e.target.checked)} /> {asked ? "Take" : `Roll ${words} and take`} it off their hit points
        </label>
      ) : null}

      {!instant && !asked ? (
        <details className="ed-more">
          <summary>
            More options <span className="muted small">{[secret ? "only you see it" : "", remind ? "reminds you" : "", note.trim() ? "a note" : ""].filter(Boolean).join(" · ") || (gm ? "a note, whose turns count it, only you see it" : "a note, whose turns count it")}</span>
          </summary>
          <div className="ed-grid">
            {wantsSource ? null : sourceField}
            <span className="ed-label">Counts</span>
            <div className="ed-count small">
              <span>at the</span>
              <select value={when ?? def?.when ?? "start"} onChange={(e) => setWhen(e.target.value as "start" | "end")} aria-label="When in the turn">
                <option value="start">start</option>
                <option value="end">end</option>
              </select>
              <span>of</span>
              <select value={source ? (countOn ?? def?.countOn ?? "source") : "target"} onChange={(e) => setCountOn(e.target.value as "source" | "target")} aria-label="Whose turns count it down">
                {source ? <option value="source">{source.name}'s turns</option> : null}
                <option value="target">{targets.length === 1 && targets[0] !== source ? `${targets[0].name}'s turns` : "each one's own turns"}</option>
              </select>
            </div>
            <label className="ed-label" htmlFor="ew-note">
              Note
            </label>
            <input id="ew-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Anything to remember about it" />
          </div>
          <div className="ed-checks">
            {custom ? (
              <label className="check-row" title={source ? undefined : "Say who it's from first"}>
                <input type="checkbox" checked={conc && !!source} disabled={!source} onChange={(e) => setConc(e.target.checked)} /> Needs concentration{source ? ` (it ends with ${source.name}'s)` : ""}
              </label>
            ) : null}
            {gm ? (
              <>
                {again ? null : (
                  <label className="check-row">
                    <input type="checkbox" checked={remind} onChange={(e) => setRemind(e.target.checked)} /> Remind me each time it counts down
                  </label>
                )}
                <label className="check-row">
                  <input type="checkbox" checked={secret} disabled={!secret && !targets.some((t) => t.fighting)} onChange={(e) => setSecret(e.target.checked)} />
                  <span>
                    Only I see it <span className="muted small">({targets.some((t) => t.fighting) ? "nothing shows on the map, and players' sheets don't count it" : "for those in the turn order"})</span>
                  </span>
                </label>
              </>
            ) : null}
          </div>
        </details>
      ) : null}
    </Dialog>
  );
}
