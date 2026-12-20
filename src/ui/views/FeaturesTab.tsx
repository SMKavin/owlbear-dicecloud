import { useEffect, useState } from "react";
import type { CharacterStore } from "../../sheet/store";
import type { DCProp } from "../../dicecloud/types";
import { propTitle } from "../../dicecloud/normalize";
import { Collapsible, Empty, Section } from "../components";
import { Markdown } from "../Markdown";
import { ShareButton } from "../ShareButton";
import { AddButton, RemoveButton } from "../AddDialog";
import { useApp } from "../context";

export function FeaturesTab({ store }: { store: CharacterStore }) {
  const sheet = store.sheet!;
  return (
    <div className="features-tab">
      {sheet.classes.length ? (
        <Section title="Classes">
          <p className="def-line">
            {sheet.classes.map((c) => `${c.name} ${c.level || ""}`.trim()).join(" · ")}
            {sheet.level ? <span className="muted"> (level {sheet.level})</span> : null}
          </p>
        </Section>
      ) : null}
      <Section title="Features" right={<AddButton store={store} kind="feature" label="Add feature" />}>
        {sheet.features.length ? (
          sheet.features.map((f) => {
            const summary = f.summary?.value || f.summary?.text;
            const description = f.description?.value || f.description?.text;
            return (
              <Collapsible
                key={f._id}
                className="feature-row"
                header={
                  <div className="feature-head">
                    <span className="action-name">{propTitle(f)}</span>
                    {summary ? <span className="feature-summary">{summary.length > 120 ? summary.slice(0, 117) + "…" : summary}</span> : null}
                  </div>
                }
              >
                {summary && summary.length > 120 ? <Markdown text={summary} /> : null}
                {description ? <Markdown text={description} className={summary ? "muted-md" : ""} /> : null}
                <div className="row-tools">
                  <ShareButton store={store} prop={f} />
                  <RemoveButton store={store} prop={f} />
                </div>
              </Collapsible>
            );
          })
        ) : (
          <Empty>No features.</Empty>
        )}
      </Section>
      {sheet.buffs.length || store.editable ? (
        <Section title="Active effects" right={<AddButton store={store} kind="buff" label="Add effect" />}>
          {sheet.buffs.length ? (
            sheet.buffs.map((b) => (
              <Collapsible key={b._id} className="feature-row" header={<span className="action-name">{propTitle(b)}</span>}>
                <Markdown text={b.description?.value || b.description?.text || "No description."} />
                <ShareButton store={store} prop={b} />
              </Collapsible>
            ))
          ) : (
            <Empty>No effects or conditions.</Empty>
          )}
        </Section>
      ) : null}
    </div>
  );
}

/** Alignment or gender, saved to DiceCloud when the field is left or Enter is pressed. */
function DetailField({ store, label, field, value }: { store: CharacterStore; label: string; field: "alignment" | "gender"; value?: string }) {
  const app = useApp();
  const [draft, setDraft] = useState(value ?? "");
  const [saving, setSaving] = useState(false);
  // Follow DiceCloud when it changes there (not while typing here)
  useEffect(() => {
    if (!saving) setDraft(value ?? "");
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    if (draft.trim() === (value ?? "").trim()) return;
    setSaving(true);
    try {
      await store.setCreatureField(field, draft);
    } catch (err) {
      app.showToast((err as Error)?.message || String(err), "error");
      setDraft(value ?? "");
    } finally {
      setSaving(false);
    }
  };
  return (
    <label className="detail-edit">
      <b>{label}:</b>
      <input
        type="text"
        value={draft}
        maxLength={128}
        placeholder="Not set"
        disabled={saving}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => void save()}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            setDraft(value ?? "");
            e.stopPropagation();
          }
        }}
      />
    </label>
  );
}

interface NoteDraft {
  name: string;
  summary: string;
  description: string;
}

const noteDraft = (note?: DCProp): NoteDraft => ({
  name: note?.name ?? "",
  summary: note?.summary?.text ?? "",
  description: note?.description?.text ?? "",
});

