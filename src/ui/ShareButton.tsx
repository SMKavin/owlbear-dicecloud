import { useState } from "react";
import type { DCProp } from "../dicecloud/types";
import { propTitle } from "../dicecloud/normalize";
import type { CharacterStore } from "../sheet/store";
import { publishCard } from "../obr/rollLog";
import { useApp } from "./context";
import { buildShareCard } from "./sharing";
import { Icon } from "./Icon";

/** Posts a property's description to the table log, for everyone to read. */
export function ShareButton({ store, prop }: { store: CharacterStore; prop: DCProp }) {
  const app = useApp();
  const [shared, setShared] = useState(false);
  const share = async () => {
    const card = buildShareCard(store, prop, app.player, app.visibility);
    if (!card) return;
    try {
      await publishCard(card, app.player);
    } catch (err) {
      app.showToast(`Couldn't share ${propTitle(prop)}: ${(err as Error)?.message || err}`, "error");
      return;
    }
    setShared(true);
    setTimeout(() => setShared(false), 4000);
    const to = app.visibility === "gm" ? " for the GM" : app.visibility === "self" ? " (only you can see it)" : "";
    app.showToast(`Shared ${propTitle(prop)} to the log${to}`);
  };
  return (
    <button type="button" className="ghost small share-btn" onClick={() => void share()} title="Post this description to the table log">
      <Icon name="share" size={14} /> {shared ? "Shared" : "Share to log"}
    </button>
  );
}
