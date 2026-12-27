/**
 * A buff that's on the character in DiceCloud, in a window: what it says, the
 * switches and buttons in it, and ending it.
 */
import { useState } from "react";
import { activeCopies, changesTheSheet, onCharacter } from "../dicecloud/effects";
import { propTitle } from "../dicecloud/normalize";
import type { CharacterData, DCProp } from "../dicecloud/types";
import { appliedByAction, canOfferEnd, effectBlockedBecause } from "../engine/effects";
import { sentences } from "../engine/format";
import { situationLines } from "../engine/situation";
import type { CharacterStore } from "../sheet/store";
import { Dialog } from "./components";
import { Cards, Controls } from "./Controls";
import { useApp } from "./context";
import { endBuffs } from "./effects/change";
import { Markdown } from "./Markdown";
import { ShareButton } from "./ShareButton";
import type { OnCharacter } from "./situation";

/** Ends DiceCloud's buffs with what they belong to here, and says so, with an Undo. */
export function useEndBuffs(store: CharacterStore, on: OnCharacter): (buffs: readonly DCProp[], text: string, back: string) => Promise<void> {
  const app = useApp();
  return async (buffs, text, back) => {
    try {
      const undo = await endBuffs(buffs, on, store, app.player.role);
      app.showToast(text, "info", undo && { label: "Undo", run: async () => void (await undo()), done: back });
    } catch (err) {
      app.showToast((err as Error)?.message || String(err), "error");
    }
  };
}

/** What DiceCloud says about a buff. */
export const textOf = (buff: DCProp | undefined): string | undefined => buff?.description?.value || buff?.description?.text || undefined;

/** More than one of a buff: DiceCloud adds up the numbers of each. */
export const timesOver = (char: CharacterData, group: readonly DCProp[]) => `It's on ${group.length} times in DiceCloud${changesTheSheet(char, group[0]) ? `, so it counts ${group.length} times` : ""}.`;

export function BuffWindow({ store, on, buff, onClose }: { store: CharacterStore; on: OnCharacter; buff: DCProp; onClose: () => void }) {
  const char = store.char!;
  const [busy, setBusy] = useState(false);
  const endThem = useEndBuffs(store, on);
  const copies = activeCopies(char, buff);
  // One inside a feature (no action put it on) has no copies on the character
  const removable = copies.length ? copies : [buff];
  const count = removable.length;
  const extra = store.extraCopies(buff);
  const stuck = effectBlockedBecause(char, store.view, buff);
  const name = propTitle(buff);
  // What's on the character itself can always be ended. For what's part of
  // something else, its library may hide that
  const endable = store.canWrite && (onCharacter(char, buff) || appliedByAction(char, store.view, buff) || canOfferEnd(buff, count, stuck));
  const end = (which: readonly DCProp[], text: string, back: string) => {
    setBusy(true);
    void endThem(which, text, back).finally(onClose);
  };
  return (
    <Dialog
      title={name}
      className="effect-info"
      onClose={onClose}
      actions={
        endable ? (
          <>
            {extra.length && !stuck ? (
              <button type="button" className="ghost" disabled={busy} onClick={() => end(extra, `The extra copies of ${name} are gone.`, "They're back.")}>
                Remove extra copies
              </button>
            ) : null}
            <button type="button" className="danger" disabled={busy} onClick={() => end(removable, `${name} is over.`, `${name} is back.`)}>
              End this effect
            </button>
          </>
        ) : undefined
      }
    >
      {count > 1 ? <p className="blocked-reason">{timesOver(char, removable)}</p> : null}
      {stuck ? <p className="blocked-reason">{stuck}. Nothing in it can be used right now.</p> : null}
      <Markdown text={textOf(buff) || sentences(situationLines({ name })) || "No description."} />
      <Cards of={buff} />
      <Controls store={store} of={buff} />
      {store.editable && !store.canWrite ? <p className="hint">It's in DiceCloud: end it there, or here once you log in to DiceCloud in the settings.</p> : null}
      {store.editable && textOf(buff) ? (
        <div className="row-tools">
          <ShareButton store={store} prop={buff} />
        </div>
      ) : null}
    </Dialog>
  );
}
