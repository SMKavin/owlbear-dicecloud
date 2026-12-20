import { useState } from "react";
import { fetchCreature, DiceCloudError } from "../../dicecloud/api";
import { normalizeCharacter, parseCharacterId } from "../../dicecloud/normalize";
import { buildSheet } from "../../sheet/model";
import { saveSnapshot, SavedCharacter, writeJSON } from "../../storage";
import { useApp } from "../context";
import { Avatar, IconButton, Spinner } from "../components";
import { Icon } from "../Icon";

export function classSummary(sheet: ReturnType<typeof buildSheet>): string {
  const classes = sheet.classes.filter((c) => c.level > 0).map((c) => `${c.name} ${c.level}`);
  const parts = [];
  if (sheet.race) parts.push(sheet.race);
  if (classes.length) parts.push(classes.join(" / "));
  else if (sheet.level) parts.push(`Level ${sheet.level}`);
  return parts.join(" · ");
}

export function ImportView({
  onImported,
  onOpen,
  onSettings,
  onLog,
  onParty,
  onDm,
  onCancel,
}: {
  onImported: (id: string) => void;
  onOpen: (id: string) => void;
  onSettings: () => void;
  onLog?: () => void;
  onParty?: () => void;
  onDm?: () => void;
  onCancel?: () => void;
}) {
  const { characters, setCharacters, account, settings } = useApp();
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();

  async function importCharacter() {
    const id = parseCharacterId(input);
    if (!id) {
      setError("Paste the link to your character, like https://dicecloud.com/character/AbCdEf123456789xy");
      return;
    }
    setLoading(true);
    setError(undefined);
    try {
      const data = await fetchCreature(id, { token: account?.token, url: settings.dicecloudUrl });
      const char = normalizeCharacter(data, { creatureId: id });
      const sheet = buildSheet(char, (p) => p);
      const now = Date.now();
      await saveSnapshot(char.id, data, now);
      const entry: SavedCharacter = {
        id: char.id,
        name: sheet.name,
        picture: sheet.picture,
        summary: classSummary(sheet),
        addedAt: now,
      };
      setCharacters([entry, ...characters.filter((c) => c.id !== char.id)]);
      writeJSON("active", char.id);
      setInput("");
      onImported(char.id);
    } catch (err) {
      setError(err instanceof DiceCloudError ? err.message : (err as Error)?.message || String(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="import-view">
      <div className="import-head">
        {onCancel ? <IconButton icon="back" label="Back" onClick={onCancel} /> : null}
        <h1>DiceCloud Sheets</h1>
        <IconButton icon="settings" label="Settings" onClick={onSettings} />
      </div>
      <p className="lead">Bring your DiceCloud character into Owlbear Rodeo. Paste the link to your character sheet:</p>
      <form
        className="import-form"
        onSubmit={(e) => {
          e.preventDefault();
          void importCharacter();
        }}
      >
        <input
          type="text"
          placeholder="https://dicecloud.com/character/…"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          aria-label="DiceCloud character link or ID"
          autoFocus
        />
        <button type="submit" className="primary" disabled={loading || !input.trim()}>
          {loading ? <Spinner /> : "Import"}
        </button>
      </form>
      {error ? <p className="error-text">{error}</p> : null}
      <p className="hint">
        {account ? (
          <>
            Logged in to DiceCloud{account.username ? ` as ${account.username}` : ""}, so private characters shared with you work too.
          </>
        ) : (
          <>
            The character needs to be shared as <b>anyone with the link can view</b>, or{" "}
            <button type="button" className="link-btn" onClick={onSettings}>
              log in to DiceCloud
            </button>{" "}
            to use private characters and save changes back.
          </>
        )}
      </p>

      {onLog || onParty || onDm ? (
        <div className="row gap import-links">
          {onDm ? (
            <button type="button" className="primary" onClick={onDm}>
              <Icon name="monster" size={16} /> DM tools
            </button>
          ) : null}
          {onLog ? (
            <button type="button" onClick={onLog}>
              <Icon name="log" size={16} /> Table log
            </button>
          ) : null}
          {onParty ? (
            <button type="button" onClick={onParty}>
              <Icon name="public" size={16} /> Party
            </button>
          ) : null}
        </div>
      ) : null}

      {characters.length ? (
        <div className="saved-list">
          <h3>Your characters</h3>
          {characters.map((c) => (
            <button type="button" key={c.id} className="saved-item" onClick={() => onOpen(c.id)}>
              <Avatar src={c.picture} name={c.name} size={36} />
              <span className="saved-text">
                <span className="saved-name">{c.name}</span>
                {c.summary ? <span className="saved-sub">{c.summary}</span> : null}
              </span>
              <Icon name="chevron" size={18} />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
