/**
 * The one window for putting an effect on creatures, wherever it's opened:
 * the sheet, the turn order, a monster, the party list, or after a spell was
 * cast. Pick something from the 2014 rules (or make it up), say who it's on,
 * and it's there with everything it does. The GM can roll the attack, the
 * saves and the damage from here too, for monsters' spells.
 */
import { useEffect, useMemo, useState } from "react";
import { DURATIONS } from "../../dm/combat";
import { type HitTarget, castHit, hitText, reachedBy, timesOf } from "../../dm/casting";
import { condsLabel } from "../../dm/actionEffects";
import { conditionLabel } from "../../dm/conditionNames";
import { rollSaves, rollSpellAttacks } from "../../dm/fightStore";
import { getMonster } from "../../dm/library";
import { cardSharing } from "../../dm/tokens";
import type { Cast } from "../../obr/ask";
import {
  ABILITIES,
  type Ability,
  type Again,
  type EffectDef,
  type Hit,
  type Params,
  type Section,
  againLine,
  againOf,
  concOf,
  condsOf,
  findDef,
  fxOf,
  growsWithSlot,
  heldBy,
  hitOf,
  isInstant,
  saveOf,
  lasts,
  lastsLine,
  linesOf,
  mostOf,
  noteOf,
  paramsOf,
  roundsOf,
  sameEffect,
  titleOf,
} from "../../rules";
import type { ExtraPart } from "../../sheet/rollJobs";
import type { CharacterStore } from "../../sheet/store";
import { rollGift } from "../../sheet/ownEffects";
import { useApp } from "../context";
import { Dialog, TokenPicture } from "../components";
import { useDmSettings, useMonster, useSelection } from "../dm/hooks";
import { Icon } from "../Icon";
import { type Caster, casterOfMonster, casterOfSheet, dcFor, numFor, pickFor } from "./caster";
import { type Creature, sheetCreature } from "./creatures";
import { EffectPicker, rememberEffect } from "./EffectPicker";
import { EMPTY_OWN, OwnFields, ownFx } from "./OwnFields";
import { type Placed, placeEffect } from "./place";
import { howMany, kindText, listNames } from "./words";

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
  /** The damage it dealt. */
  damage?: number;
  /** Still to be rolled from the sheet, as it decides who it's on: the attack, or how many hit points of creatures. */
  dice?: ExtraPart[];
  /** A monster's own action, read from its stat block: it isn't in the library. */
  def?: EffectDef;
  /** The attack it comes with was rolled already. */
  landed?: boolean;
  /** The save against it, and how long it lasts, as the stat block has them. */
  save?: Ability;
  rounds?: number;
  countOn?: "source" | "target";
  when?: "start" | "end";
}

/** What decides whether it lands on someone. */
export interface Decides {
  attack?: "melee" | "ranged";
  save?: Ability;
  /** So many hit points of creatures, the ones with the fewest first. */
  pool?: boolean;
}

export function decidesOf(def: EffectDef | undefined, p: Params | undefined, hit: Hit | undefined): Decides {
  if (!def || !p || def.on === "self" || def.on === "ally") return {};
  return { attack: hit?.attack ?? (def.attack === "weapon" ? undefined : def.attack), save: saveOf(def, p) ?? hit?.save, pool: !!hit?.what || undefined };
}

/** How it went for one of them. */
interface Outcome {
  missed?: boolean;
  saved?: boolean;
  /** Not among those it reaches. */
  spared?: boolean;
  /** What was rolled. */
  toHit?: number;
  save?: number;
  crit?: boolean;
}

/** A place that does something to those in it: Moonbeam, a wall of fire. */
const reachesInto = (def: EffectDef, p: Params): boolean => !!fxOf(def, p).turn || condsOf(def, p).length > 0 || !!hitOf(def, p);

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const NOBODY: Caster = {};

/** What the one it's from brings to it. */
function useCaster(source: Creature | undefined, store: CharacterStore | undefined, spellId: string | undefined): Caster {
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
  onClose: () => void;
  /** It's on somebody now, with this choice. */
  onPlaced?: (pick?: string) => void;
}

