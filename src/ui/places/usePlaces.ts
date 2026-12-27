/**
 * The places of the open map, ready to show: each location key with its
 * text taken apart, its creatures found in the library, and its encounters.
 */
import { useEffect, useMemo, useState } from "react";
import { type Creature, type CreatureList, chosen, findCreatures, nameIndex } from "../../dm/creatures";
import type { EncounterSummary } from "../../dm/encounterModel";
import { type KeyText, type PlaceLabel, type TextLink, linksIn, pagesIn, placeLabel, plainWords, readKeyText } from "../../dm/keyText";
import type { MonsterEntry } from "../../dm/library";
import { loadPicks } from "../../dm/places";
import { onDm } from "../../dm/store";
import type { LocationKey } from "../../obr/locationKeys";
import { useEncounters, useLibrary } from "../dm/hooks";

export interface Place {
  key: LocationKey;
  label: PlaceLabel;
  text: KeyText;
  creatures: CreatureList;
  encounters: EncounterSummary[];
  /** The links of its "Play:" part. */
  music: TextLink[];
  /** The names in its "Page:" part. */
  pages: string[];
}

/** The monster picked for each name, where it isn't the first one with that name. */
export function usePicks(): Record<string, string> {
  const [picks, setPicks] = useState<Record<string, string>>({});
  useEffect(() => {
    let alive = true;
    const read = () => void loadPicks().then((p) => alive && setPicks(p));
    read();
    const stop = onDm("places", read);
    return () => {
      alive = false;
      stop();
    };
  }, []);
  return picks;
}

export interface Places {
  places: Place[];
  /** Which monster a creature is, with the DM's own choice. */
  monsterOf: (c: Creature) => MonsterEntry | undefined;
  /** A book's name. */
  bookOf: (e: MonsterEntry) => string;
  /** A scene is open. */
  ready: boolean;
  /** The monster library is there: whoever isn't found isn't in it. */
  libraryReady: boolean;
}

export function usePlaces(): Places {
  const { encounters, locations, ready } = useEncounters();
  const { entries, index, loading } = useLibrary();
  const picks = usePicks();
  const names = useMemo(() => nameIndex(entries), [entries]);
  // The scene changes with every token that's moved: a key is read again only when its text changed
  const texts = locations.map((l) => l.description).join("\u0000");
  const read = useMemo(() => {
    const m = new Map<string, Pick<Place, "text" | "creatures" | "music" | "pages">>();
    for (const d of texts.split("\u0000")) {
      if (m.has(d)) continue;
      const text = readKeyText(d);
      const part = (kind: string) => text.parts.filter((p) => p.kind === kind).map((p) => p.text);
      m.set(d, { text, creatures: findCreatures(text, names), music: part("play").flatMap(linksIn), pages: part("page").flatMap(pagesIn) });
    }
    return m;
  }, [texts, names]);
  const places = useMemo(
    () => locations.map((key) => ({ key, label: placeLabel(key), encounters: encounters.filter((e) => e.enc.loc === key.id), ...read.get(key.description)! })),
    [locations, encounters, read],
  );
  return {
    places,
    monsterOf: (c) => chosen(c, picks, entries),
    bookOf: (e) => (e.custom ? "Yours" : (index?.sources.find((s) => s.id === e.source)?.name ?? "")),
    ready,
    libraryReady: !loading,
  };
}

/** Whether every word of a search is somewhere in the place; where, if not in its name. */
export function matchPlace(place: Place, query: string): { snippet?: string } | undefined {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return {};
  const name = `${place.label.number} ${place.label.title}`.toLowerCase();
  const text = plainWords(`${place.key.description.replace(/^\s*#[^\n]*\n/, "")}\n${place.key.playerInfo}`);
  const lower = text.toLowerCase();
  if (!words.every((w) => name.includes(w) || lower.includes(w))) return undefined;
  const first = words.find((w) => !name.includes(w));
  if (!first) return {};
  const at = lower.indexOf(first);
  const from = at < 30 ? 0 : text.indexOf(" ", at - 30) + 1;
  return { snippet: `${from ? "… " : ""}${text.slice(from, at + 60).trim()}${at + 60 < text.length ? " …" : ""}` };
}
