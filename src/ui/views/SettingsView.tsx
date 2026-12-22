import { useEffect, useState } from "react";
import { DiceCloudError, login } from "../../dicecloud/api";
import { getLive } from "../../dicecloud/live";
import { deleteSnapshot, removeKey, writeJSON } from "../../storage";
import { inOwlbear, getPlayer } from "../../obr/env";
import { isDicePlusReady } from "../../obr/dicePlus";
import { getItems, getSelectedTokenIds, linkTokens } from "../../obr/tokens";
import { readLink } from "../../obr/ids";
import { useApp } from "../context";
import { Avatar, IconButton, Section, Spinner } from "../components";
import { Icon } from "../Icon";
import { useDmSettings } from "../dm/hooks";
import type { DmSettings } from "../../dm/tokens";

/** The GM's settings for the DM tools (kept in the GM's browser). */
function DmToolsSettings() {
  const [dm, saveDm] = useDmSettings();
  const set = (patch: Partial<DmSettings>) => saveDm({ ...dm, ...patch });
  const check = (key: "placeHidden" | "groupInitiative" | "concentrationMarkers" | "revealLocation" | "followTracker", label: string, hint?: string) => (
    <label className="setting-row">
      <input type="checkbox" checked={!!dm[key]} onChange={(e) => set({ [key]: e.target.checked })} />
      <span>
        {label}
        {hint ? <span className="hint block">{hint}</span> : null}
      </span>
    </label>
  );
  return (
    <Section title="DM tools">
      <label className="setting-row">
        <span>Monster HP and AC on the map</span>
        <select value={dm.mapStats} onChange={(e) => set({ mapStats: e.target.value as DmSettings["mapStats"] })} aria-label="Monster HP and AC on the map">
          <option value="auto">Stat Bubbles, or this extension without it</option>
          <option value="stat-bubbles">Stat Bubbles only</option>
          <option value="own">This extension's bars</option>
          <option value="off">Don't show them</option>
        </select>
      </label>
      <p className="hint">Monsters keep their HP and AC on their token in Stat Bubbles' format, hidden from players, so Stat Bubbles for D&D draws them when it's installed. This extension's bars are drawn on your screen only.</p>
      <label className="setting-row">
        <span>New monsters' HP</span>
        <select value={dm.hpMode} onChange={(e) => set({ hpMode: e.target.value as DmSettings["hpMode"] })} aria-label="New monsters' HP">
          <option value="average">Average (7 for 2d6)</option>
          <option value="roll">Rolled (2d6)</option>
        </select>
      </label>
      {check("placeHidden", "Put new monsters on the map hidden", "Only you see them until you reveal them.")}
      {check("groupInitiative", "Monsters of one kind share an initiative roll")}
      {check("followTracker", "Owlbear's “Add to Initiative” adds to this turn order too", "For the menu entry of Owlbear's own Initiative Tracker, if that extension is in the room. This turn order's own entry is “Add to turn order”.")}
      {check("concentrationMarkers", "Show Condition Markers' “Concentrating” marker on whoever concentrates", "Needs the Condition Markers extension.")}
      {check("revealLocation", "Revealing an encounter also shares its Map Location Key with players", "Players then see the key's player notes. Needs the Map Location Keys extension.")}
    </Section>
  );
}

