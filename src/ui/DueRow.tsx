/** One roll somebody asked this player's character for, with its button. The same on the sheet and in the window on the map. */
import { type ReactNode, useState } from "react";
import { type DueRoll, dueWords } from "../obr/myRolls";
import { readRules } from "../obr/openCalls";
import type { CharacterStore } from "../sheet/store";
import { useApp } from "./context";
import { type DueResult, makeDue } from "./dueRolls";
import { Icon } from "./Icon";
import { useScene } from "./sceneStore";

const ICON: Record<DueRoll["what"]["kind"], string> = { call: "d20", again: "d20", concentration: "focus", initiative: "swords", death: "heart", rest: "moon" };

export function DueRow({ due, store, name, onResult, children }: { due: DueRoll; store: CharacterStore | undefined; name?: boolean; onResult?: (r: DueResult) => void; children?: ReactNode }) {
  const app = useApp();
  const rules = readRules(useScene().metadata);
  const [busy, setBusy] = useState(false);
  const words = dueWords(due, rules.dc);
  const ready = !!store?.sheet;
  const d20 = due.what.kind !== "rest";
  const go = (e?: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }) => {
    if (!store) return;
    setBusy(true);
    makeDue(app, store, due, e)
      .then((r) => {
        if (!r) return;
        if (onResult) onResult(r);
        else app.showToast(`${words.roll}: ${r.text}`);
      })
      .catch((err) => app.showToast((err as Error)?.message || String(err), "error"))
      .finally(() => setBusy(false));
  };
  return (
    <div className={`due due-${due.what.kind}`} role="group" aria-label={`${due.name}: ${words.roll}`}>
      <span className="due-icon" aria-hidden>
        <Icon name={ICON[due.what.kind]} size={20} />
      </span>
      <div className="due-text">
        <div className="due-what">
          {name ? <span className="due-name">{due.name}: </span> : null}
          <b>{words.roll}</b>
          {words.dc !== undefined ? <span className="due-dc">DC {words.dc}</span> : null}
        </div>
        <div className="small muted">{words.about}</div>
        <div className="due-do">
          <button type="button" className="primary small" disabled={busy || !ready || app.rolling > 0} onClick={(e) => go(e)} title={d20 ? "Shift: advantage, ctrl: disadvantage" : undefined}>
            {busy ? "Rolling…" : !ready ? "One moment…" : words.button}
          </button>
          {d20 ? (
            <>
              <button type="button" className="small ghost" disabled={busy || !ready} onClick={() => go({ shiftKey: true })} title="Roll twice and keep the higher">
                Advantage
              </button>
              <button type="button" className="small ghost" disabled={busy || !ready} onClick={() => go({ ctrlKey: true })} title="Roll twice and keep the lower">
                Disadvantage
              </button>
            </>
          ) : null}
          {children}
        </div>
      </div>
    </div>
  );
}