/** Editing a note (or writing a new one); saved to DiceCloud. */
function NoteEditor({ store, note, onDone }: { store: CharacterStore; note?: DCProp; onDone: (addedId?: string) => void }) {
  const [draft, setDraft] = useState<NoteDraft>(() => noteDraft(note));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  // Saved: waiting for DiceCloud to send it back, so the note doesn't show its old text for a moment
  const [awaiting, setAwaiting] = useState<{ id: string; draft: NoteDraft }>();
  const saved = awaiting ? store.prop(awaiting.id) : undefined;
  const arrived =
    !!saved &&
    (saved.name ?? "") === awaiting!.draft.name &&
    (saved.summary?.text ?? "") === awaiting!.draft.summary &&
    (saved.description?.text ?? "") === awaiting!.draft.description;
  useEffect(() => {
    if (!awaiting) return;
    const done = () => onDone(note ? undefined : awaiting.id);
    if (arrived) {
      done();
      return;
    }
    const timer = setTimeout(done, 4000);
    return () => clearTimeout(timer);
  }, [awaiting, arrived]); // eslint-disable-line react-hooks/exhaustive-deps

  const clean: NoteDraft = { name: draft.name.trim(), summary: draft.summary.trim(), description: draft.description.trim() };
  const before = noteDraft(note);
  const changed = (["name", "summary", "description"] as const).filter((k) => clean[k] !== before[k].trim());
  const empty = !clean.name && !clean.summary && !clean.description;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || empty) return;
    if (note && !changed.length) {
      onDone();
      return;
    }
    setSaving(true);
    setError(undefined);
    try {
      if (note) {
        const paths = { name: "name", summary: "summary.text", description: "description.text" } as const;
        await store.updateFields(note, Object.fromEntries(changed.map((k) => [paths[k], clean[k]])));
        setAwaiting({ id: note._id, draft: clean });
      } else {
        const id = await store.addProperty({
          type: "note",
          name: clean.name || "Note",
          ...(clean.summary ? { summary: { text: clean.summary } } : {}),
          ...(clean.description ? { description: { text: clean.description } } : {}),
        });
        setAwaiting({ id, draft: { ...clean, name: clean.name || "Note" } });
      }
    } catch (err) {
      setError((err as Error)?.message || String(err));
      setSaving(false);
    }
  };

  return (
    <form className="note-editor" onSubmit={save}>
      <label className="field">
        <span>Title</span>
        <input type="text" value={draft.name} maxLength={128} placeholder="Note" onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
      </label>
      <label className="field">
        <span>Summary</span>
        <textarea rows={2} value={draft.summary} maxLength={10000} onChange={(e) => setDraft({ ...draft, summary: e.target.value })} />
      </label>
      <label className="field">
        <span>Text</span>
        <textarea
          rows={7}
          value={draft.description}
          maxLength={49000}
          placeholder="Markdown works, as in DiceCloud"
          onChange={(e) => setDraft({ ...draft, description: e.target.value })}
        />
      </label>
      {error ? <p className="error-text small">{error}</p> : null}
      <div className="row-tools">
        {note ? <RemoveButton store={store} prop={note} onRemoved={() => onDone()} /> : <span />}
        <span className="note-tools">
          <button type="button" className="ghost small" disabled={saving} onClick={() => onDone()}>
            Cancel
          </button>
          <button type="submit" className="primary small" disabled={saving || empty || (!!note && !changed.length)}>
            {saving ? "Saving…" : note ? "Save" : "Add note"}
          </button>
        </span>
      </div>
    </form>
  );
}

export function NotesTab({ store }: { store: CharacterStore }) {
  const sheet = store.sheet!;
  const [editing, setEditing] = useState<string>();
  const [writing, setWriting] = useState(false);
  // The note just written, shown open so it's clear where it went
  const [fresh, setFresh] = useState<string>();
  const canEdit = store.editable && store.canWrite;
  // A note removed while it was being edited (here or in DiceCloud) isn't still being edited when it comes back
  const editingGone = !!editing && !sheet.notes.some((n) => n._id === editing);
  useEffect(() => {
    if (editingGone) setEditing(undefined);
  }, [editingGone]);
  const fixed = [
    sheet.race ? ["Race", sheet.race] : null,
    sheet.background ? ["Background", sheet.background] : null,
    !canEdit && sheet.alignment ? ["Alignment", sheet.alignment] : null,
    !canEdit && sheet.gender ? ["Gender", sheet.gender] : null,
    sheet.xp ? ["XP", String(sheet.xp)] : null,
  ].filter((d): d is string[] => !!d);
  return (
    <div className="notes-tab">
      {fixed.length || canEdit ? (
        <Section title="Details">
          {fixed.map(([k, v]) => (
            <p key={k} className="def-line">
              <b>{k}:</b> {v}
            </p>
          ))}
          {canEdit ? (
            <>
              <DetailField store={store} label="Alignment" field="alignment" value={sheet.alignment} />
              <DetailField store={store} label="Gender" field="gender" value={sheet.gender} />
            </>
          ) : null}
        </Section>
      ) : null}
      <Section
        title="Notes"
        right={
          canEdit && !writing ? (
            <button type="button" className="ghost small add-btn" onClick={() => setWriting(true)}>
              + New note
            </button>
          ) : null
        }
      >
        {writing ? (
          <NoteEditor
            store={store}
            onDone={(id) => {
              setWriting(false);
              if (id) setFresh(id);
            }}
          />
        ) : null}
        {sheet.notes.length ? (
          sheet.notes.map((n) => {
            const summary = n.summary?.value || n.summary?.text;
            const description = n.description?.value || n.description?.text;
            const isEditing = editing === n._id;
            return (
              <Collapsible
                key={n._id === fresh ? `${n._id}-new` : n._id}
                className="feature-row"
                defaultOpen={n._id === fresh || sheet.notes.length <= 2}
                header={<span className="action-name">{propTitle(n)}</span>}
              >
                {isEditing ? (
                  <NoteEditor store={store} note={n} onDone={() => setEditing(undefined)} />
                ) : (
                  <>
                    {summary ? <Markdown text={summary} /> : null}
                    {description ? <Markdown text={description} /> : null}
                    {!summary && !description ? <p className="muted small">Empty note.</p> : null}
                    <div className="row-tools">
                      <ShareButton store={store} prop={n} />
                      {canEdit ? (
                        <button type="button" className="ghost small" onClick={() => setEditing(n._id)}>
                          Edit
                        </button>
                      ) : null}
                    </div>
                  </>
                )}
              </Collapsible>
            );
          })
        ) : !writing ? (
          <Empty>No notes.</Empty>
        ) : null}
        {store.editable && !store.canWrite ? (
          <p className="hint">{store.writeBlockedReason}</p>
        ) : null}
      </Section>
    </div>
  );
}
