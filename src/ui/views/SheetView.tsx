import { useEffect, useMemo, useState } from "react";
import OBR from "@owlbear-rodeo/sdk";
import type { CharacterStore } from "../../sheet/store";
import type { DCProp } from "../../dicecloud/types";
import { propTitle } from "../../dicecloud/normalize";
import { activeCopies, groupEffects } from "../../dicecloud/effects";
import { appliedByAction, canOfferEnd, effectBlockedBecause } from "../../engine/effects";
import { characterUrl } from "../../dicecloud/api";
import { passiveScore } from "../../sheet/model";
import { rollAbilityCheck, rollDeathSave, rollFormula, rollInitiative, rollSkill } from "../../engine/checks";
import { signed } from "../../engine/format";
import type { Visibility } from "../../engine/rollCard";
import { inOwlbear } from "../../obr/env";
import { extensionPath, pluginId, readLink, TokenVitals } from "../../obr/ids";
import { linkTokens, linkedTokens } from "../../obr/tokens";
import { postFrameMessage } from "../../obr/frames";
import { useApp, useStore } from "../context";
import { Avatar, Dialog, DockedCard, IconButton, Pips, Spinner } from "../components";
import { TurnBanner } from "../TurnOrder";
import { ArtBanner, ArtDialog, useArt } from "../CharacterArt";
import { Icon } from "../Icon";
import { Markdown } from "../Markdown";
import { RollCardView } from "../RollCardView";
import { MainTab } from "./MainTab";
import { ActionsTab } from "./ActionsTab";
import { SpellsTab } from "./SpellsTab";
import { GearTab } from "./GearTab";
import { FeaturesTab, NotesTab } from "./FeaturesTab";
import { AddButton } from "../AddDialog";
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

