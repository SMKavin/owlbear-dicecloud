/**
 * The popovers a monster token's right-click menu opens: choosing which
 * monster a token is, and the token's combat sheet.
 */
import { useEffect, useState } from "react";
import OBR from "@owlbear-rodeo/sdk";
import { useApp } from "../context";
import { DockedCard, Empty, IconButton } from "../components";
import { RollCardView } from "../RollCardView";
import { MonsterStrike } from "../effects/Against";
import { gmApplyHandler } from "../views/LogTab";
import { inOwlbear, whenReady } from "../../obr/env";
import { pluginId } from "../../obr/ids";
import { openPanel } from "../panels";
import { getMonster } from "../../dm/library";
import { linkToken } from "../../dm/tokens";
import { MonsterSearch } from "./MonsterLibrary";
import { InstanceSheet } from "./CombatSheet";

function GmOnly({ children }: { children: React.ReactNode }) {
  const { player } = useApp();
  if (player.id && player.role !== "GM") return <Empty>Only the GM can see this.</Empty>;
  return <>{children}</>;
}

/** Pick the monster for a token; it becomes a fresh copy with its own HP. */
export function MonsterLinkView({ itemId }: { itemId: string }) {
  const app = useApp();
  const [busy, setBusy] = useState(false);
  const [tokenName, setTokenName] = useState("");
  useEffect(() => {
    if (!inOwlbear || !itemId) return;
    let alive = true;
    void whenReady()
      .then(() => OBR.scene.items.getItems([itemId]))
      .then(([item]) => alive && setTokenName(item?.name ?? ""))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [itemId]);
  const close = () => (inOwlbear ? void OBR.popover.close(pluginId("monster-link")) : window.close());
  const pick = async (id: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const monster = await getMonster(id);
      if (!monster) throw new Error("Couldn't load that monster.");
      const inst = await linkToken(itemId, monster);
      if (inOwlbear) {
        void OBR.notification.show(`${tokenName || "The token"} is now ${inst.name}`);
        // Straight to its sheet, in a panel that stays open over the map
        await openPanel(`monster:${itemId}`);
      }
      close();
    } catch (err) {
      app.showToast((err as Error)?.message || String(err), "error");
      setBusy(false);
    }
  };
  return (
    <GmOnly>
      <div className="link-view monster-link-view">
        <div className="import-head">
          <h1>Which monster is {tokenName ? `“${tokenName}”` : "this token"}?</h1>
          <IconButton icon="close" label="Close" onClick={close} />
        </div>
        <MonsterSearch onOpen={(id) => void pick(id)} autoFocus />
      </div>
    </GmOnly>
  );
}

/** The DM's last roll, docked at the bottom of the page it was rolled on. */
export function LastRollCard() {
  const app = useApp();
  if (!app.lastCard) return null;
  return (
    <DockedCard>
      <RollCardView card={app.lastCard} compact onClose={app.dismissCard} onApply={app.strike?.card === app.lastCard.id ? undefined : gmApplyHandler(app)} />
      <MonsterStrike />
    </DockedCard>
  );
}

/** A monster token's combat sheet in its own popover. */
export function MonsterSheetView({ tokenId }: { tokenId: string }) {
  const close = () => (inOwlbear ? void OBR.popover.close(pluginId("monster-sheet")) : window.close());
  return (
    <GmOnly>
      <div className="monster-sheet-view">
        <div className="popover-close">
          <IconButton icon="close" label="Close" onClick={close} />
        </div>
        <InstanceSheet id={tokenId} />
        <LastRollCard />
      </div>
    </GmOnly>
  );
}
