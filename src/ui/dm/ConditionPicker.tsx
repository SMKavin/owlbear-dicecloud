/**
 * Choosing a condition to add: the 5e conditions, and with Condition
 * Markers installed, its other markers too ("Blessed", "Raging"...).
 */
import { useEffect, useState } from "react";
import { BASIC_CONDITIONS, CONCENTRATING_MARKER, conditionKey, conditionLabel } from "../../dm/conditionNames";
import { markerConditions } from "../../obr/conditionMarkers";

/** Condition Markers' list, or undefined when it isn't installed (asked once). */
export function useMarkerConditions(): string[] | undefined {
  const [names, setNames] = useState<string[]>();
  useEffect(() => {
    let alive = true;
    void markerConditions().then((n) => alive && setNames(n));
    return () => {
      alive = false;
    };
  }, []);
  return names;
}

/** Extra conditions Condition Markers can show, beyond the 5e ones. */
export function extraConditions(markers: string[] | undefined): string[] {
  if (!markers) return [];
  return markers
    .filter((n) => n !== CONCENTRATING_MARKER)
    .map(conditionKey)
    .filter((k) => !BASIC_CONDITIONS.includes(k));
}

export function ConditionPicker({
  have,
  immune,
  onPick,
  label = "+ Condition",
  className = "cs-add-condition",
}: {
  have: readonly string[];
  immune?: Set<string>;
  onPick: (condition: string) => void;
  label?: string;
  className?: string;
}) {
  const markers = useMarkerConditions();
  const extras = extraConditions(markers).filter((k) => !have.includes(k));
  return (
    <select className={className} value="" onChange={(e) => e.target.value && onPick(e.target.value)} aria-label="Add a condition">
      <option value="">{label}</option>
      <optgroup label="Conditions">
        {BASIC_CONDITIONS.filter((c) => !have.includes(c)).map((c) => (
          <option key={c} value={c} disabled={immune?.has(c)}>
            {conditionLabel(c)}
            {immune?.has(c) ? " (immune)" : ""}
          </option>
        ))}
      </optgroup>
      {extras.length ? (
        <optgroup label="More markers (Condition Markers)">
          {extras.map((c) => (
            <option key={c} value={c}>
              {conditionLabel(c)}
            </option>
          ))}
        </optgroup>
      ) : null}
    </select>
  );
}
