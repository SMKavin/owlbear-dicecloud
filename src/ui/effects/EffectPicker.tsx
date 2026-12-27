/**
 * Finding an effect: everything of the 2014 rules, by name or by what it
 * does, or one to make up. Those used last come first.
 */
import { type KeyboardEvent, useMemo, useRef, useState } from "react";
import { type EffectDef, LIBRARY, type SearchHit, type Section, findDef, keyOf, searchLibrary } from "../../rules";
import { readJSON, writeJSON } from "../../storage";
import { Icon } from "../Icon";
import { kindText, lengthText, summaryOf } from "./words";

const SECTIONS: { id: Section; label: string }[] = [
  { id: "all", label: "All" },
  { id: "condition", label: "Conditions" },
  { id: "situation", label: "In a fight" },
  { id: "spell", label: "Spells" },
  { id: "feature", label: "Features" },
  { id: "item", label: "Items" },
];

/** Shown before anything is typed, after the ones used last. */
const COMMON = ["Prone", "Poisoned", "Restrained", "Grappled", "Frightened", "Stunned", "Blinded", "Charmed", "Exhaustion", "Bless", "Bane", "Hex", "Hunter's Mark", "Haste", "Faerie Fire", "Hold Person", "Shield of Faith", "Mage Armor", "Rage", "Dodge", "Half cover", "Invisibility"];
export const RECENT_KEY = "effects.recent";
const RECENT = 6;
/** Rows at a time: the whole library would be slow to draw. */
const PAGE = 40;

/** One was put on somebody: it's among the first next time. */
export function rememberEffect(name: string) {
  writeJSON(RECENT_KEY, [name, ...readJSON<string[]>(RECENT_KEY, []).filter((n) => n !== name)].slice(0, RECENT));
}

export function EffectPicker({ section: first = "all", onChoose, onMake, more }: { section?: Section; onChoose: (def: EffectDef, pick?: string) => void; onMake: (name: string) => void; more?: { label: string; run: () => void } }) {
  const [query, setQuery] = useState("");
  const [section, setSection] = useState<Section>(first);
  const [shown, setShown] = useState(PAGE);
  const list = useRef<HTMLDivElement>(null);
  const recent = useMemo(() => readJSON<string[]>(RECENT_KEY, []).flatMap((n) => findDef(n)?.def ?? []), []);
  const q = query.trim();
  const hits = useMemo(() => searchLibrary(query, section), [query, section]);
  const browsing = !q && section === "all";
  const rows: SearchHit[] = browsing ? [...recent, ...COMMON.flatMap((n) => findDef(n)?.def ?? []).filter((d) => !recent.includes(d))].map((def) => ({ def, title: def.name })) : hits;

  const move = (e: KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const items = [...(list.current?.querySelectorAll<HTMLElement>(".ew-item") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = items[at + (e.key === "ArrowDown" ? 1 : -1)];
    if (at < 0 && e.key === "ArrowUp") return;
    e.preventDefault();
    if (next) next.focus();
    else if (at === 0) (e.currentTarget.querySelector("input") as HTMLElement | null)?.focus();
  };

  return (
    <div className="ew-pick" onKeyDown={move}>
      <input
        data-autofocus
        value={query}
        placeholder={`Search ${LIBRARY.length} spells, conditions, features, items…`}
        aria-label="Search effects"
        onChange={(e) => {
          setQuery(e.target.value);
          setShown(PAGE);
          list.current?.scrollTo({ top: 0 });
        }}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || !q) return;
          e.preventDefault();
          if (rows[0]) onChoose(rows[0].def, rows[0].pick);
          else onMake(q);
        }}
      />
      <div className="ew-sections" role="group" aria-label="Kinds of effects">
        {SECTIONS.map((s) => (
          <button
            key={s.id}
            type="button"
            aria-pressed={section === s.id}
            className={`chip small ${section === s.id ? "on" : ""}`}
            onClick={() => {
              setSection(s.id);
              setShown(PAGE);
              list.current?.scrollTo({ top: 0 });
            }}
          >
            {s.label}
          </button>
        ))}
      </div>
      <div className="ew-list" ref={list} role="group" aria-label="Effects">
        {rows.slice(0, shown).map((h, i) => (
          <div key={`${h.def.kind}:${h.title}`}>
            {browsing && i === 0 && recent.length ? <div className="ew-group muted small">Used last</div> : null}
            {browsing && i === recent.length ? <div className="ew-group muted small">Often used</div> : null}
            {!browsing && i === 0 && hits[0]?.near ? <div className="ew-group muted small">Nothing is called that, but this is close:</div> : null}
            <button type="button" className="ew-item" onClick={() => onChoose(h.def, h.pick)}>
              <span className="ew-item-head">
                <b>{h.title}</b>
                <span className="muted small">{[kindText(h.def), lengthText(h.def)].filter(Boolean).join(" · ")}</span>
              </span>
              <span className="ew-item-text small">{summaryOf(h.def, h.pick)}</span>
            </button>
          </div>
        ))}
        {rows.length > shown ? (
          <button type="button" className="link-btn ew-more" onClick={() => setShown((n) => n + 2 * PAGE)}>
            Show more ({rows.length - shown})
          </button>
        ) : null}
        {!rows.length ? <p className="muted small ew-none">Nothing in the 2014 rules is called that.</p> : null}
        <button type="button" className="ew-item ew-make" onClick={() => onMake(q)}>
          <span className="ew-item-head">
            <b>
              <Icon name="plus" size={13} /> {q && !hits.some((h) => keyOf(h.title) === keyOf(q)) ? `Make “${q}” yourself` : "Make your own"}
            </b>
          </span>
          <span className="ew-item-text small">You say what it does to attacks, saves, AC, speed…</span>
        </button>
        {more ? (
          <button type="button" className="link-btn ew-more" onClick={more.run}>
            {more.label}
          </button>
        ) : null}
      </div>
    </div>
  );
}
