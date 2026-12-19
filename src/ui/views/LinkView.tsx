import { useState } from "react";
import OBR from "@owlbear-rodeo/sdk";
import { useApp } from "../context";
import { Avatar } from "../components";
import { linkTokens } from "../../obr/tokens";
import { pluginId } from "../../obr/ids";
import { inOwlbear } from "../../obr/env";

/** Shown from the token context menu: pick which of your characters this token is. */
export function LinkView({ itemId }: { itemId: string }) {
  const { characters, player } = useApp();
  const [error, setError] = useState<string>();

  const close = () => {
    if (inOwlbear) void OBR.popover.close(pluginId("link-popover"));
  };

  async function link(id: string, name: string) {
    try {
      await linkTokens([itemId], { characterId: id, name, ownerId: player.id, ownerName: player.name });
      if (inOwlbear) void OBR.notification.show(`Linked the token to ${name}`, "SUCCESS");
      close();
    } catch {
      setError("You don't have permission to change that token. Ask your GM to let players edit their tokens.");
    }
  }

  return (
    <div className="link-view">
      <h2>Link to a DiceCloud character</h2>
      {characters.length ? (
        <div className="saved-list">
          {characters.map((c) => (
            <button type="button" key={c.id} className="saved-item" onClick={() => void link(c.id, c.name)}>
              <Avatar src={c.picture} name={c.name} size={32} />
              <span className="saved-text">
                <span className="saved-name">{c.name}</span>
                {c.summary ? <span className="saved-sub">{c.summary}</span> : null}
              </span>
            </button>
          ))}
        </div>
      ) : (
        <p className="muted">Import a character first: open DiceCloud Sheets from the toolbar and paste your character's link.</p>
      )}
      {error ? <p className="error-text">{error}</p> : null}
      <p className="hint">Linked tokens show the character's HP and AC. You and the GM can open the sheet from the token.</p>
      <button type="button" className="ghost" onClick={close}>
        Cancel
      </button>
    </div>
  );
}