export function SheetView({
  store,
  mode,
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
  const sheet = store.sheet;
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
  const hpValue = viewer && tokenVitals?.hp !== undefined ? tokenVitals.hp : hp ? Number(hp.value) || 0 : undefined;
  const hpMax = viewer && tokenVitals?.maxHp !== undefined ? tokenVitals.maxHp : hp ? Number(hp.total) || 0 : undefined;
  const tempValue = viewer && tokenVitals?.tempHp !== undefined ? tokenVitals.tempHp : temp ? Number(temp.value) || 0 : 0;
  const hpPct = hpMax ? Math.max(0, Math.min(100, ((hpValue ?? 0) / hpMax) * 100)) : 0;
  const perception = sheet.skills.find((s) => s.variableName === "perception");
  const dying = !!hp && (hpValue ?? 1) <= 0;

  const roll = app.roll;

  async function doInitiative(e: React.MouseEvent) {
    const init = sheet!.initiative;
    if (!init) return;
    const card = await roll(
      store,
      {
        title: "Initiative",
        advantage: undefined,
        run: async (exec) => {
          const adv = (e.shiftKey ? 1 : e.ctrlKey || e.metaKey || e.altKey ? -1 : app.nextAdvantage || init.advantage) as -1 | 0 | 1;
          await rollInitiative(exec, init.bonus, adv > 0 ? 1 : adv < 0 ? -1 : 0);
        },
      },
      e,
    );
    const total = card?.entries.find((x) => x.kind === "check")?.total;
    if (typeof total !== "number") return;
    postFrameMessage({ type: "initiative", characterId: store.id, total });
    // Say where the roll went, so it's clear how to get it into the tracker
    if (!inOwlbear || viewer) return;
    try {
      const mine = (await linkedTokens(store.id)).filter((t) => readLink(t.metadata)?.ownerId === app.player.id);
      if (mine.length) {
        app.showToast(`Initiative ${total} is in the turn order.`);
        return;
      }
      // Nothing linked yet: with your token selected, link it now
      const selection = (await OBR.player.getSelection()) ?? [];
      const [token] = selection.length === 1 ? await OBR.scene.items.getItems(selection) : [];
      if (token && !readLink(token.metadata) && (token.layer === "CHARACTER" || token.layer === "MOUNT")) {
        await linkTokens([token.id], { characterId: store.id, name: sheet!.name, ownerId: app.player.id, ownerName: app.player.name });
        postFrameMessage({ type: "initiative", characterId: store.id, total });
        app.showToast(`Linked ${token.name ? `"${token.name}"` : "the selected token"} to ${sheet!.name} and put initiative ${total} in the turn order.`);
        return;
      }
      app.showToast(
        `Initiative ${total}. To put it in the turn order, select your token and roll again, or right-click the token and choose "Link DiceCloud character".`,
      );
    } catch {
      /* no scene open */
    }
  }

  // Death saves: the character's own DiceCloud tracking if it has one, else tracked here
  const dcDeathSaves = sheet.deathSaves;
  const deathSaves = dcDeathSaves
    ? {
        successes: Number(dcDeathSaves.successes.value) || 0,
        failures: Number(dcDeathSaves.failures.value) || 0,
        maxSuccesses: Number(dcDeathSaves.successes.total) || 3,
        maxFailures: Number(dcDeathSaves.failures.total) || 3,
      }
    : { ...store.state.deathSaves, maxSuccesses: 3, maxFailures: 3 };
  const setDeathSaves = (successes: number, failures: number) => {
    if (!dcDeathSaves) return store.setDeathSaves(successes, failures);
    if (successes !== deathSaves.successes) store.setAttributeValue(dcDeathSaves.successes._id, successes);
    if (failures !== deathSaves.failures) store.setAttributeValue(dcDeathSaves.failures._id, failures);
  };

  async function doDeathSave(e: React.MouseEvent) {
    if (dcDeathSaves?.action) {
      // The character's own Death Save action keeps DiceCloud's count right
      const action = dcDeathSaves.action;
      await roll(store, { title: "Death saving throw", subtitle: propTitle(action), run: (exec) => exec.useAction(action) }, e);
      return;
    }
    let result: { natural: number; success: boolean } | undefined;
    await roll(
      store,
      {
        title: "Death saving throw",
        run: async (exec) => {
          result = await rollDeathSave(exec, 0, 0);
        },
      },
      e,
    );
    if (!result) return;
    const ds = deathSaves;
    if (result.natural === 20) {
      setDeathSaves(0, 0);
      store.changeHealth(-1);
    } else if (result.natural === 1) {
      setDeathSaves(ds.successes, Math.min(ds.maxFailures, ds.failures + 2));
    } else if (result.success) {
      setDeathSaves(Math.min(ds.maxSuccesses, ds.successes + 1), ds.failures);
    } else {
      setDeathSaves(ds.successes, Math.min(ds.maxFailures, ds.failures + 1));
    }
  }

  const concentration = store.state.concentration;
  const concentrationCheck = store.state.concentrationChecks?.[0];

  async function doConcentrationSave(e: React.MouseEvent) {
    if (!concentration || !concentrationCheck) return;
    const dc = concentrationCheck.dc;
    const conSave = sheet!.saves.find((p) => p.variableName === "constitutionSave" || p.ability === "constitution");
    const con = sheet!.abilities.find((p) => p.variableName === "constitution");
    let kept: boolean | undefined;
    await roll(
      store,
      {
        title: `Concentration (${concentration.name})`,
        subtitle: `DC ${dc} Constitution save`,
        run: async (exec) => {
          const adv = (e.shiftKey ? 1 : e.ctrlKey || e.metaKey || e.altKey ? -1 : app.nextAdvantage) as -1 | 0 | 1;
          if (conSave) await rollSkill(exec, conSave, adv);
          else if (con) await rollAbilityCheck(exec, con, adv);
          else await rollFormula(exec, "1d20", "Constitution save");
          const entry = exec.entries.find((x) => x.kind === "save" || x.kind === "check" || x.kind === "roll");
          if (entry && typeof entry.total === "number") {
            kept = entry.total >= dc;
            entry.dc = dc;
            entry.success = kept;
            exec.entries.push({ kind: kept ? "info" : "error", text: kept ? `Keeps concentrating on ${concentration.name}` : `Loses concentration on ${concentration.name}` });
          }
        },
      },
      e,
    );
    if (kept !== undefined) store.resolveConcentrationCheck(kept);
  }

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
    <div className={`sheet sheet-${mode}`}>
      <header className="sheet-head">
        <button type="button" className="char-switch" onClick={onSwitch} disabled={!onSwitch} title={onSwitch ? "Switch character" : undefined}>
          <Avatar src={art.portrait?.url ?? portrait ?? sheet.picture} name={sheet.name} color={sheet.color} size={38} />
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
              onClick={() =>
                void OBR.modal.open({
                  id: pluginId("sheet-modal"),
                  url: extensionPath(`index.html?view=sheet&char=${encodeURIComponent(store.id)}`),
                  width: 860,
                  height: 900,
                })
              }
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
            <button type="button" className="primary small" onClick={(e) => void doConcentrationSave(e)}>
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
          <button type="button" className={`hp-block ${dying ? "dying" : ""}`} onClick={() => !viewer && setHpOpen(true)} disabled={viewer} title="Change hit points">
            <span className="hp-label">
              <Icon name="heart" size={14} /> HP
            </span>
            <span className="hp-numbers">
              <b>{hpValue}</b>
              <span className="muted">/{hpMax}</span>
              {tempValue ? <span className="temp-hp">+{tempValue}</span> : null}
            </span>
            <span className="hp-bar">
              <span style={{ width: `${hpPct}%` }} className={hpPct <= 25 ? "low" : hpPct <= 50 ? "mid" : ""} />
            </span>
          </button>
        ) : null}
        <div className="stat-grid">
          {sheet.ac !== undefined ? (
            <div className="stat">
              <span className="stat-label">AC</span>
              <span className="stat-value">{sheet.ac}</span>
            </div>
          ) : null}
          {sheet.initiative ? (
            <button type="button" className="stat clickable" onClick={(e) => void doInitiative(e)} title="Roll initiative">
              <span className="stat-label">Init</span>
              <span className="stat-value">{signed(sheet.initiative.bonus)}</span>
            </button>
          ) : null}
          {sheet.speed !== undefined ? (
            <div className="stat">
              <span className="stat-label">Speed</span>
              <span className="stat-value">{sheet.speed}</span>
            </div>
          ) : null}
          {sheet.proficiencyBonus !== undefined ? (
            <div className="stat">
              <span className="stat-label">Prof</span>
              <span className="stat-value">{signed(sheet.proficiencyBonus)}</span>
            </div>
          ) : null}
          {perception ? (
            <div className="stat" title="Passive Perception">
              <span className="stat-label">Passive</span>
              <span className="stat-value">{passiveScore(perception)}</span>
            </div>
          ) : null}
        </div>
      </div>

      {dying ? (
        <div className="death-saves">
          <span className="ds-group">
            <span className="muted small">Successes</span>
            <Pips value={deathSaves.successes} total={deathSaves.maxSuccesses} onChange={(v) => setDeathSaves(v, deathSaves.failures)} disabled={viewer} label="Death save success" />
          </span>
          <span className="ds-group">
            <span className="muted small">Failures</span>
            <Pips value={deathSaves.failures} total={deathSaves.maxFailures} onChange={(v) => setDeathSaves(deathSaves.successes, v)} disabled={viewer} label="Death save failure" />
          </span>
          {deathSaves.successes >= deathSaves.maxSuccesses ? (
            <span className="ds-status good">Stable</span>
          ) : deathSaves.failures >= deathSaves.maxFailures ? (
            <span className="ds-status bad">Dead</span>
          ) : viewer ? (
            <span className="ds-status">Dying</span>
          ) : (
            <button type="button" className="primary small" onClick={(e) => void doDeathSave(e)}>
              Death save
            </button>
          )}
        </div>
      ) : null}

      {sheet.toggles.length || sheet.buffs.length || concentration || (store.editable && store.canWrite) ? (
        <div className="chips-row">
          {concentration ? (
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
          {/* Conditions come up often in play: Poisoned, Prone... */}
          {store.canWrite ? <AddButton store={store} kind="buff" label="Effect" className="chip add-chip" /> : null}
        </div>
      ) : null}

      <TurnBanner onOpen={onTurnOrder} />
      {tab === "main" ? <ArtBanner store={store} onEdit={store.editable ? () => setArtOpen(true) : undefined} /> : null}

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
            onFormula={() => setFormulaOpen(true)}
            character={viewer ? undefined : { id: store.id, name: sheet.name, color: sheet.color }}
            onHealSelf={
              viewer
                ? undefined
                : (amount) => {
                    store.changeHealth(-amount);
                    app.showToast(`${sheet.name} healed ${amount} HP`);
                  }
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
                ? (amount) => {
                    store.changeHealth(-amount);
                    app.showToast(`${sheet.name} healed ${amount} HP`);
                  }
                : undefined
            }
          />
        </DockedCard>
      ) : null}
      {app.rolling ? (
        <div className="rolling-indicator">
          <Spinner /> Rolling…
        </div>
      ) : null}

      {hpOpen && hp ? <HpDialog store={store} onClose={() => setHpOpen(false)} /> : null}
      {formulaOpen ? (
        <FormulaDialog
          onClose={() => setFormulaOpen(false)}
          onRoll={async (formula, e) => {
            setFormulaOpen(false);
            await roll(store, { title: formula, subtitle: "Custom roll", run: async (exec) => void (await rollFormula(exec, formula)) }, e);
          }}
        />
      ) : null}
      {buff ? <EffectDialog store={store} buff={buff} onClose={() => setBuff(undefined)} /> : null}
      {artOpen ? <ArtDialog store={store} onClose={() => setArtOpen(false)} /> : null}
    </div>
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

