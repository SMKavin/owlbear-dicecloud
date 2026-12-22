import { useEffect, useMemo, useState } from "react";
import OBR from "@owlbear-rodeo/sdk";
import type { CharacterStore } from "../../sheet/store";
import type { DCProp } from "../../dicecloud/types";
import { propTitle } from "../../dicecloud/normalize";
import { activeCopies, groupEffects } from "../../dicecloud/effects";
import { appliedByAction, canOfferEnd, effectBlockedBecause } from "../../engine/effects";
import { characterUrl } from "../../dicecloud/api";
import { passiveScore } from "../../sheet/model";
import { deathSaves, setDeathSaves } from "../../sheet/rollJobs";
import { signed } from "../../engine/format";
import type { Advantage, Visibility } from "../../engine/rollCard";
import { abilityScores } from "../../engine/attacks";
import { type Adjusted, type Situation, acWith, cannot, combineAdvantage, d20Mods, damageTaken, speedWith, waysToMove } from "../../engine/situation";
import { heldBy, sameEffect } from "../../rules";
import { DAMAGE_TYPES } from "../../rules/build";
import { acParts, defensesOf } from "../../sheet/numbers";
import { readInstance } from "../../dm/instances";
import { inOwlbear } from "../../obr/env";
import { readLink, TokenVitals } from "../../obr/ids";
import { initiativeTotal } from "../../obr/makeRoll";
import { linkTokens, linkedTokens } from "../../obr/tokens";
import { tellBackground } from "../../obr/frames";
import { type ClickKeys, useApp, useStore } from "../context";
import { useSituation } from "../hooks";
import { getSceneSnapshot } from "../sceneStore";
import { useAfterRoll } from "../effects/AfterRoll";
import { Dialog, DockedCard, IconButton, Pips, Spinner } from "../components";
import { TurnBanner } from "../TurnOrder";
import { ArtDialog, CharacterPicture, useArt } from "../CharacterArt";
import { type SheetRef, openBigSheet } from "../panels";
import { AdjustedStat, OnCharacterChips, OnCharacterContext } from "../OnCharacter";
import { Icon } from "../Icon";
import { Markdown } from "../Markdown";
import { RollCardView } from "../RollCardView";
import { MainTab } from "./MainTab";
import { ActionsTab } from "./ActionsTab";
import { SpellsTab } from "./SpellsTab";
import { GearTab } from "./GearTab";
import { FeaturesTab, NotesTab } from "./FeaturesTab";
import { LogTab, gmApplyHandler } from "./LogTab";
import { classSummary } from "./ImportView";

type Tab = "main" | "actions" | "spells" | "gear" | "features" | "notes" | "log";

const VIS_NEXT: Record<Visibility, Visibility> = { public: "gm", gm: "blind", blind: "self", self: "public" };
const VIS_LABEL: Record<Visibility, string> = {
  public: "Rolls are shown to everyone",
  gm: "Rolls are shown to you and the GM",
  blind: "Secret checks: the GM rolls checks and saves, you don't see the result (other rolls go to the GM)",
  self: "Rolls are private",
};
const VIS_ICON: Record<Visibility, string> = { public: "public", gm: "gm", blind: "eye-off", self: "private" };

const advantageOf = (n: number): Advantage => (n > 0 ? 1 : n < 0 ? -1 : 0);
const WAY = { fly: "fly", swim: "swim", climb: "climb", burrow: "dig" } as const;

/** Passive Perception with what's on the character: advantage is 5 more, disadvantage 5 less. */
function passiveWith(s: Situation, own: number): Adjusted {
  const mods = d20Mods(s, { kind: "check", ability: "wisdom", skill: "perception" });
  const adv = combineAdvantage(0, mods);
  const because = [...(adv ? [`${(adv > 0 ? mods.gives : mods.takes).join(", ")}: ${adv > 0 ? "advantage +5" : "disadvantage −5"}`] : []), ...mods.bonus.map((b) => `${b.name} ${signed(b.value)}`)];
  return { value: own + adv * 5 + mods.bonus.reduce((a, b) => a + b.value, 0), because };
}

