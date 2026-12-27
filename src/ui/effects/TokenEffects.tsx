/**
 * The small window beside a token's menu: a list with a line for each
 * condition and the effects put on most, one click each, and what's on the
 * token now, to take it off again. What needs more than that (another
 * length, a save first, a note) is in the full window, one click further.
 * With several tokens it's for all of them. On a player's own character it
 * goes at once; for anybody else's, the GM is asked.
 */
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import OBR from "@owlbear-rodeo/sdk";
import { conditionLabel, setTokenCondition } from "../../dm/conditions";
import { EFFECTS_WINDOW } from "../../obr/effectsMenu";
import { inOwlbear } from "../../obr/env";
import { readLink } from "../../obr/ids";
import { type EffectDef, concOf, condsOf, findDef, paramsOf, titleOf } from "../../rules";
import { readJSON } from "../../storage";
import { IconButton, TokenPicture } from "../components";
import { type ToastAction, useApp } from "../context";
import { type OnToken, tokenNow } from "../dm/hooks";
import { useCharacterStore, useVitalsSync } from "../hooks";
import { Icon } from "../Icon";
import { useScene } from "../sceneStore";
import { takeBackAsked, useAsked } from "./Asked";
import { endShown } from "./change";
import { effectTitle } from "./Chip";
import { type Creature, creaturesOf, useCreatures, useHere } from "./creatures";
import { RECENT_KEY, rememberEffect } from "./EffectPicker";
import { EffectWindow, useCaster } from "./EffectWindow";
import { useImmunities } from "./immunities";
import { placeEffect } from "./place";
import { type Want, asksOf, castOf, likelyFrom, oneClick, quickHits, shortList } from "./quick";
import { askingWords, choicesOf, kindText, lengthText, listNames, shortLeft, summaryOf } from "./words";
import "./filled.css";
import "./tokenEffects.css";

/** Something on one or more of the tokens. */
interface OnThem {
  name: string;
  /** What it does and how long it lasts, for pointing at it. */
  title: string;
  left?: string;
  secret?: boolean;
  bad: boolean;
  /** The tokens that have it, and how to take it off each this player may take it off. */
  on: string[];
  end: (() => Promise<(() => Promise<unknown>) | undefined>)[];
}

const NONE: OnToken = { on: [], secret: [], effects: [], conditions: [] };

