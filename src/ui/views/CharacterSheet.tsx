import { useCallback, useEffect, useRef, useState } from "react";
import OBR from "@owlbear-rodeo/sdk";
import { useApp, useStore } from "../context";
import { useCharacterStore, useVitalsSync } from "../hooks";
import { findPartyCharacter, getPartyMembers, onPartyChange } from "../../obr/party";
import { requestSharedSheet, watchOwnerState } from "../../obr/sheetShare";
import { inOwlbear, whenReady } from "../../obr/env";
import { TokenVitals, readVitals } from "../../obr/ids";
import type { SheetRef } from "../panels";
import { SheetView } from "./SheetView";

/**
 * A character's sheet, opened from a token, the turn order or the GM's party
 * list. Your own characters are editable; the GM sees other players'
 * characters read-only, with the state their browser sends.
 */
export function CharacterSheet({ of, mode, onClose, onName }: { of: SheetRef; mode: "popover" | "modal"; onClose?: () => void; onName?: (name: string) => void }) {
  const { characters, player } = useApp();
  const { characterId, itemId, ownerId } = of;
  const mine = characters.some((c) => c.id === characterId) && (!ownerId || ownerId === player.id || !player.id);
  const store = useCharacterStore(characterId, mine);
  useVitalsSync(mine ? store : undefined);
  const [tokenVitals, setTokenVitals] = useState<TokenVitals>();
  const [owner, setOwner] = useState<{ name?: string; found: boolean; fetchedAt?: number; picture?: string }>({ found: false });
  const allowed = mine || player.role === "GM";
  const version = useStore(store);
  const [sharing, setSharing] = useState<{ state: "idle" | "asking" | "failed"; error?: string }>({ state: "idle" });
  const lastAsk = useRef(0);

  useEffect(() => {
    if (!inOwlbear || !itemId) return;
    let stop: (() => void) | undefined;
    let alive = true;
    void whenReady().then(async () => {
      const read = (items: { id: string; metadata: Record<string, unknown> }[]) => {
        const item = items.find((i) => i.id === itemId);
        if (item) setTokenVitals(readVitals(item.metadata));
      };
      try {
        read(await OBR.scene.items.getItems([itemId]));
        if (alive) stop = OBR.scene.items.onChange(read);
      } catch {
        /* scene not ready */
      }
    });
    return () => {
      alive = false;
      stop?.();
    };
  }, [itemId]);

  // Someone else's character: who it belongs to, from the party list
  useEffect(() => {
    if (!store || mine || !inOwlbear) return;
    const apply = (members: Awaited<ReturnType<typeof getPartyMembers>>) => {
      const found = findPartyCharacter(members, characterId, ownerId);
      setOwner({ name: found?.member.name, found: !!found, fetchedAt: found?.character.fetchedAt, picture: found?.character.picture });
    };
    void getPartyMembers().then(apply);
    return onPartyChange(apply);
  }, [store, mine, characterId, ownerId]);

  // ...and their session state (HP spent, slots, uses), sent by their browser while this is open
  useEffect(() => {
    if (!store || mine || !inOwlbear || player.role !== "GM" || !ownerId || !player.id) return;
    return watchOwnerState(characterId, ownerId, player, (state) => store.setExternalState(state));
  }, [store, mine, characterId, ownerId, player]);

  // GM: DiceCloud won't show this character to the GM's account, so get a
  // copy from the owner's browser (and a fresh one when theirs is newer)
  const asking = useRef(false);
  const ownerName = useRef<string | undefined>(undefined);
  ownerName.current = owner.name;
  const askOwner = useCallback(async () => {
    if (!store || !ownerId || asking.current) return;
    asking.current = true;
    lastAsk.current = Date.now();
    setSharing({ state: "asking" });
    try {
      const { data, fetchedAt } = await requestSharedSheet(characterId, ownerId, player);
      store.setSharedData(data, fetchedAt, ownerName.current || "the player");
      setSharing({ state: "idle" });
    } catch (err) {
      setSharing({ state: "failed", error: (err as Error)?.message || String(err) });
    } finally {
      asking.current = false;
    }
  }, [store, ownerId, characterId, player]);

  useEffect(() => {
    if (!store || mine || !inOwlbear || player.role !== "GM" || !ownerId || ownerId === player.id) return;
    if (sharing.state !== "idle") return;
    const status = store.status;
    if (!store.char) {
      if (status.error) void askOwner();
      return;
    }
    if (!status.refreshError && !status.sharedFrom) return; // DiceCloud shows it to us
    if (status.sharedFrom) {
      const newer = (owner.fetchedAt ?? 0) > (store.char.fetchedAt ?? 0);
      if (!newer || Date.now() - lastAsk.current < 20_000) return;
    }
    void askOwner();
  }, [store, version, mine, player, ownerId, sharing.state, owner.fetchedAt, askOwner]);

  const name = store?.sheet?.name;
  useEffect(() => {
    if (name) onName?.(name);
  }, [name, onName]);

  if (player.id && !allowed) {
    return (
      <div className="import-view">
        <p className="lead">This sheet belongs to another player. Only they and the GM can open it.</p>
        {onClose ? (
          <button type="button" onClick={onClose}>
            Close
          </button>
        ) : null}
      </div>
    );
  }
  if (!store) return null;
  return (
    <SheetView
      store={store}
      mode={mode}
      of={of}
      tokenVitals={mine || owner.found ? undefined : tokenVitals}
      ownerName={mine ? undefined : owner.name}
      portrait={mine ? undefined : owner.picture}
      onClose={onClose}
      sharing={
        sharing.state === "idle"
          ? undefined
          : {
              state: sharing.state,
              error: sharing.error,
              retry: () => {
                setSharing({ state: "idle" });
                void store.refresh();
              },
            }
      }
    />
  );
}
