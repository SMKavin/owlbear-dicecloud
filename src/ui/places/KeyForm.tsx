/**
 * Writing a place: a box for each part of its text, or the whole text as
 * one. What's typed is kept while the window is closed.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { type KeyDraft, type PartKind, draftOf, rankOf, textOf } from "../../dm/keyText";
import { readJSON, writeJSON } from "../../storage";
import type { KeyContent } from "../../obr/placeItems";

const HINT: Partial<Record<PartKind, string>> = {
  read: "What the players see, hear and smell when they come in. You read it to them.",
  features: "What can be found or used, and what it takes: a lever, DC 14 Athletics",
  creatures: "2x Goblin, 1x Bugbear (asleep)",
  treasure: "What's here to take",
  notes: "What only you know",
  play: "forest https://youtu.be/… or [forest](https://youtu.be/…)",
  page: "The name of a page in your vault",
};
const CALLED: Partial<Record<PartKind, string>> = { read: "Description, to read aloud", play: "Play: music", page: "Page of your vault" };

/** A box that's as high as what's in it. */
function Box({ value, onChange, label, placeholder, focus }: { value: string; onChange: (v: string) => void; label: string; placeholder?: string; focus?: boolean }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [value]);
  useEffect(() => {
    if (!focus) return;
    ref.current?.focus();
    ref.current?.scrollIntoView({ block: "center" });
  }, [focus]);
  return <textarea ref={ref} rows={1} value={value} placeholder={placeholder} aria-label={label} onChange={(e) => onChange(e.target.value)} />;
}

interface Kept {
  /** The key it's for, or "new". */
  id: string;
  /** The text it started from: a draft for a text that has changed since isn't used. */
  from: string;
  content: KeyContent;
}
const DRAFT = "places.draft";

export function forgetDraft() {
  writeJSON(DRAFT, null);
}

export function KeyForm({
  id,
  start,
  title,
  save,
  busy,
  onSave,
  onBack,
  focus,
}: {
  /** The key it's for, or "new". */
  id: string;
  start: KeyContent;
  title: string;
  /** What the button says. */
  save: string;
  busy?: boolean;
  onSave: (content: KeyContent) => void;
  onBack: () => void;
  focus?: "players";
}) {
  const from = JSON.stringify([start.name, start.description, start.playerInfo]);
  const [kept] = useState(() => {
    const k = readJSON<Kept | null>(DRAFT, null);
    return k && k.id === id && k.from === from ? k.content : undefined;
  });
  const first = kept ?? start;
  const [name, setName] = useState(first.name);
  const [playerInfo, setPlayerInfo] = useState(first.playerInfo);
  const [draft, setDraft] = useState<KeyDraft>(() => draftOf(first.description));
  // What the boxes were filled from; the whole text while it's changed as one
  const [base, setBase] = useState(first.description);
  const [whole, setWhole] = useState<string>();
  const description = useMemo(() => whole ?? textOf(draft, base), [whole, draft, base]);
  const changed = name !== start.name || description !== start.description || playerInfo !== start.playerInfo;
  useEffect(() => {
    if (changed) writeJSON(DRAFT, { id, from, content: { name, description, playerInfo, shared: start.shared } } satisfies Kept);
    else if (readJSON<Kept | null>(DRAFT, null)?.id === id) forgetDraft();
  }, [changed, id, from, name, description, playerInfo, start.shared]);

  const setPart = (i: number, text: string) => setDraft((d) => ({ ...d, parts: d.parts.map((p, j) => (j === i ? { ...p, text } : p)) }));
  const order = draft.parts.map((p, i) => ({ p, i })).sort((a, b) => rankOf(a.p.kind) - rankOf(b.p.kind));
  const asBoxes = () => {
    if (whole !== undefined) {
      setBase(whole);
      setDraft(draftOf(whole));
    }
    setWhole(undefined);
  };
  const startOver = () => {
    setName(start.name);
    setPlayerInfo(start.playerInfo);
    setBase(start.description);
    setDraft(draftOf(start.description));
    setWhole(undefined);
  };

  return (
    <form
      className="pl-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim() && !busy) onSave({ name: name.trim(), description, playerInfo: playerInfo.trim(), shared: start.shared });
      }}
    >
      <button type="button" className="link-btn" onClick={onBack}>
        ← Back
      </button>
      <h2>{title}</h2>
      {kept && changed ? (
        <p className="small muted">
          This is what you had written before.{" "}
          <button type="button" className="link-btn small" onClick={startOver}>
            Start over
          </button>
        </p>
      ) : null}
      <div className="pl-form-top">
        <label>
          <span className="pl-form-label">Number</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="7b" aria-label="Number on the map" title="What stands on the map" />
        </label>
        <label className="grow">
          <span className="pl-form-label">Title</span>
          <input
            value={whole === undefined ? draft.title : ""}
            disabled={whole !== undefined}
            onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
            placeholder={whole === undefined ? "The Wheelhouse" : "in the text below: # Title"}
            aria-label="Title"
          />
        </label>
      </div>
      {whole === undefined ? (
        order.map(({ p, i }) => (
          <label key={i} className="pl-form-part">
            <span className="pl-form-label">{(p.was ? undefined : CALLED[p.kind]) ?? (p.label || "Text")}</span>
            <Box value={p.text} onChange={(v) => setPart(i, v)} label={p.label || "Text"} placeholder={HINT[p.kind]} />
          </label>
        ))
      ) : (
        <label className="pl-form-part">
          <span className="pl-form-label">The whole text</span>
          <Box value={whole} onChange={setWhole} label="The whole text" />
        </label>
      )}
      <button type="button" className="link-btn small" onClick={() => (whole === undefined ? setWhole(textOf(draft, base)) : asBoxes())}>
        {whole === undefined ? "Write it as one text" : "Write it in boxes"}
      </button>
      <label className="pl-form-part pl-share">
        <span className="pl-form-label shared">For the players</span>
        <Box value={playerInfo} onChange={setPlayerInfo} label="For the players" placeholder="What they may read once you share it" focus={focus === "players"} />
      </label>
      <div className="pl-form-foot">
        <button type="submit" className="primary" disabled={busy || !name.trim() || (!changed && id !== "new")}>
          {save}
        </button>
        <button
          type="button"
          onClick={() => {
            forgetDraft();
            onBack();
          }}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