function HpDialog({ store, onClose }: { store: CharacterStore; onClose: () => void }) {
  const [amount, setAmount] = useState("");
  const sheet = store.sheet!;
  const n = Math.floor(Number(amount));
  const valid = amount.trim() !== "" && Number.isFinite(n) && n >= 0;
  const act = (fn: () => void) => {
    if (!valid) return;
    fn();
    onClose();
  };
  return (
    <Dialog
      title="Hit points"
      onClose={onClose}
      actions={
        <>
          <button type="button" className="danger" disabled={!valid} onClick={() => act(() => store.changeHealth(n))}>
            Damage
          </button>
          <button type="button" className="good" disabled={!valid} onClick={() => act(() => store.changeHealth(-n))}>
            Heal
          </button>
        </>
      }
    >
      <p className="muted small">
        {sheet.hp ? `${propTitle(sheet.hp)}: ${sheet.hp.value} / ${sheet.hp.total}` : ""}
        {sheet.tempHp ? ` · ${propTitle(sheet.tempHp)}: ${sheet.tempHp.value}` : ""}
      </p>
      <input
        type="number"
        min={0}
        inputMode="numeric"
        placeholder="Amount"
        value={amount}
        onChange={(e) => setAmount(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") act(() => store.changeHealth(n));
        }}
        aria-label="Amount"
      />
      <div className="row gap wrap top-gap">
        {sheet.tempHp ? (
          <button type="button" disabled={!valid} onClick={() => act(() => store.setTempHitPoints(n))}>
            Set temp HP
          </button>
        ) : null}
        {sheet.hp ? (
          <button type="button" disabled={!valid} onClick={() => act(() => store.changeAttribute(sheet.hp!._id, "set", n, "Hit points"))}>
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
