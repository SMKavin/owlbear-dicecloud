/**
 * The bar over the map while keys are clicked to their places: which one is
 * next, and skip, back and stop. See obr/placeKeys.ts, which does the work.
 */
import { useEffect, useState } from "react";
import { PLACING } from "../../dm/placesKept";
import { tellBackground } from "../../obr/frames";
import type { PlacingState, PlacingStep } from "../../obr/placeKeys";
import { onStorageKey, readJSON } from "../../storage";
import { IconButton } from "../components";
import { Icon } from "../Icon";
import "./places.css";

/** What's being placed now, if anything is. */
export function usePlacing(): PlacingState | undefined {
  const [state, setState] = useState(() => readJSON<PlacingState | null>(PLACING, null) ?? undefined);
  useEffect(() => onStorageKey(PLACING, () => setState(readJSON<PlacingState | null>(PLACING, null) ?? undefined)), []);
  return state;
}

export function PlacingBar() {
  const now = usePlacing();
  // It stays as it was for the moment until Owlbear has closed the window
  const [last, setLast] = useState(now);
  useEffect(() => {
    if (now) setLast(now);
  }, [now]);
  const step = (s: PlacingStep) => tellBackground({ type: "placing", step: s });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && step("stop");
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  if (!last) return null;
  const { number, title, placed, total, back, again } = last;
  return (
    <div className="pl-bar" role="status">
      <span className="pl-big">{number}</span>
      <span className="pl-bar-text">
        <b>{again ? `Click where ${number} goes now` : `Click where ${number} goes`}</b>
        <span className="muted small">
          {title ? `${title} · ` : ""}
          {total > 1 ? `${placed} of ${total} placed` : "Escape stops"}
        </span>
      </span>
      {total > 1 ? (
        <>
          <button type="button" className="small" disabled={!back} onClick={() => step("back")}>
            <Icon name="back" size={13} /> Back
          </button>
          <button type="button" className="small" title={again ? "It stays where it is" : "Leave it out for now"} onClick={() => step("skip")}>
            Skip
          </button>
        </>
      ) : null}
      <IconButton icon="close" size={16} label="Stop placing" onClick={() => step("stop")} />
    </div>
  );
}