export function TokenEffects({ itemIds }: { itemIds: readonly string[] }) {
  const app = useApp();
  const scene = useScene();
  const gm = app.player.role === "GM";
  const tokens = itemIds.flatMap((id) => scene.items.find((i) => i.id === id) ?? []);
  // A player's own character: straight on its sheet
  const links = tokens.map((t) => readLink(t.metadata));
  const link = links.every((l) => l?.characterId === links[0]?.characterId) ? links[0] : undefined;
  const store = useCharacterStore(link && !gm && link.ownerId === app.player.id ? link.characterId : undefined, true);
  useVitalsSync(store);
  const from = { role: app.player.role, store };
  const here = useHere();
  const all = useCreatures(store);
  const targets = creaturesOf(all, tokens, here);
  const plain = targets.length > 0 && targets.every((t) => t.plain);
  const hidden = gm && tokens.length > 0 && tokens.every((t) => !t.visible);
  /** Somebody else's, for a player: that's from their own character, and mostly the GM is asked. */
  const others = !gm && targets.some((t) => !t.mine);
  const asking = askingWords(targets, true);
  const cant = useImmunities(targets);
  const waiting = useAsked().filter((c) => c.on.some((x) => targets.some((t) => (x.t ? x.t === t.token : !!x.c && x.c === t.whose.character))));
  /** Whom it's from then: the character whose turn it is, or the one whose sheet is open. */
  const mine = others ? (all.find((c) => c.mine && c.turn) ?? all.find((c) => c.mine && c.whose.character === readJSON("active", undefined)) ?? all.find((c) => c.mine)) : undefined;
  /** They have none it could be from. */
  const nobody = others && !mine && here.members.length > 0;
  const up = all.find((c) => c.turn);
  const casters = { its: useCaster(targets[0], store, undefined), up: useCaster(up, store, undefined), mine: useCaster(mine, undefined, undefined) };

  const [query, setQuery] = useState("");
  const [want, setWant] = useState<Want>();
  const [num, setNum] = useState("");
  const [more, setMore] = useState<{ name?: string; pick?: string }>();
  const [recent] = useState(() => readJSON<string[]>(RECENT_KEY, []));
  /** Being put on or taken off right now: a second click on it does nothing. */
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const line = useRef<Promise<unknown>>(Promise.resolve());
  const search = useRef<HTMLInputElement>(null);
  // What was said last stays, with its Undo, until there's something new
  const [said, setSaid] = useState(app.toast);
  useEffect(() => {
    if (app.toast) setSaid(app.toast);
  }, [app.toast]);

  const full = !!more;
  useEffect(() => {
    if (full) return;
    const onKey = (e: globalThis.KeyboardEvent) => e.key === "Escape" && void close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [full]);

  // --- What's on them now ------------------------------------------------------
  const keys = targets.map((t) => t.key).join();
  const now = useMemo(() => {
    const out = new Map<string, OnThem>();
    const add = (who: string, x: Omit<OnThem, "on" | "end">, end: OnThem["end"][number] | undefined) => {
      const had = out.get(x.name) ?? { ...x, on: [], end: [] };
      had.on.push(who);
      if (end) had.end.push(end);
      out.set(x.name, had);
    };
    /** From this player's own character: theirs to end, whoever it's on. */
    const theirs = (id: string) => {
      const source = scene.fight?.effects.find((e) => e.id === id)?.source;
      return !!source && all.some((c) => c.mine && c.key === source);
    };
    for (const t of targets) {
      const { effects, conditions } = t.token ? tokenNow(scene, t.token, gm) : NONE;
      for (const e of effects) {
        // (Its own spell on somebody else, or on a place)
        if (e.source || e.place) continue;
        const def = findDef(e.on.name)?.def;
        const its = gm || t.mine || theirs(e.id);
        // (What the GM noted about one on a monster is for the GM)
        add(t.key, { name: e.name, title: effectTitle(its ? e : { ...e, note: undefined }), left: e.left === undefined ? undefined : shortLeft(e.left), secret: e.secret, bad: def?.kind === "condition" || def?.on === "foe" }, its ? () => endShown(e, { ...t.whose, monster: t.kind === "monster", owner: t.mine ? app.player.id : undefined }, from, false) : undefined);
      }
      for (const c of conditions) {
        const end = async () => {
          await setTokenCondition(t.token!, c, false);
          return () => setTokenCondition(t.token!, c, true);
        };
        add(t.key, { name: conditionLabel(c), title: conditionLabel(c), bad: true }, gm || t.mine ? end : undefined);
      }
    }
    return [...out.values()];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene.items, scene.fight, all, keys, gm, store]);
  const having = (def: EffectDef) => now.filter((x) => findDef(x.name)?.def === def);
  const hasIt = (def: EffectDef, t: Creature) => having(def).some((x) => x.on.includes(t.key));

  // --- Doing it ------------------------------------------------------------------
  const run = (name: string, fn: () => Promise<void>) => {
    if (busy.has(name)) return;
    setBusy((b) => new Set([...b, name]));
    // One after the other, however fast they're clicked
    line.current = line.current
      .then(fn)
      .catch((err) => app.showToast((err as Error)?.message || String(err), "error"))
      .finally(() => setBusy((b) => new Set([...b].filter((x) => x !== name))));
  };
  /** What was clicked last is still under way: it's done with the window, so that goes first. (Not for ever: an answer may be long in coming) */
  const close = () => Promise.race([line.current, new Promise((done) => setTimeout(done, 3000))]).then(shut);
  const undoing = (undo: readonly (() => Promise<unknown>)[], done: string): ToastAction | undefined =>
    undo.length
      ? {
          label: "Undo",
          run: async () => {
            for (const u of undo) await u();
          },
          done,
        }
      : undefined;
  /** Who it's from: the player who asks, or the GM's likely one if they cast spells at all. */
  const likely = (def: EffectDef, pick?: string): Creature | undefined => {
    if (others) return mine;
    const c = likelyFrom(def, targets, { creatures: all, store, gm, pick });
    return c && gm && casters.up.cast === undefined && casters.up.dc === undefined ? undefined : c;
  };
  const casterFor = (def: EffectDef, source: Creature | undefined) => (def.on === "self" && !others ? casters.its : !source ? {} : source === mine ? casters.mine : source === up ? casters.up : casters.its);

  const put = (w: Want) => {
    const { def } = w;
    const title = titleOf(def.name, w.pick);
    setWant(undefined);
    setQuery("");
    run(def.name, async () => {
      const source = w.from === null ? undefined : (w.from ?? likely(def, w.pick));
      const caster = casterFor(def, source);
      const undo: (() => Promise<unknown>)[] = [];
      const texts: string[] = [];
      let failed = false;
      const on = async (cast: ReturnType<typeof castOf>, who: readonly Creature[]) => {
        const r = await placeEffect({ ...cast, targets: who.map((t) => t.whose) }, from);
        texts.push(r.text);
        failed ||= !!r.failed;
        if (r.undo) undo.push(r.undo);
      };
      // Whoever has it already keeps theirs, unless one caster has it on all of them, or it's another choice
      const again = !!def.picks || concOf(def, paramsOf(def, { pick: w.pick }));
      const who = again ? targets : targets.filter((t) => !hasIt(def, t));
      if (!who.length) return app.showToast(`${title} is on ${targets.length > 1 ? "them" : targets[0].name} already.`);
      // Another level takes the place of the one they have, and Undo brings that back. (With one that's only asked for, the GM's yes does that)
      const was: (() => Promise<unknown>)[] = [];
      if (def.kind === "condition" && def.picks && !others) for (const end of having(def).flatMap((x) => x.end)) was.push((await end()) ?? (async () => undefined));
      if (def.on === "self" && !others) for (const t of who) await on(castOf(w, t, t === targets[0] ? caster : (t.caster ?? {})), [t]);
      else await on(castOf(w, source, caster), who);
      if (failed) for (const back of was) await back();
      else rememberEffect(def.name);
      const text = texts.length > 1 ? `${title} on ${listNames(who.map((t) => t.name))}.` : texts.join(" ");
      app.showToast(source && gm && !failed ? text.replace(/\.$/, `, from ${source.name}.`) : text, failed ? "error" : "info", undoing([...undo, ...(failed ? [] : was)], `${title} is off again.`));
    });
  };
  const takeOff = (x: OnThem) =>
    run(x.name, async () => {
      const undo: (() => Promise<unknown>)[] = [];
      for (const end of x.end) {
        const back = await end();
        if (back) undo.push(back);
      }
      app.showToast(`${x.name} is off.`, "info", undoing(undo, `${x.name} is back.`));
    });
  /** As far as it's said: the next question, or on it goes. */
  const go = (w: Want) => {
    // (Such a token keeps no levels or lengths: it has the condition or not)
    if (plain) return put(w);
    if (!oneClick(w.def)) return setMore({ name: w.def.name, pick: w.pick });
    const l = likely(w.def, w.pick);
    const q = asksOf(w, l, casterFor(w.def, w.from === null ? undefined : (w.from ?? l)));
    if (!q) return put(w);
    if (q.of === "num") setNum(String(q.start));
    setWant(w);
  };
  /** What a click on its line takes off: it's on all of them, there's nothing to choose, and it's this player's to end. */
  const endsOn = (def: EffectDef) => {
    const [x, ...more] = having(def);
    return x && !more.length && (plain || !def.picks) && x.on.length === targets.length && x.end.length === targets.length ? x : undefined;
  };

  // --- What's shown ----------------------------------------------------------------
  const hits = useMemo(() => quickHits(query, recent, plain).slice(0, 40), [query, recent, plain]);
  const typing = !!query.trim();

  const onKeys = (e: KeyboardEvent<HTMLElement>) => {
    const inField = (e.target as HTMLElement).tagName === "INPUT";
    // Typing goes to the search, wherever the last click was
    if (!inField && e.key.length === 1 && e.key !== " " && !e.ctrlKey && !e.metaKey && !e.altKey) return search.current?.focus();
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step || (inField && step < 0)) return;
    const list = [...e.currentTarget.querySelectorAll<HTMLElement>(".te-row")];
    const at = list.indexOf(document.activeElement as HTMLElement);
    e.preventDefault();
    (at + step < 0 ? search.current : (list[at + step] ?? list[at]))?.focus();
  };

  if (!targets.length) return <div className="te">{scene.loaded ? <p className="muted">The token isn't on the map any more.</p> : null}</div>;
  if (more) {
    return (
      <div className="fills">
        <EffectWindow creatures={[...all, ...targets.filter((t) => t.plain)]} targets={targets.map((t) => t.key)} source={others ? mine?.key : undefined} start={more.name ? more : undefined} store={store} onClose={() => setMore(undefined)} />
      </div>
    );
  }

  const row = (key: string, title: string, aside: ReactNode, text: string, onClick: () => void, look = "", { hint, warns }: { hint?: string; warns?: boolean } = {}) => (
    <button key={key} type="button" className={`te-row ${look}`} title={hint} onClick={onClick}>
      <span className="te-row-head">
        <b>{title}</b>
        <span className="te-row-aside">{aside}</span>
      </span>
      {text ? <span className={`te-row-text small ${warns ? "warn-text" : ""}`}>{text}</span> : null}
    </button>
  );
  // (A person is no "it")
  const them = targets.length > 1 || targets[0]?.whose.character ? "them" : "it";
  /** One of the library: what it is and does, or that they have it. */
  const entry = (key: string, d: EffectDef, { title = d.name, pick, kind = true, look = "" }: { title?: string; pick?: string; kind?: boolean; look?: string } = {}) => {
    const has = new Set((pick ? now.filter((x) => x.name === title) : having(d)).flatMap((x) => x.on)).size;
    const ends = pick ? undefined : endsOn(d);
    const what = [kind && kindText(d), lengthText(d)].filter(Boolean).join(" · ");
    const aside = !has ? (
      what
    ) : has < targets.length ? (
      `On ${has} of ${targets.length}`
    ) : (
      <>
        On {them} now {ends ? <Icon name="close" size={12} /> : null}
      </>
    );
    const no = cant(condsOf(d, paramsOf(d, { pick })));
    const text = no || summaryOf(d, pick);
    return row(key, title, aside, text, () => (ends ? takeOff(ends) : go({ def: d, pick })), `${look} ${has ? "on" : ""} ${busy.has(d.name) ? "busy" : ""}`, { hint: ends ? `Take ${ends.name} off` : text, warns: !!no });
  };

  const likelyNow = want && likely(want.def, want.pick);
  const question = want && asksOf(want, likelyNow, casterFor(want.def, want.from === null ? undefined : (want.from ?? likelyNow)));
  const main = nobody ? (
    <p className="muted small">What you put on others is from your own character, and you don't have one yet. Open the extension and import yours first.</p>
  ) : question ? (
    <div className="te-ask" role="group" aria-label={want.def.name}>
      <div className="te-ask-head">
        <button type="button" className="link-btn small" onClick={() => setWant(undefined)}>
          ‹ Back
        </button>
        <b>{titleOf(want.def.name, want.pick)}</b>
        <span className="small muted">{question.of === "pick" ? `${want.def.pickName ?? "Which one"}?` : question.of === "from" && !others ? "Who is it from?" : ""}</span>
      </div>
      {question.of === "pick" ? (
        choicesOf(want.def).map(({ pick, text }) => {
          const has = now.some((x) => x.name === titleOf(want.def.name, pick));
          return row(pick, pick, has ? `On ${them} now` : "", text === pick ? "" : text, () => go({ ...want, pick }), `${has ? "on" : ""} ${pick.length < 3 ? "level" : ""}`);
        })
      ) : question.of === "from" ? (
        others ? (
          // What a player puts on others is always from their own character
          row("up", "Go on", "", `${question.who.name} stops concentrating on ${question.stops}`, () => go({ ...want, from: question.who }))
        ) : (
          <>
            {row("up", question.who.name, "", `Stops concentrating on ${question.stops}`, () => go({ ...want, from: question.who }))}
            {row("nobody", "Nobody in particular", "", "It ends when its time is up, or when you take it off", () => go({ ...want, from: null }))}
          </>
        )
      ) : (
        <form
          className="te-num"
          onSubmit={(e) => {
            e.preventDefault();
            go({ ...want, num: Math.trunc(Number(num.replace("−", "-"))) || 0 });
          }}
        >
          <label className="small" htmlFor="te-num">
            {question.label}
          </label>
          <input id="te-num" inputMode="numeric" autoFocus value={num} onChange={(e) => setNum(e.target.value)} onFocus={(e) => e.target.select()} />
          <button type="submit" className="primary small">
            Put it on
          </button>
        </form>
      )}
    </div>
  ) : typing ? (
    <div role="group" aria-label="Found">
      {hits.map((h, i) => entry(h.title, h.def, { title: h.title, pick: h.pick, look: i ? "" : "first" }))}
      {!hits.length ? <p className="muted small">{plain ? "No condition is called that." : "Nothing in the 2014 rules is called that. Under More options you can make one up."}</p> : null}
    </div>
  ) : (
    shortList(recent, plain).map((g) => (
      <div key={g.title} role="group" aria-label={g.title}>
        <p className="te-label">{g.title}</p>
        {g.defs.map((d) => entry(d.name, d, { kind: g.defs.some((x) => x.kind !== "condition") }))}
      </div>
    ))
  );

  return (
    // The second click of a double click would take off again what the first put on
    <div className="te" onKeyDown={onKeys} onClickCapture={(e) => e.detail > 1 && e.stopPropagation()}>
      <div className="te-head">
        <span className="te-pics">
          {targets.slice(0, 3).map((t) => (
            <TokenPicture key={t.key} src={t.image} name={t.name} size={28} />
          ))}
        </span>
        <div className="te-who">
          <b title={listNames(targets.map((t) => t.name))}>Effects on {targets.length === 1 ? targets[0].name : `${targets.length} tokens`}</b>
          {nobody ? null : asking ? <span className="small muted">{asking.hint}</span> : hidden ? <span className="small muted">Hidden: players learn nothing of this</span> : targets.length > 1 ? <span className="small muted">{listNames(targets.map((t) => t.name))}</span> : null}
        </div>
        <IconButton icon="close" label="Close" size={16} onClick={() => void close()} />
      </div>
      <div className="te-search" hidden={nobody}>
        <Icon name="search" size={16} />
        <input
          ref={search}
          autoFocus
          value={query}
          placeholder={plain ? "Search conditions" : "Search spells, conditions, features…"}
          aria-label="Search effects"
          onChange={(e) => {
            setQuery(e.target.value);
            setWant(undefined);
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            if (hits[0]) go({ def: hits[0].def, pick: hits[0].pick });
          }}
        />
      </div>
      <div className="te-main" key={question ? "ask" : typing ? "found" : "all"}>
        {main}
        {plain && !question && !nobody ? <p className="te-plain small muted">Without a sheet or a stat block, a token can only have conditions.{gm ? " For the rest, choose Add to turn order or Make a monster in its menu." : ""}</p> : null}
      </div>
      <div className="te-now">
        {now.length ? <span className="te-label">On {them} now</span> : waiting.length ? null : <span className="small muted">Nothing on {them} right now.</span>}
        {now.map((x) => (
          <span key={x.name} className={`chip effect ${x.bad ? "bad-one" : ""} ${x.secret ? "secret" : ""} ${x.end.length ? "" : "stays"}`} title={x.title}>
            <span className="te-now-name">{x.name}</span>
            {x.left ? <span className="fr-left"> {x.left}</span> : null}
            {x.on.length < targets.length ? <span className="muted"> on {x.on.length}</span> : null}
            {x.end.length ? (
              <button type="button" className="chip-x" aria-label={`Take ${x.name} off`} title={`Take ${x.name} off`} onClick={() => takeOff(x)}>
                <Icon name="close" size={12} />
              </button>
            ) : null}
          </span>
        ))}
        {waiting.map((c) => (
          <span key={c.id} className="chip effect te-waits" title={`You asked ${c.who}: ${c.title} on ${listNames(c.on.map((x) => x.n))}`}>
            <span className="te-now-name">{c.title}</span> <span className="muted">waits for {c.who}</span>
            <button type="button" className="chip-x" aria-label={`Don't ask for ${c.title} any more`} title="Don't ask any more" onClick={() => run(c.id, async () => app.showToast(await takeBackAsked(c)))}>
              <Icon name="close" size={12} />
            </button>
          </span>
        ))}
      </div>
      <div className={`te-foot ${said?.kind ?? ""}`}>
        <span className="te-said small" role="status" title={said?.message}>
          {said?.message ?? ""}
        </span>
        {said?.action ? (
          <button
            type="button"
            className="link-btn small"
            onClick={() => {
              const { action } = said;
              if (!action) return;
              setSaid({ ...said, action: undefined });
              void Promise.resolve(action.run())
                .then((text) => app.showToast(typeof text === "string" ? text : (action.done ?? "Undone.")))
                .catch((err) => app.showToast((err as Error)?.message || String(err), "error"));
            }}
          >
            {said.action.label}
          </button>
        ) : null}
        {plain || nobody ? null : (
          <button type="button" className="small te-more" title="The full window: how long, a save first, a note, or one you make up" onClick={() => setMore({})}>
            More options
          </button>
        )}
      </div>
    </div>
  );
}

const shut = () => (inOwlbear ? void OBR.popover.close(EFFECTS_WINDOW) : window.close());