export function SettingsView({ onBack, onImport, activeId }: { onBack: () => void; onImport: () => void; activeId?: string }) {
  const app = useApp();
  const { settings, setSettings, account, setAccount, characters, setCharacters } = app;
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  const [token, setToken] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [dicePlus, setDicePlus] = useState<boolean>();

  useEffect(() => {
    void isDicePlusReady().then(setDicePlus);
  }, []);

  async function doLogin() {
    setBusy(true);
    setError(undefined);
    try {
      const result = await login(user, password, settings.dicecloudUrl);
      setAccount({ userId: result.userId, token: result.token, tokenExpires: result.tokenExpires, username: user.trim() });
      setPassword("");
      app.showToast("Logged in to DiceCloud");
    } catch (err) {
      setError(err instanceof DiceCloudError ? err.message : (err as Error)?.message || String(err));
    } finally {
      setBusy(false);
    }
  }

  async function saveToken() {
    setBusy(true);
    setError(undefined);
    try {
      const live = getLive(settings.dicecloudUrl);
      const userId = await live.ensureLogin(token.trim());
      if (!userId) throw new Error("DiceCloud didn't accept that token");
      setAccount({ userId, token: token.trim() });
      setToken("");
      app.showToast("Logged in to DiceCloud");
    } catch (err) {
      setError(`That login token didn't work: ${(err as Error)?.message || err}`);
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    try {
      await getLive(settings.dicecloudUrl).logout();
    } catch {
      /* ignore */
    }
    setAccount(undefined);
  }

  async function linkSelected() {
    if (!activeId) return;
    const ids = await getSelectedTokenIds();
    if (!ids.length) {
      app.showToast("Select your character's token on the map first", "error");
      return;
    }
    const items = await getItems(ids);
    const character = items.filter((i) => i.layer === "CHARACTER" || i.layer === "MOUNT");
    if (!character.length) {
      app.showToast("Select a character token (not a prop or drawing)", "error");
      return;
    }
    const me = await getPlayer();
    const saved = characters.find((c) => c.id === activeId);
    try {
      await linkTokens(
        character.map((i) => i.id),
        { characterId: activeId, name: saved?.name ?? "Character", ownerId: me.id, ownerName: me.name },
      );
      const already = character.filter((i) => readLink(i.metadata));
      app.showToast(already.length ? "Token re-linked to this character" : `Linked ${character.length > 1 ? `${character.length} tokens` : "the token"} to ${saved?.name ?? "this character"}`);
    } catch {
      app.showToast("You don't have permission to change that token. Ask your GM to let players edit their tokens.", "error");
    }
  }

  function removeCharacter(id: string) {
    setCharacters(characters.filter((c) => c.id !== id));
    removeKey(`state.${id}`);
    void deleteSnapshot(id);
    if (activeId === id) writeJSON("active", undefined);
  }

  const toggle = (key: keyof typeof settings, label: string, hint?: string) => (
    <label className="setting-row">
      <input type="checkbox" checked={!!settings[key]} onChange={(e) => setSettings({ ...settings, [key]: e.target.checked })} />
      <span>
        {label}
        {hint ? <span className="hint block">{hint}</span> : null}
      </span>
    </label>
  );

  return (
    <div className="settings-view">
      <div className="import-head">
        <IconButton icon="back" label="Back" onClick={onBack} />
        <h1>Settings</h1>
        <span />
      </div>

      <Section title="DiceCloud account">
        {account ? (
          <div className="account-row">
            <span>
              <Icon name="cloud" size={16} /> Logged in{account.username ? ` as ${account.username}` : ""}
            </span>
            <button type="button" className="ghost small" onClick={() => void logout()}>
              <Icon name="logout" size={14} /> Log out
            </button>
          </div>
        ) : (
          <>
            <p className="hint">Log in to open private characters and to save HP, spell slots and resources back to DiceCloud.</p>
            <form
              className="login-form"
              onSubmit={(e) => {
                e.preventDefault();
                void doLogin();
              }}
            >
              <input type="text" autoComplete="username" placeholder="Username or email" value={user} onChange={(e) => setUser(e.target.value)} aria-label="DiceCloud username or email" />
              <input type="password" autoComplete="current-password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} aria-label="DiceCloud password" />
              <button type="submit" className="primary" disabled={busy || !user.trim() || !password}>
                {busy ? <Spinner /> : "Log in"}
              </button>
            </form>
            <button type="button" className="link-btn small" onClick={() => setShowToken(!showToken)}>
              Signed up with Google or Patreon?
            </button>
            {showToken ? (
              <div className="token-box">
                <p className="hint">
                  Open DiceCloud while logged in, press F12, go to Application → Local Storage → dicecloud.com and copy the value of <code>Meteor.loginToken</code>. Paste it here. It stays in this browser only.
                </p>
                <div className="row gap">
                  <input type="password" placeholder="Login token" value={token} onChange={(e) => setToken(e.target.value)} aria-label="DiceCloud login token" />
                  <button type="button" disabled={busy || !token.trim()} onClick={() => void saveToken()}>
                    Use
                  </button>
                </div>
              </div>
            ) : null}
          </>
        )}
        {error ? <p className="error-text">{error}</p> : null}
      </Section>

      <Section title="Rolling">
        <label className="setting-row">
          <span>Show my rolls to</span>
          <select value={settings.visibility} onChange={(e) => { const v = e.target.value as typeof settings.visibility; setSettings({ ...settings, visibility: v }); app.setVisibility(v); }}>
            <option value="public">Everyone</option>
            <option value="gm">The GM only</option>
            <option value="self">Only me</option>
          </select>
        </label>
        {toggle(
          "use3dDice",
          "Roll 3D dice with Dice+",
          dicePlus === undefined ? "Checking for Dice+…" : dicePlus ? "Dice+ is running in this room." : "Dice+ isn't running in this room, so rolls use the built-in roller.",
        )}
        {toggle(
          "fightEffects",
          "Count what's on my character in its rolls, AC, speed and hit points",
          "Bless adds its d4, Poisoned gives disadvantage, Haste adds 2 to AC. The sheet shows each one, and you can switch any of them off there.",
        )}
        {toggle(
          "placeEffects",
          "Put a spell's effect on somebody after casting it",
          "Rage or Shield goes on your character by itself, and Bless asks who it's on. Off: the card of the roll has a button for it.",
        )}
        {toggle("notifyRolls", "Show a notification for every roll at the table")}
      </Section>

      <Section title="Sync">
        {toggle("writeBack", "Save changes back to DiceCloud", account ? "HP, spell slots, resources, uses, items, rests and toggles go to your DiceCloud sheet." : "Needs a DiceCloud login. Without one, changes are tracked in Owlbear only.")}
        {toggle("syncBubbles", "Show HP and AC on the linked token", "Works with the Stat Bubbles for D&D extension. HP changes the GM makes there come back to your sheet.")}
        {toggle("syncInitiative", "Also send initiative rolls to Owlbear's Initiative Tracker extension")}
        {inOwlbear && activeId ? (
          <button type="button" className="top-gap" onClick={() => void linkSelected()}>
            <Icon name="link" size={16} /> Link the selected token to this character
          </button>
        ) : null}
        <p className="hint">You can also right-click a token and choose "Link DiceCloud character".</p>
      </Section>

      {app.player.role === "GM" ? <DmToolsSettings /> : null}

      <Section title="Characters" right={<button type="button" className="small" onClick={onImport}>Import</button>}>
        {characters.map((c) => (
          <div className="saved-item static" key={c.id}>
            <Avatar src={c.picture} name={c.name} size={32} />
            <span className="saved-text">
              <span className="saved-name">{c.name}</span>
              {c.summary ? <span className="saved-sub">{c.summary}</span> : null}
            </span>
            <IconButton icon="trash" label={`Remove ${c.name} from this browser`} onClick={() => removeCharacter(c.id)} />
          </div>
        ))}
        {!characters.length ? <p className="muted small">No characters yet.</p> : null}
        <p className="hint">Removing a character here only removes it from this browser. Your DiceCloud sheet isn't touched.</p>
      </Section>

      <Section title="Advanced">
        <label className="setting-row column">
          <span>DiceCloud address</span>
          <input
            type="url"
            value={settings.dicecloudUrl}
            onChange={(e) => setSettings({ ...settings, dicecloudUrl: e.target.value.trim() || "https://dicecloud.com" })}
            aria-label="DiceCloud address"
          />
          <span className="hint">Only change this if you use your own DiceCloud server.</span>
        </label>
      </Section>
    </div>
  );
}