export function SheetView({
  store,
  mode,
  of,
  tokenVitals,
  onSwitch,
  onSettings,
  onTurnOrder,
  onClose,
  ownerName,
  portrait,
  sharing,
}: {
  store: CharacterStore;
  mode: "popover" | "modal";
  /** Opened from a token, the turn order or the party list: whose it is, for the bigger sheet. */
  of?: SheetRef;
  tokenVitals?: TokenVitals;
  onSwitch?: () => void;
  onSettings?: () => void;
  /** Go to the turn order (the banner over the sheet during a fight). */
  onTurnOrder?: () => void;
  onClose?: () => void;
  /** Someone else's character: the picture their player chose. */
  portrait?: string;
  /** Whose character this is, when viewing someone else's. */
  ownerName?: string;
  /** GM view: getting a copy from the owner's browser when DiceCloud won't show it. */
  sharing?: { state: "asking" | "failed"; error?: string; retry: () => void };
}) {
  useStore(store);
  const app = useApp();
  const [tab, setTab] = useState<Tab>("main");
  const [hpOpen, setHpOpen] = useState(false);
  const [formulaOpen, setFormulaOpen] = useState(false);
  const [buff, setBuff] = useState<DCProp>();
  const [artOpen, setArtOpen] = useState(false);
  const [art] = useArt(store.editable ? store.id : undefined);
  const on = useSituation(store);
  const afterRoll = useAfterRoll(store, on);
  const sheet = store.sheet;
  const situation = useMemo(() => ({ ...on, scores: store.char ? abilityScores(store.char) : undefined }), [on, store.char]);
  const status = store.status;

  useEffect(() => {
    if (tab === "spells" && sheet && !sheet.hasSpells) setTab("main");
  }, [tab, sheet]);

  const tabs = useMemo(() => {
    const list: { id: Tab; label: string }[] = [
      { id: "main", label: "Main" },
      { id: "actions", label: "Actions" },
    ];
    if (sheet?.hasSpells) list.push({ id: "spells", label: "Spells" });
    list.push({ id: "gear", label: "Gear" }, { id: "features", label: "Features" }, { id: "notes", label: "Notes" });
    // In the extension's panel the log has its own page; the bigger sheet keeps it here
    if (mode === "modal") list.push({ id: "log", label: "Log" });
    return list;
  }, [sheet?.hasSpells, mode]);

  useEffect(() => {
    if (tab === "log" && mode !== "modal") setTab("main");
  }, [tab, mode]);

  if (!sheet) {
    return (
      <div className="center-box">
        {sharing?.state === "asking" ? (
          <>
            <Spinner />
            <p className="muted">
              DiceCloud doesn't show this character to your account. Getting it from {ownerName || "the player"}'s browser…
            </p>
          </>
        ) : sharing?.state === "failed" ? (
          <>
            <p className="error-text">{status.error}</p>
            <p className="error-text">
              Couldn't get it from {ownerName || "the player"}'s browser either: {sharing.error}
            </p>
            <p className="muted small">
              To see it straight from DiceCloud, they can share the character with your DiceCloud account (or make it
              viewable by link), and you can sign in under Settings → DiceCloud account.
            </p>
            <button type="button" onClick={sharing.retry}>
              Try again
            </button>
          </>
        ) : status.error ? (
          <>
            <p className="error-text">{status.error}</p>
            <div className="row gap">
              <button type="button" onClick={() => void store.refresh()}>
                Try again
              </button>
              {onSwitch ? (
                <button type="button" onClick={onSwitch}>
                  Other characters
                </button>
              ) : null}
            </div>
          </>
        ) : (
          <>
            <Spinner />
            <p className="muted">Loading character from DiceCloud…</p>
          </>
        )}
      </div>
    );
  }

  const hp = sheet.hp;
  const temp = sheet.tempHp;
  const viewer = !store.editable;
  // With what's on the character: Aid's 5 more, half of it while exhausted
  const points = store.hitPoints();
  const hpValue = viewer && tokenVitals?.hp !== undefined ? tokenVitals.hp : points?.value;
  const hpMax = viewer && tokenVitals?.maxHp !== undefined ? tokenVitals.maxHp : points?.max;
  const hpChanged = !!points && points.max !== points.ownMax;
  const tempValue = viewer && tokenVitals?.tempHp !== undefined ? tokenVitals.tempHp : temp ? Number(temp.value) || 0 : 0;
  const hpPct = hpMax ? Math.max(0, Math.min(100, ((hpValue ?? 0) / hpMax) * 100)) : 0;
  const perception = sheet.skills.find((s) => s.variableName === "perception");
  const dying = !!hp && (hpValue ?? 1) <= 0;

  const roll = app.roll;

  async function doInitiative(e: ClickKeys) {
    const card = await roll(store, { kind: "initiative" }, e);
    const total = card && initiativeTotal({ kind: "initiative" }, card);
    // Say where the roll went, so it's clear how to get it into the turn order
    if (total === undefined || !inOwlbear) return;
    const isGM = app.player.role === "GM";
    try {
      const fight = getSceneSnapshot().fight;
      const tokens = (await linkedTokens(store.id)).filter((t) => isGM || readLink(t.metadata)?.ownerId === app.player.id);
      if (tokens.length) {
        app.showToast(fight ? `Initiative ${total} is in the turn order.` : `Initiative ${total}. It goes in the turn order when a fight starts here in the next half hour.`);
        return;
      }
      if (viewer) return;
      // Nothing linked yet: with your token selected, link it now
      const selection = (await OBR.player.getSelection()) ?? [];
      const [token] = selection.length === 1 ? await OBR.scene.items.getItems(selection) : [];
      if (token && !readLink(token.metadata) && !readInstance(token) && (token.layer === "CHARACTER" || token.layer === "MOUNT")) {
        await linkTokens([token.id], { characterId: store.id, name: sheet!.name, ownerId: app.player.id, ownerName: app.player.name });
        tellBackground({ type: "initiative", characterId: store.id, total });
        app.showToast(`Linked ${token.name ? `"${token.name}"` : "the selected token"} to ${sheet!.name} and gave it initiative ${total}.`);
        return;
      }
      app.showToast(
        `Initiative ${total}. To put it in the turn order, select your token and roll again, or right-click the token and choose "Link DiceCloud character".`,
      );
    } catch {
      /* no scene open */
    }
  }

  /** The healing on a card, taken by this character. */
  const healSelf = (amount: number) => {
    const barred = cannot(on.counted, "heal");
    if (barred.length) return app.showToast(`${sheet.name} can't regain hit points: ${barred.join(", ")}.`, "error");
    const before = store.hitPoints()?.value ?? 0;
    store.changeHealth(-amount);
    app.showToast(`${sheet.name} healed ${(store.hitPoints()?.value ?? before + amount) - before} HP`);
  };

  const saves = deathSaves(store);
  const doDeathSave = (e: ClickKeys) => void roll(store, { kind: "deathSave" }, e);

  const concentration = store.state.concentration;
  // Its effect is listed below, with what it does: no need to say it twice
  const listed = !!concentration && on.effects.some((e) => e.mine && e.concentration && sameEffect(heldBy(e.on.name), concentration.name));
  const concentrationCheck = store.state.concentrationChecks?.[0];
  const doConcentrationSave = (e: ClickKeys) => {
    if (concentration && concentrationCheck) void roll(store, { kind: "concentration", dc: concentrationCheck.dc, name: concentration.name }, e);
  };

  const initMods = d20Mods(on.counted, { kind: "check", ability: "dexterity", skill: "initiative" });
  const initAdv = sheet.initiative ? combineAdvantage(advantageOf(sheet.initiative.advantage), initMods) : 0;
  const ways = sheet.speed !== undefined ? waysToMove(on.counted, sheet.speed) : [];

  const liveIcon =
    status.pendingWrites > 0 ? (
      <Spinner />
    ) : (
      <Icon name={status.live === "live" ? "cloud" : "cloudOff"} size={16} />
    );
  const liveTitle =
    status.pendingWrites > 0
      ? "Saving to DiceCloud…"
      : status.live === "live"
        ? store.canWrite
          ? "Live: changes sync with DiceCloud both ways"
          : "Live: updates from DiceCloud appear automatically"
        : status.refreshError
          ? `Couldn't refresh: ${status.refreshError}`
          : `Loaded from DiceCloud ${status.lastFetched ? new Date(status.lastFetched).toLocaleTimeString() : ""}. Click to refresh.`;

  return (
    <OnCharacterContext.Provider value={situation}>
    <div className={`sheet sheet-${mode}`}>
      <header className="sheet-head">
        <CharacterPicture store={store} src={art.portrait?.url ?? portrait ?? sheet.picture} onEdit={store.editable ? () => setArtOpen(true) : undefined} />
        <button type="button" className="char-switch" onClick={onSwitch} disabled={!onSwitch} title={onSwitch ? "Switch character" : undefined}>
          <span className="char-text">
            <span className="char-name">{sheet.name}</span>
            <span className="char-sub">{classSummary(sheet) || "DiceCloud character"}</span>
          </span>
        </button>
        <div className="head-actions">
          <button
            type="button"
            className={`adv-toggle ${app.nextAdvantage === 1 ? "adv" : app.nextAdvantage === -1 ? "dis" : ""}`}
            title="Advantage for the next roll (or shift-click / ctrl-click a roll)"
            onClick={() => app.setNextAdvantage(app.nextAdvantage === 0 ? 1 : app.nextAdvantage === 1 ? -1 : 0)}
          >
            {app.nextAdvantage === 1 ? "ADV" : app.nextAdvantage === -1 ? "DIS" : "NRM"}
          </button>
          <IconButton icon={VIS_ICON[app.visibility]} label={VIS_LABEL[app.visibility]} onClick={() => app.setVisibility(VIS_NEXT[app.visibility])} active={app.visibility !== "public"} />
          <IconButton icon="d20" label="Roll a formula" onClick={() => setFormulaOpen(true)} />
          <button type="button" className={`icon-btn live-${status.live}`} title={liveTitle} onClick={() => void store.refresh()}>
            {liveIcon}
          </button>
          {mode === "popover" && inOwlbear ? (
            <IconButton
              icon="expand"
              label="Open a bigger sheet"
              onClick={() => void openBigSheet(of ?? { characterId: store.id })}
            />
          ) : null}
          {store.editable ? <IconButton icon="picture" label="Character art and token: place your token on the map" onClick={() => setArtOpen(true)} /> : null}
          {onSettings ? <IconButton icon="settings" label="Settings" onClick={onSettings} /> : null}
          {onClose ? <IconButton icon="close" label="Close" onClick={onClose} /> : null}
        </div>
      </header>

      {status.syncError ? (
        <div className="banner error">
          {status.syncError}
          <span className="banner-actions">
            {store.canWrite && store.unsavedChanges ? (
              <button type="button" className="link-btn" onClick={() => store.saveLocalChanges()}>
                Try again
              </button>
            ) : null}
            <button type="button" className="link-btn" onClick={() => store.clearLocalChanges()}>
              Use DiceCloud's values
            </button>
          </span>
        </div>
      ) : store.canWrite && store.unsavedChanges && !status.pendingWrites ? (
        <div className="banner">
          {store.unsavedChanges === 1 ? "1 change" : `${store.unsavedChanges} changes`} made in Owlbear{" "}
          {store.unsavedChanges === 1 ? "isn't" : "aren't"} in DiceCloud yet.
          <span className="banner-actions">
            <button type="button" className="link-btn" onClick={() => store.saveLocalChanges()}>
              Save to DiceCloud
            </button>
            <button type="button" className="link-btn" onClick={() => store.clearLocalChanges()}>
              Use DiceCloud's values
            </button>
          </span>
        </div>
      ) : null}
      {viewer ? (
        <div className="banner">
          {ownerName ? `${ownerName}'s character, read-only.` : "Read-only view."} Their HP, slots and uses show as their sheet has them.
          {status.sharedFrom ? (
            <> This copy came from {status.sharedFrom}'s browser, because DiceCloud doesn't show this character to your account.</>
          ) : null}
        </div>
      ) : null}
      {!viewer && concentration && concentrationCheck ? (
        <div className="banner warn">
          Took {concentrationCheck.damage} damage while concentrating on <b>{concentration.name}</b>: DC {concentrationCheck.dc} Constitution save.
          <span className="banner-actions">
            <button type="button" className="primary small" onClick={(e) => doConcentrationSave(e)}>
              Roll the save
            </button>
            <button type="button" className="link-btn" onClick={() => store.resolveConcentrationCheck(false)}>
              Lose concentration
            </button>
          </span>
        </div>
      ) : null}

      <div className="vitals">
        {hp ? (
          <button type="button" className={`hp-block ${dying ? "dying" : ""}`} onClick={() => !viewer && setHpOpen(true)} disabled={viewer} title={hpChanged ? `Change hit points. Maximum ${points!.max} now: ${points!.ownMax} on the sheet. ${points!.because.join(", ")}` : "Change hit points"}>
            <span className="hp-label">
              <Icon name="heart" size={14} /> HP
            </span>
            <span className="hp-numbers">
              <b>{hpValue}</b>
              <span className={hpChanged ? (points!.max > points!.ownMax ? "hp-max raised" : "hp-max lowered") : "muted"}>/{hpMax}</span>
              {tempValue ? <span className="temp-hp">+{tempValue}</span> : null}
            </span>
            <span className="hp-bar">
              <span style={{ width: `${hpPct}%` }} className={hpPct <= 25 ? "low" : hpPct <= 50 ? "mid" : ""} />
            </span>
          </button>
        ) : null}
        <div className="stat-grid">
          {sheet.ac !== undefined ? <AdjustedStat label="AC" base={sheet.ac} now={acWith(on.counted, sheet.ac, acParts(store.char, sheet))} /> : null}
          {sheet.initiative ? (
            <button type="button" className="stat clickable" onClick={(e) => void doInitiative(e)} title={`Roll initiative${initAdv > 0 ? " (with advantage)" : initAdv < 0 ? " (with disadvantage)" : ""}`}>
              <span className="stat-label">Init</span>
              <span className="stat-value">{signed(sheet.initiative.bonus)}</span>
            </button>
          ) : null}
          {sheet.speed !== undefined ? <AdjustedStat label="Speed" base={sheet.speed} now={speedWith(on.counted, sheet.speed)} also={ways.length ? { text: ways.map((w) => `${WAY[w.way]} ${w.feet}`).join(" "), title: ways.map((w) => `${w.title}: ${w.way} ${w.feet} feet`).join(". ") } : undefined} /> : null}
          {sheet.proficiencyBonus !== undefined ? (
            <div className="stat">
              <span className="stat-label">Prof</span>
              <span className="stat-value">{signed(sheet.proficiencyBonus)}</span>
            </div>
          ) : null}
          {perception ? (
            <AdjustedStat label="Passive" base={passiveScore(perception)} now={passiveWith(on.counted, passiveScore(perception))} />
          ) : null}
        </div>
      </div>

      {dying ? (
        <div className="death-saves">
          <span className="ds-group">
            <span className="muted small">Successes</span>
            <Pips value={saves.successes} total={saves.maxSuccesses} onChange={(v) => setDeathSaves(store, v, saves.failures)} disabled={viewer} label="Death save success" />
          </span>
          <span className="ds-group">
            <span className="muted small">Failures</span>
            <Pips value={saves.failures} total={saves.maxFailures} onChange={(v) => setDeathSaves(store, saves.successes, v)} disabled={viewer} label="Death save failure" />
          </span>
          {saves.successes >= saves.maxSuccesses ? (
            <span className="ds-status good">Stable</span>
          ) : saves.failures >= saves.maxFailures ? (
            <span className="ds-status bad">Dead</span>
          ) : viewer ? (
            <span className="ds-status">Dying</span>
          ) : (
            <button type="button" className="primary small" onClick={(e) => doDeathSave(e)}>
              Death save
            </button>
          )}
        </div>
      ) : null}

      {sheet.toggles.length || sheet.buffs.length || (concentration && !listed) ? (
        <div className="chips-row">
          {concentration && !listed ? (
            <button
              type="button"
              className="chip concentration"
              disabled={viewer}
              onClick={() => store.endConcentration()}
              title={viewer ? `Concentrating on ${concentration.name}` : `Concentrating on ${concentration.name}. Click to end it.`}
            >
              <Icon name="focus" size={12} /> {concentration.name}
              {viewer ? null : <Icon name="close" size={12} />}
            </button>
          ) : null}
          {sheet.toggles.map((t) => {
            const on = t.enabled ? true : t.disabled ? false : !!t.condition?.value;
            const flippable = !!t.enabled || !!t.disabled;
            return (
              <button
                type="button"
                key={t._id}
                className={`chip toggle ${on ? "on" : ""}`}
                disabled={!store.canWrite || !flippable}
                title={store.canWrite ? (flippable ? `Turn ${on ? "off" : "on"}` : "Set by a calculation in DiceCloud") : "Log in to DiceCloud (settings) to switch this from Owlbear"}
                onClick={() => store.flipToggle(t)}
              >
                {propTitle(t)}
              </button>
            );
          })}
          {/* One chip per effect, even if it was added more than once */}
          {groupEffects(sheet.buffs).map((group) => (
            <button
              type="button"
              key={group[0]._id}
              className={`chip buff ${group.length > 1 ? "repeated" : ""}`}
              onClick={() => setBuff(group[0])}
              title={group.length > 1 ? `Added ${group.length} times. Show details` : "Show details"}
            >
              {propTitle(group[0])}
              {group.length > 1 ? ` ×${group.length}` : ""}
            </button>
          ))}
        </div>
      ) : null}

      <OnCharacterChips store={store} on={on} />
      <TurnBanner onOpen={onTurnOrder} characterId={store.id} onRoll={sheet.initiative ? (e) => void doInitiative(e) : undefined} />

      <nav className="tabs" role="tablist">
        {tabs.map((t) => (
          <button type="button" role="tab" key={t.id} aria-selected={tab === t.id} className={tab === t.id ? "selected" : ""} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </nav>

      <main className="tab-content">
        {tab === "main" ? <MainTab store={store} /> : null}
        {tab === "actions" ? <ActionsTab store={store} /> : null}
        {tab === "spells" ? <SpellsTab store={store} /> : null}
        {tab === "gear" ? <GearTab store={store} /> : null}
        {tab === "features" ? <FeaturesTab store={store} /> : null}
        {tab === "notes" ? <NotesTab store={store} /> : null}
        {tab === "log" ? (
          <LogTab
            store={viewer ? undefined : store}
            character={viewer ? undefined : { id: store.id, name: sheet.name, color: sheet.color }}
            onHealSelf={
              viewer
                ? undefined
                : healSelf
            }
          />
        ) : null}
        <p className="footer-link">
          <a href={characterUrl(store.id, app.settings.dicecloudUrl)} target="_blank" rel="noopener noreferrer">
            Open in DiceCloud
          </a>
        </p>
      </main>

      {app.lastCard && tab !== "log" ? (
        <DockedCard>
          <RollCardView
            card={app.lastCard}
            compact
            onClose={app.dismissCard}
            onApply={gmApplyHandler(app)}
            onHealSelf={
              !viewer && app.lastCard.character.id === store.id && app.lastCard.player.id === app.player.id
                ? healSelf
                : undefined
            }
          />
          {afterRoll.extras}
        </DockedCard>
      ) : null}
      {app.rolling ? (
        <div className="rolling-indicator">
          <Spinner /> Rolling…
        </div>
      ) : null}

      {afterRoll.dialog}
      {hpOpen && hp ? <HpDialog store={store} on={on.counted} onClose={() => setHpOpen(false)} /> : null}
      {formulaOpen ? (
        <FormulaDialog
          onClose={() => setFormulaOpen(false)}
          onRoll={async (formula, e) => {
            setFormulaOpen(false);
            await roll(store, { kind: "formula", formula }, e);
          }}
        />
      ) : null}
      {buff ? <EffectDialog store={store} buff={buff} onClose={() => setBuff(undefined)} /> : null}
      {artOpen ? <ArtDialog store={store} onClose={() => setArtOpen(false)} /> : null}
    </div>
    </OnCharacterContext.Provider>
  );
}

/** An effect's description, with ways to end it or drop extra copies. */
function EffectDialog({ store, buff, onClose }: { store: CharacterStore; buff: DCProp; onClose: () => void }) {
  const char = store.char!;
  const copies = activeCopies(char, buff);
  // Effects inside features (not applied by an action) have no copies on the character
  const removable = copies.length ? copies : [buff];
  const count = removable.length;
  const stuck = effectBlockedBecause(char, store.view, buff);
  // An effect an action applied can always be ended (the action brings it
  // back); others follow the library's choice to hide removing them
  const endable = store.canWrite && (appliedByAction(char, store.view, buff) || canOfferEnd(buff, count, stuck));
  const end = (which: DCProp[]) => {
    store.endEffect(which);
    onClose();
  };
  return (
    <Dialog
      title={propTitle(buff)}
      onClose={onClose}
      actions={
        endable ? (
          <>
            {count > 1 && !stuck ? (
              <button type="button" className="ghost" onClick={() => end(removable.slice(1))}>
                Remove extra copies
              </button>
            ) : null}
            <button type="button" className="danger" onClick={() => end(removable)}>
              End this effect
            </button>
          </>
        ) : undefined
      }
    >
      {count > 1 ? <p className="blocked-reason">This effect was added {count} times, so it counts {count} times.</p> : null}
      {stuck ? <p className="blocked-reason">{stuck}. Nothing in it can be used right now.</p> : null}
      <Markdown text={buff.description?.value || buff.description?.text || "No description."} />
      {!store.canWrite ? <p className="hint">Effects are removed in DiceCloud, or here once you log in to DiceCloud in the settings.</p> : null}
    </Dialog>
  );
}

function HpDialog({ store, on, onClose }: { store: CharacterStore; on: Situation; onClose: () => void }) {
  const [amount, setAmount] = useState("");
  const [type, setType] = useState("");
  const [magical, setMagical] = useState(false);
  const sheet = store.sheet!;
  const points = store.hitPoints();
  const n = Math.floor(Number(amount));
  const valid = amount.trim() !== "" && Number.isFinite(n) && n >= 0;
  const own = defensesOf(store.char);
  const taken = valid ? damageTaken(n, type || undefined, on, own, magical) : undefined;
  const physical = ["bludgeoning", "piercing", "slashing"].includes(type);
  // "from nonmagical attacks": only then does it matter
  const magicMatters = physical && damageTaken(10, type, on, own, false).amount !== damageTaken(10, type, on, own, true).amount;
  const barred = cannot(on, "heal");
  const act = (fn: () => void) => {
    if (!valid) return;
    fn();
    onClose();
  };
  const hurt = () => act(() => store.changeHealth(taken!.amount));
  return (
    <Dialog
      title="Hit points"
      onClose={onClose}
      actions={
        <>
          <button type="button" className="danger" disabled={!valid} onClick={hurt}>
            Damage{taken?.reason ? ` (${taken.amount})` : ""}
          </button>
          <button type="button" className="good" disabled={!valid || barred.length > 0} title={barred.length ? `Can't regain hit points: ${barred.join(", ")}` : undefined} onClick={() => act(() => store.changeHealth(-n))}>
            Heal
          </button>
        </>
      }
    >
      <p className="muted small">
        {sheet.hp && points ? `${propTitle(sheet.hp)}: ${points.value} / ${points.max}` : ""}
        {sheet.tempHp ? ` · ${propTitle(sheet.tempHp)}: ${sheet.tempHp.value}` : ""}
      </p>
      <div className="hp-amount">
        <input
          type="number"
          min={0}
          inputMode="numeric"
          placeholder="Amount"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") hurt();
          }}
          aria-label="Amount"
        />
        <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Kind of damage" title="Kind of damage: what the character resists is taken off">
          <option value="">any damage</option>
          {DAMAGE_TYPES.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
      </div>
      {magicMatters ? (
        <label className="check-row">
          <input type="checkbox" checked={magical} onChange={(e) => setMagical(e.target.checked)} /> From a magical attack
        </label>
      ) : null}
      {taken?.reason ? (
        <p className="small">
          {n} → <b>{taken.amount}</b> ({taken.because})
        </p>
      ) : null}
      {barred.length ? <p className="small warn-text">Can't regain hit points: {barred.join(", ")}.</p> : null}
      <div className="row gap wrap top-gap">
        {sheet.tempHp ? (
          <button type="button" disabled={!valid} onClick={() => act(() => store.setTempHitPoints(n))}>
            Set temp HP
          </button>
        ) : null}
        {sheet.hp ? (
          <button type="button" disabled={!valid} onClick={() => act(() => store.setVitals({ hp: n }, true))}>
            Set HP to this
          </button>
        ) : null}
      </div>
      <p className="hint">Damage uses up temporary hit points first, the same way DiceCloud does.</p>
    </Dialog>
  );
}

function FormulaDialog({ onClose, onRoll }: { onClose: () => void; onRoll: (formula: string, e: React.MouseEvent | React.KeyboardEvent) => void }) {
  const [formula, setFormula] = useState("");
  return (
    <Dialog
      title="Roll a formula"
      onClose={onClose}
      actions={
        <button type="button" className="primary" disabled={!formula.trim()} onClick={(e) => onRoll(formula.trim(), e)}>
          Roll
        </button>
      }
    >
      <input
        type="text"
        placeholder="e.g. 2d6 + 3, 1d20 + strength.modifier, 4d6kh3"
        value={formula}
        onChange={(e) => setFormula(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && formula.trim()) onRoll(formula.trim(), e);
        }}
        aria-label="Formula"
      />
      <p className="hint">Uses DiceCloud formulas, so your character's variables work (like dexterity.modifier or proficiencyBonus).</p>
    </Dialog>
  );
}
