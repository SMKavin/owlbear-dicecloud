/**
 * The character's own switches and buffs from DiceCloud ("Raging", "Load
 * Wizard Spells"). They belong to the DiceCloud sheet, so they stay apart
 * from the effects of the game, and fold away for whoever doesn't need them.
 */
import { useState } from "react";
import { groupEffects } from "../dicecloud/effects";
import { propTitle } from "../dicecloud/normalize";
import type { DCProp } from "../dicecloud/types";
import type { CharacterStore } from "../sheet/store";
import { readJSON, writeJSON } from "../storage";
import { Icon } from "./Icon";

const FOLDED = "dicecloud.folded";

export function DiceCloudBox({ store, onBuff }: { store: CharacterStore; onBuff: (p: DCProp) => void }) {
  const [folded, setFolded] = useState(() => readJSON<boolean>(FOLDED, false));
  const { toggles, buffs } = store.sheet!;
  if (!toggles.length && !buffs.length) return null;
  const groups = groupEffects(buffs);
  const count = toggles.length + groups.length;
  return (
    <section className={`dc-box ${folded ? "folded" : ""}`} aria-label="Switches and buffs from DiceCloud">
      <button
        type="button"
        className="dc-fold"
        aria-expanded={!folded}
        title={folded ? "Show them" : "Fold them away"}
        onClick={() => {
          writeJSON(FOLDED, !folded);
          setFolded(!folded);
        }}
      >
        <Icon name="chevron" size={13} />
        From the DiceCloud sheet{folded ? ` (${count})` : ""}
      </button>
      {folded ? null : (
        <div className="dc-chips">
          {toggles.map((t) => {
            const on = t.enabled ? true : t.disabled ? false : !!t.condition?.value;
            const flippable = !!t.enabled || !!t.disabled;
            return (
              <button
                type="button"
                key={t._id}
                className={`chip toggle ${on ? "on" : ""}`}
                role="switch"
                aria-checked={on}
                disabled={!store.canWrite || !flippable}
                title={store.canWrite ? (flippable ? `Turn ${on ? "off" : "on"}` : "Set by a calculation in DiceCloud") : "Log in to DiceCloud (settings) to switch this from Owlbear"}
                onClick={() => store.flipToggle(t)}
              >
                <span className="mini-switch" aria-hidden />
                {propTitle(t)}
              </button>
            );
          })}
          {/* One chip per buff, even if it was added more than once */}
          {groups.map((group) => (
            <button type="button" key={group[0]._id} className={`chip buff ${group.length > 1 ? "repeated" : ""}`} onClick={() => onBuff(group[0])} title={group.length > 1 ? `Added ${group.length} times. Show details` : "Show details"}>
              {propTitle(group[0])}
              {group.length > 1 ? ` ×${group.length}` : ""}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
