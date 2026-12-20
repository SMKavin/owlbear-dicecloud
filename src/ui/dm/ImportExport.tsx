/** Importing your monsters from JSON (checked first), and exporting them. */
import { useRef, useState } from "react";
import { useApp } from "../context";
import { Dialog } from "../components";
import { MONSTER_TEMPLATE, Monster, parseMonsterJson } from "../../dm/monster";
import { importCustom } from "../../dm/library";

/** Save text as a file; returns false where the browser won't (then Copy is the way). */
export function downloadText(filename: string, text: string): boolean {
  try {
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return true;
  } catch {
    return false;
  }
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function ExportDialog({ title, json, filename, onClose }: { title: string; json: string; filename: string; onClose: () => void }) {
  const app = useApp();
  const area = useRef<HTMLTextAreaElement>(null);
  return (
    <Dialog
      title={title}
      onClose={onClose}
      actions={
        <>
          <button
            type="button"
            onClick={async () => {
              if (await copyText(json)) app.showToast("Copied.");
              else {
                area.current?.select();
                app.showToast("Select the text and copy it (Ctrl+C).", "error");
              }
            }}
          >
            Copy
          </button>
          <button type="button" className="primary" onClick={() => downloadText(filename, json) || app.showToast("Downloading isn't allowed here; copy it instead.", "error")}>
            Download
          </button>
        </>
      }
    >
      <textarea ref={area} className="json-box" readOnly value={json} spellCheck={false} aria-label="JSON" />
      <p className="hint">Import reads this file back, here or on another computer.</p>
    </Dialog>
  );
}

export function ImportDialog({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const [text, setText] = useState("");
  const [replace, setReplace] = useState(true);
  const [busy, setBusy] = useState(false);
  const [showTemplate, setShowTemplate] = useState(false);
  const parsed = text.trim() ? parseMonsterJson(text) : undefined;

  const readFile = async (file: File) => {
    if (file.size > 20_000_000) {
      app.showToast("That file is too big (20 MB at most).", "error");
      return;
    }
    setText(await file.text());
  };

  const doImport = async (monsters: Monster[]) => {
    setBusy(true);
    try {
      const r = await importCustom(monsters, replace);
      app.showToast([r.added ? `Added ${r.added}` : "", r.replaced ? `replaced ${r.replaced}` : ""].filter(Boolean).join(", ") + ` monster${r.added + r.replaced === 1 ? "" : "s"}.`);
      onClose();
    } catch (err) {
      app.showToast((err as Error)?.message || String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  if (showTemplate) {
    return <ExportDialog title="Monster template" json={JSON.stringify(MONSTER_TEMPLATE, null, 2)} filename="monster-template.json" onClose={() => setShowTemplate(false)} />;
  }

  return (
    <Dialog
      title="Import monsters"
      onClose={onClose}
      actions={
        <button type="button" className="primary" disabled={busy || !parsed?.monsters.length} onClick={() => parsed && void doImport(parsed.monsters)}>
          {parsed?.monsters.length ? `Import ${parsed.monsters.length}` : "Import"}
        </button>
      }
    >
      <p className="small">
        Choose a JSON file or paste JSON: one monster, a list, or a file exported from here.{" "}
        <button type="button" className="link-btn" onClick={() => setShowTemplate(true)}>
          See the template
        </button>
      </p>
      <input type="file" accept=".json,application/json" onChange={(e) => e.target.files?.[0] && void readFile(e.target.files[0])} aria-label="JSON file" />
      <textarea className="json-box" value={text} onChange={(e) => setText(e.target.value)} placeholder='{"name": "…", "ac": 13, "hp": 22, …}' spellCheck={false} aria-label="JSON" />
      <label className="check-row">
        <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} /> Replace my monsters with the same name
      </label>
      {parsed ? (
        <div className="import-report">
          {parsed.monsters.length ? <p className="good-text small">Ready: {parsed.monsters.map((m) => m.name).join(", ")}</p> : null}
          {parsed.errors.length ? (
            <div className="error-text small">
              <strong>{parsed.errors.length === 1 ? "1 problem" : `${parsed.errors.length} problems`} (those monsters won't be imported):</strong>
              <ul>
                {parsed.errors.slice(0, 20).map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {parsed.warnings.length ? (
            <details className="small muted">
              <summary>{parsed.warnings.length} note{parsed.warnings.length === 1 ? "" : "s"}</summary>
              <ul>
                {parsed.warnings.slice(0, 40).map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      ) : null}
    </Dialog>
  );
}