export function EffectWindow({ creatures, targets: firstTargets = [], source: firstSource, start, asked, hitOnly, section, store, title, more, onClose, onPlaced }: EffectWindowProps) {
  const app = useApp();
  const gm = app.player.role === "GM";
  const [settings] = useDmSettings();
  const selection = useSelection();
  const [def, setDef] = useState<EffectDef | undefined>(() => start?.def ?? findDef(start?.name)?.def);
  /** The name of one somebody makes up. */
  const [ownName, setOwnName] = useState<string | undefined>(() => (start?.name && !findDef(start.name) ? start.name : undefined));
  const [draft, setDraft] = useState(EMPTY_OWN);
  const [pick, setPick] = useState<string | undefined>(() => start?.pick ?? findDef(start?.name)?.pick);
  const [level, setLevel] = useState<number | undefined>(start?.level);
  const [numTyped, setNumTyped] = useState<string>();
  const [dcTyped, setDcTyped] = useState<string>();
  const [picked, setPicked] = useState<readonly string[]>(firstTargets);
  const [from, setFrom] = useState<string | undefined>(firstSource);
  /** Undefined: as the library says. null: until it's removed. */
  const [rounds, setRounds] = useState<number | null | undefined>(start?.rounds);
  const [changeLength, setChangeLength] = useState(false);
  const [when, setWhen] = useState<"start" | "end" | undefined>(start?.when);
  const [countOn, setCountOn] = useState<"source" | "target" | undefined>(start?.countOn);
  const [conc, setConc] = useState(false);
  /** A save that ends it, for what the library has none for. */
  const [endSave, setEndSave] = useState<Ability | "">("");
  const [endAt, setEndAt] = useState<"start" | "end">("end");
  const [note, setNote] = useState("");
  const [secret, setSecret] = useState(false);
  const [remind, setRemind] = useState(false);
  const [deal, setDeal] = useState(true);
  const [outcomes, setOutcomes] = useState<Readonly<Record<string, Outcome>>>({});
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
  const chosenPick = pick ?? pickFor(def, caster) ?? def?.picks?.[0];
  const numText = def?.num === undefined ? undefined : (numTyped ?? (start?.num !== undefined ? String(start.num) : numFor(def, def.numOf === "target" ? receiver : caster, start?.damage)) ?? String(def.numDefault ?? 0));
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
  if (made || (!!def && def === findDef(start?.name)?.def)) {
    decided.save ??= start?.save;
    if (start?.landed) decided.attack = undefined;
  }
  const decides = gm ? decided : {};
  const hasSave = !!decided.save || !!hit?.save || !!again?.save || !!again?.check;
  const attackOnly = !hasSave && !!decided.attack;
  const asksDc = (hasSave && !given) || (gm && attackOnly);
  const dc = dcTyped !== undefined ? (/^\s*[+-]?\d+\s*$/.test(dcTyped) ? Number(dcTyped) + (attackOnly ? 8 : 0) : undefined) : (start?.dc ?? dcFor(def, caster));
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

  // --- Who, and how it goes for them ----------------------------------------
  // (A spell with a save of its own for the damage, and another for the effect, rolls the damage apart)
  const itsSave = def && p ? saveOf(def, p) : undefined;
  const twoSaves = !!itsSave && !!hit?.save && itsSave !== hit.save;
  const deals = gm && !!hit && !asked && !hit.what && !twoSaves && (!place || reaches);
  const rays = def && hit?.attack ? timesOf(def, hitTold) : 1;
  /** Each one it's rolled for: the targets, or its rays, dealt out over them. */
  const shots = rays > 1 && targets.length ? Array.from({ length: rays }, (_, i) => ({ id: `${targets[i % targets.length].key}:${i}`, on: targets[i % targets.length], ray: i + 1 })) : targets.map((on) => ({ id: on.key, on, ray: 0 }));
  const reached = start?.rolled?.pool !== undefined ? reachedBy(start.rolled.pool, shots.map((s) => s.on.hp)) : undefined;
  const outcomeOf = (id: string, i: number): Outcome => {
    const rolled = start?.rolled?.hit;
    const ac = shots[i]?.on.ac;
    return { ...(decides.attack && rolled !== undefined ? { toHit: rolled, missed: ac !== undefined && !start?.rolled?.crit && rolled < ac } : {}), ...(decides.pool && reached ? { spared: !reached[i] } : {}), ...outcomes[id] };
  };
  /** The damage may be avoided and the effect not: someone in a wall of fire who jumped back is still in it. */
  const avoids = (o: Outcome) => (!!decides.attack && !!o.missed) || (!!decides.save && (!!itsSave || !place) && !!o.saved) || (!!decides.pool && !!o.spared);
  const landed = targets.filter((t) => shots.some((s, i) => s.on.key === t.key && !avoids(outcomeOf(s.id, i))));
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
    setOutcomes({});
    setEndSave("");
    // On whoever does it (Rage, Dodge)
    const doer = byKey.get(from ?? "");
    if (d.on === "self" && !picked.length && doer) setPicked([doer.key]);
    if (from !== undefined || d.on === "self") return;
    // One of this sheet's own spells is most likely its own; a place nobody has to be in (Alarm) is from the one it's added for
    const own = store ? sheetCreature(creatures, store.id)?.key : picked.length === 1 ? picked[0] : undefined;
    // ...and a cleric's sanctuary is the cleric's
    const mine = !!store?.sheet?.spellGroups.some((g) => g.spells.some((s) => sameEffect(String(s.name ?? ""), d.name))) || (d.kind === "feature" && !!casterOfSheet(store).classes?.[(d.from ?? "").split(/[ (]/)[0].toLowerCase()]);
    if (own && (mine || (d.on === "none" && !reachesInto(d, paramsOf(d, { pick: choice ?? d.picks?.[0] }))))) {
      setFrom(own);
      // Who made it isn't in it
      if (d.on === "none") setPicked(picked.filter((k) => k !== own));
    } else if (gm && d.kind === "spell") {
      // For the GM it's from whoever's turn it is, if they're on the right side of it: friends for a blessing, foes for a curse
      const up = creatures.find((c) => c.turn);
      const fits = (t: Creature | undefined) => !t || (d.on === "foe" ? t.kind !== up!.kind : d.on !== "ally" || t.kind === up!.kind);
      if (up && picked.every((k) => fits(byKey.get(k)))) setFrom(up.key);
    }
  };
  const makeUp = (name: string) => {
    setDef(undefined);
    setOwnName(name);
    setRounds(undefined);
    setChangeLength(false);
  };
  const toggle = (key: string) => setPicked((t) => (t.includes(key) ? t.filter((x) => x !== key) : most === 1 && !self ? [key] : [...t, key]));
  const flip = (id: string, i: number, what: keyof Outcome) => setOutcomes((all) => ({ ...all, [id]: { ...all[id], [what]: !outcomeOf(id, i)[what] } }));

  // --- Rolling for them (GM) -------------------------------------------------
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
  const note_ = (list: readonly { id: string; o: Outcome }[]) => setOutcomes((all) => ({ ...all, ...Object.fromEntries(list.map(({ id, o }) => [id, { ...all[id], ...o }])) }));
  const rollAttacks = () =>
    attempt(async () => {
      const rolled = await rollSpellAttacks(source?.whose, shots.map((s) => s.on.whose), (dc ?? 8) - 8, decides.attack!, heading, secret);
      note_(rolled.map((r) => ({ id: shots[r.at].id, o: { toHit: r.total, crit: r.crit, missed: r.ok === false } })));
    });
  const rollTheirSaves = () =>
    attempt(async () => {
      // Whoever was missed needn't save
      const list = shots.filter((s, i) => !(decides.attack && outcomeOf(s.id, i).missed));
      const rolled = await rollSaves(list.map((s) => s.on.whose), { kind: "save", ability: decides.save! }, dc, heading, secret);
      note_(rolled.map((r) => ({ id: list[r.at].id, o: { save: r.total, saved: r.ok ?? false } })));
    });
  const roller = () => {
    const share = gm && !store ? cardSharing(settings.rollVisibility) : { visibility: app.visibility === "blind" ? ("gm" as const) : app.visibility };
    return { inst: { id: source?.key ?? "dm", name: source?.name ?? store?.sheet?.name ?? "DM" }, player: app.player, ...share, ...(secret ? { visibility: "self" as const } : {}) };
  };
  const rollPool = () =>
    attempt(async () => {
      const r = await castHit(roller(), heading, def!, hitTold, []);
      if (!r) return;
      app.showCard(r.card);
      const reach = reachedBy(r.total, shots.map((s) => s.on.hp));
      note_(shots.map((s, i) => ({ id: s.id, o: { spared: !reach[i] } })));
    });
  const saveWords = hit?.save && dc !== undefined ? `DC ${dc} ${cap(hit.save)} save` : undefined;

  // --- Doing it ----------------------------------------------------------------
  const missing = !def && !custom ? "Choose an effect" : custom && !ownName!.trim() ? "Give it a name" : own?.bad ? "Check the numbers" : place && !source && !(reaches && targets.length) ? "Say who cast it" : !place && !targets.length && !(instant && hit) ? "Choose who it's on" : !gm && !source?.mine && targets.some((t) => !t.mine) ? "Say it's from your character" : undefined;
  const nothing = instant && !hit;

  const submit = () =>
    attempt(async () => {
      if (missing || (!def && !custom)) return;
      const said: string[] = [];
      const undo: (() => Promise<unknown>)[] = [];
      let failed = false;
      let dealt: number | undefined;
      if (def && !made) rememberEffect(def.name);
      // Whether it hits, or how far it reaches: the GM needs to know
      let rolled = start?.rolled;
      if (start?.dice && store && targets.length) {
        const card = await app.roll(store, { kind: "extra", title: heading, parts: start.dice });
        if (!card) return;
        const d20 = card.entries.find((e) => e.kind === "attack");
        const pool = hit?.what ? card.entries.find((e) => e.kind === "roll")?.total : undefined;
        rolled = { ...rolled, ...(d20 ? { hit: Number(d20.total), crit: d20.crit || undefined } : {}), ...(pool !== undefined ? { pool: Number(pool) } : {}) };
      }
      // Its damage or healing first: thunder hurts before anyone is anywhere else
      if (def && hit && (deals ? deal && (targets.length > 0 || instant) : instant)) {
        const to: HitTarget[] = deals ? shots.map((s, i) => ({ whose: s.on.whose, saved: hit.attack ? outcomeOf(s.id, i).missed : hit.save ? outcomeOf(s.id, i).saved : false, crit: outcomeOf(s.id, i).crit })) : [];
        const r = await castHit(roller(), heading, def, hitTold, to, saveWords);
        if (r) {
          app.showCard(r.card);
          said.push(...r.lines);
          dealt = r.total;
        }
      }
      if (!instant) {
        const rolledNum = numRolls ? rollGift(numText!).total : def?.numFrom === "damage" && numTyped === undefined && dealt !== undefined ? dealt : num;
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
        };
        // What a stat block says goes with it: nobody else can look it up
        if (made && p) {
          const does = fxOf(def, p);
          const plain = !Object.keys(does).length;
          const name = plain && conds.length ? condsLabel(conds) : def.name;
          Object.assign(cast, {
            name,
            pick: undefined,
            conds: conds.length && !(plain && conds.length === 1) ? [...conds] : undefined,
            own: plain ? undefined : does,
            again: itsAgain,
            rounds: rounds !== undefined ? rounds : (ruleRounds ?? null),
            countOn: countOn ?? def.countOn,
            when: when ?? def.when,
            note: note.trim() || [name !== def.name ? `${def.name}.` : "", noteOf(def, p) ?? ""].filter(Boolean).join(" ") || undefined,
          });
        }
        const put = async (c: Omit<Cast, "targets">, on: readonly Creature[]) => {
          const r: Placed = await placeEffect({ ...c, targets: on.map((x) => x.whose) }, { role: app.player.role, store });
          if (r.undo) undo.push(r.undo);
          failed ||= !!r.failed;
          return r;
        };
        // Its caster has it there already: somebody else is in it now, for as long as it lasts
        const there = place && targets.length ? source?.places?.find((x) => sameEffect(x.name, def!.name)) : undefined;
        if (there && rounds === undefined) cast.rounds = there.left ?? null;
        // A web, a wall: how long it's there is kept with its caster
        if (place && source && !there) {
          const r = await put({ ...cast, place: true }, [source]);
          said.push(r.failed ? r.text : `${heading} is there${lasting ? ` for ${lasts(lasting)}` : ""}.`);
        }
        if (self && targets.length > 1 && from === undefined) for (const t of targets) said.push((await put({ ...cast, source: t.whose }, [t])).text);
        else if (landed.length && (!place || reaches)) said.push((await put(cast, landed)).text);
        else if (targets.length && !place) said.push(decides.save ? "Everyone saved." : "It's on nobody.");
      }
      if (said.length) app.showToast(said.join(" "), failed ? "error" : "info", undo.length ? { label: "Undo", run: () => Promise.all(undo.map((u) => u())), done: `${heading} taken back.` } : undefined);
      if (!failed) onPlaced?.(p?.pick || undefined);
      onClose();
    });

  if (!def && !custom) {
    return (
      <Dialog title={title ?? "Add an effect"} onClose={onClose} className="effect-dialog dialog-tall">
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
  const goLabel = (() => {
    if (busy) return "One moment…";
    if (missing) return missing;
    const names = (list: readonly Creature[]) => (list.length === 1 ? list[0].name : `${list.length} creatures`);
    if (instant) return targets.length && deals ? `${hit!.heal ? "Heal" : def?.kind === "spell" ? "Cast it on" : "Use it on"} ${names(targets)}` : `Roll ${words}`;
    if (place && !targets.length) return "Put it there";
    if (start?.dice?.[0]?.attack) return `Roll to hit ${names(targets)}`;
    if (landed.length && landed.length < targets.length) return `Put it on ${names(landed)}`;
    if (!landed.length && targets.length && !place) return deals && deal ? "Deal the damage" : "It's on nobody";
    return `${!(deals && deal) ? "Put it on" : def?.kind === "spell" ? "Cast it on" : "Use it on"} ${names(targets)}`;
  })();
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
      title={title ?? (asked && def ? (onlyPick && def.picks ? `${def.name}: choose one` : def.on === "none" ? heading : `Who is ${heading} on?`) : "Add an effect")}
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
          {nothing ? null : (
            <button type="button" className="primary" disabled={!!missing || busy || (!instant && !place && !landed.length && !(deals && deal))} onClick={() => void submit()}>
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
            {gm && twoSaves ? (
              <button type="button" className="link-btn small" disabled={busy} onClick={() => void attempt(async () => void castHit(roller(), heading, def!, hitTold, [], saveWords).then((r) => r && app.showCard(r.card)))}>
                Roll it
              </button>
            ) : null}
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

        {(!place || reaches) && !(instant && hit && !gm) && !nothing && !onlyPick ? (
          <>
            <span className="ed-label">
              {place ? "In it" : "On"}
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

        {(decides.attack || decides.save || decides.pool) && targets.length ? (
          <>
            <span className="ed-label">How it goes</span>
            <div className="ew-outcomes">
              <span className="ew-rolls">
                {decides.attack && !start?.rolled?.hit ? (
                  <button type="button" className="small" disabled={busy || dc === undefined} title={dc === undefined ? "Say its bonus to hit first" : undefined} onClick={() => void rollAttacks()}>
                    <Icon name="d20" size={13} /> Roll the attack{shots.length > 1 ? "s" : ""}
                  </button>
                ) : null}
                {decides.save ? (
                  <button type="button" className="small" disabled={busy} onClick={() => void rollTheirSaves()}>
                    <Icon name="d20" size={13} /> Roll {cap(decides.save)} save{targets.length > 1 ? "s" : ""}
                  </button>
                ) : null}
                {decides.pool && start?.rolled?.pool === undefined ? (
                  <button type="button" className="small" disabled={busy} onClick={() => void rollPool()}>
                    <Icon name="d20" size={13} /> Roll {words}
                  </button>
                ) : null}
              </span>
              {shots.map((s, i) => {
                const o = outcomeOf(s.id, i);
                const name = rays > 1 ? `${s.on.name} (${s.ray})` : s.on.name;
                return (
                  <span key={s.id} className="ew-outcome">
                    {decides.attack ? (
                      <button type="button" className={`chip small ${o.missed ? "good" : "bad"}`} title="Click to change it" onClick={() => flip(s.id, i, "missed")}>
                        {name}: {o.missed ? "missed" : o.crit ? "critical hit" : "hit"}
                        {o.toHit !== undefined ? ` (${o.toHit})` : ""}
                      </button>
                    ) : null}
                    {decides.save && !(decides.attack && o.missed) ? (
                      <button type="button" className={`chip small ${o.saved ? "good" : "bad"}`} title="Click to change it" onClick={() => flip(s.id, i, "saved")}>
                        {decides.attack ? "" : `${name}: `}
                        {o.saved ? "saved" : "failed"}
                        {o.save !== undefined ? ` (${o.save})` : ""}
                      </button>
                    ) : null}
                    {decides.pool ? (
                      <button type="button" className={`chip small ${o.spared ? "good" : "bad"}`} title="Click to change it" onClick={() => flip(s.id, i, "spared")}>
                        {name}: {o.spared ? "not reached" : "reached"}
                      </button>
                    ) : null}
                  </span>
                );
              })}
            </div>
          </>
        ) : null}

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

      {deals && (targets.length || instant) ? (
        <label className="check-row">
          <input type="checkbox" checked={deal || instant} disabled={instant} onChange={(e) => setDeal(e.target.checked)} /> Roll {words} and {hit!.heal ? "heal them" : "take it off their hit points"}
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
                  <input type="checkbox" checked={secret} onChange={(e) => setSecret(e.target.checked)} />
                  <span>
                    Only I see it <span className="muted small">(nothing shows on the map, and players' sheets don't count it)</span>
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
