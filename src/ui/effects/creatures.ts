/**
 * Everyone an effect can be put on: who's in the turn order, the other
 * characters and monsters on the map, and characters of the party without a
 * token here. Players only get those they can see.
 */
import { useEffect, useMemo, useState } from "react";
import type { Item } from "@owlbear-rodeo/sdk";
import { type CombatantKind, type FightView, imageOf, ownOn } from "../../dm/combat";
import { readInstance } from "../../dm/instances";
import type { Whose } from "../../obr/ask";
import { readLink, readVitals } from "../../obr/ids";
import { type PartyMember, getEveryone, onPartyChange } from "../../obr/party";
import type { CharacterStore } from "../../sheet/store";
import { useApp } from "../context";
import { useFight, useScene } from "../dm/hooks";
import { type Caster, casterOfVitals } from "./caster";

export interface Creature {
  /** Its place in the turn order, its token, or its character. */
  key: string;
  whose: Whose;
  name: string;
  kind: CombatantKind;
  image?: string;
  /** In the turn order. */
  fighting: boolean;
  /** This player's own character. */
  mine: boolean;
  token?: string;
  concentration?: string;
  /** Down. */
  out?: boolean;
  /** Players don't see it. */
  hidden?: boolean;
  /** GM: its stat block, for its save DC and what it's immune to. */
  monsterId?: string;
  /** It's this one's turn. */
  turn?: boolean;
  /** The GM knows everyone's. */
  hp?: number;
  ac?: number;
  /** What a character brings to a spell, as its player shares it. */
  caster?: Caster;
  /** Spells it has on a place now (Moonbeam), and how much longer. */
  places?: { name: string; left?: number }[];
  /** A token nobody knows more about, outside the turn order: it can only have conditions. */
  plain?: boolean;
}

/** Any other token. */
export const plainCreature = (i: Item): Creature => ({ key: i.id, whose: { token: i.id, name: i.name }, name: i.name, kind: "other", image: imageOf(i), fighting: false, mine: false, hidden: !i.visible || undefined, token: i.id, plain: true });

export function creaturesHere(o: { items: readonly Item[]; view?: FightView; members: readonly PartyMember[]; role: "GM" | "PLAYER"; me: string; sheet?: { id: string; name: string } }): Creature[] {
  const out: Creature[] = [];
  const tokens = new Map(o.items.map((i) => [i.id, i]));
  const had = { tokens: new Set<string>(), characters: new Set<string>() };
  for (const r of o.view?.rows ?? []) {
    const token = r.tokenId ? tokens.get(r.tokenId) : undefined;
    const link = readLink(token?.metadata);
    out.push({
      key: r.id,
      whose: { combatant: r.id, token: r.tokenId, character: link?.characterId, name: r.name },
      name: r.name,
      kind: r.kind,
      image: r.image,
      fighting: true,
      mine: !!link && link.ownerId === o.me,
      hidden: token?.visible === false || undefined,
      token: r.tokenId,
      concentration: r.concentration,
      out: r.out || undefined,
      monsterId: r.monsterId,
      turn: r.turn || undefined,
      hp: r.hp,
      ac: r.ac,
      caster: link ? casterOfVitals(readVitals(token?.metadata)) : undefined,
      places: r.effects.flatMap((e) => (e.place && e.mine ? [{ name: e.on.name, left: e.left }] : [])),
    });
    if (r.tokenId) had.tokens.add(r.tokenId);
    if (link) had.characters.add(link.characterId);
  }
  for (const i of o.items) {
    if (had.tokens.has(i.id) || (i.layer !== "CHARACTER" && i.layer !== "MOUNT") || (o.role !== "GM" && !i.visible)) continue;
    const link = readLink(i.metadata);
    const inst = readInstance(i);
    const vitals = link ? readVitals(i.metadata) : undefined;
    if ((!link && !inst) || (link && had.characters.has(link.characterId))) continue;
    out.push({
      key: i.id,
      whose: { token: i.id, character: link?.characterId, name: inst?.name ?? link?.name ?? i.name },
      name: inst?.name ?? link?.name ?? i.name,
      kind: inst ? "monster" : "character",
      image: imageOf(i),
      fighting: false,
      mine: !!link && link.ownerId === o.me,
      hidden: !i.visible || undefined,
      token: i.id,
      concentration: (o.role === "GM" ? inst?.concentration : undefined) ?? vitals?.conc,
      out: (!!inst && inst.hp <= 0) || undefined,
      monsterId: o.role === "GM" ? inst?.monsterId : undefined,
      hp: o.role === "GM" ? (inst?.hp ?? vitals?.hp) : undefined,
      ac: o.role === "GM" ? (inst?.ac ?? vitals?.ac) : undefined,
      caster: link ? casterOfVitals(vitals) : undefined,
      places: ownOn(i).flatMap((e) => (e.place && !e.by ? [{ name: e.name, left: e.left }] : [])),
    });
    if (link) had.characters.add(link.characterId);
  }
  // Characters without a token here
  const more = (character: string, name: string, mine: boolean, image?: string, concentration?: string) => {
    if (had.characters.has(character)) return;
    had.characters.add(character);
    out.push({ key: `char:${character}`, whose: { character, name }, name, kind: "character", image, fighting: false, mine, concentration });
  };
  if (o.sheet) more(o.sheet.id, o.sheet.name, true);
  for (const m of o.members) for (const c of m.info?.characters ?? []) more(c.id, c.name, m.id === o.me, c.picture, c.concentration);
  return out;
}

/** The same, kept current. `store`: the sheet it's asked from. */
export function useCreatures(store?: CharacterStore): Creature[] {
  const { player } = useApp();
  const scene = useScene();
  const { view } = useFight();
  const [members, setMembers] = useState<PartyMember[]>([]);
  useEffect(() => {
    let alive = true;
    const read = () => void getEveryone().then((m) => alive && setMembers(m), () => undefined);
    read();
    const stop = onPartyChange(read);
    return () => {
      alive = false;
      stop();
    };
  }, []);
  const sheet = store?.editable && store.sheet ? store.sheet.name : undefined;
  return useMemo(
    () => creaturesHere({ items: scene.items, view, members, role: player.role, me: player.id, sheet: sheet && store ? { id: store.id, name: sheet } : undefined }),
    [scene.items, view, members, player.role, player.id, sheet, store],
  );
}

/** The one somebody's words are about. */
export const creatureOf = (creatures: readonly Creature[], who: Whose) =>
  creatures.find((c) => (who.combatant && c.whose.combatant === who.combatant) || (who.token && c.token === who.token) || (who.character && c.whose.character === who.character));

/** The one a sheet is of. */
export const sheetCreature = (creatures: readonly Creature[], characterId: string | undefined) => (characterId ? creatures.find((c) => c.whose.character === characterId) : undefined);
