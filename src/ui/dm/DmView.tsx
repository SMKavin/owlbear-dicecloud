/**
 * The DM's screen: the monsters on the map (each opens its combat sheet) and
 * the monster library. Only the GM gets it.
 */
import { useEffect, useRef, useState } from "react";
import { useApp } from "../context";
import { DockedCard, Empty, IconButton } from "../components";
import { RollCardView } from "../RollCardView";
import { LogTab, gmApplyHandler } from "../views/LogTab";
import { HEALTH_LABEL, healthTier } from "../../dm/instances";
import { ROLL_SHARE_LABEL, RollShare, cardSharing, readMonsterLink } from "../../dm/tokens";
import { formulaCard } from "../../dm/rolls";
import { publishCard } from "../../obr/rollLog";
import { InstanceSheet } from "./CombatSheet";
import { Tracker } from "./Tracker";
import { Rooms } from "./Rooms";
import { MonsterLibrary } from "./MonsterLibrary";
import { SceneMonster, useDmSettings, usePublicCombat, useSceneMonsters, useSelection } from "./hooks";
import { hpText } from "../../dm/hpBars";
import { inOwlbear } from "../../obr/env";
import OBR from "@owlbear-rodeo/sdk";

type Tab = "combat" | "map" | "rooms" | "monsters" | "log";

function cap(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function MonsterRow({ m, onOpen }: { m: SceneMonster; onOpen: () => void }) {
  const inst = m.instance;
  if (!inst) {
    return (
      <li className="dm-row missing">
        <span>{m.token.name || "Token"}</span>
        <span className="muted small">stat block is in another browser</span>
      </li>
    );
  }
  const tier = healthTier(inst);
  const pct = inst.maxHp ? Math.round((inst.hp / inst.maxHp) * 100) : 0;
  return (
    <li>
      <button type="button" className={`dm-row ${tier}`} onClick={onOpen}>
        <span className="dm-row-name">
          {inst.name}
          {!m.token.visible ? <span className="tag" title="Hidden from players">hidden</span> : null}
        </span>
        <span className="dm-row-stats">
          <span title="Armor Class">AC {inst.ac}</span>
          <span className={`dm-hp ${tier}`} title={HEALTH_LABEL[tier]}>
            {hpText(inst)}
          </span>
        </span>
        <span className="hp-bar">
          <span style={{ width: `${pct}%` }} />
        </span>
        {inst.conditions.length || inst.concentration ? (
          <span className="dm-row-conditions small">
            {inst.concentration ? <span className="chip concentration">◎ {inst.concentration}</span> : null}
            {inst.conditions.map((c) => (
              <span key={c} className="chip condition on">
                {cap(c)}
              </span>
            ))}
          </span>
        ) : null}
      </button>
    </li>
  );
}

export function DmView({ onBack }: { onBack: () => void }) {
  const app = useApp();
  const [tab, setTab] = useState<Tab>("combat");
  const [formula, setFormula] = useState("");
  const combat = usePublicCombat();
  const [open, setOpen] = useState<string>();
  const { monsters, ready } = useSceneMonsters();
  const selection = useSelection();
  const [settings, saveSettings] = useDmSettings();
  const lastSelection = useRef<string>("");

  // Selecting a monster token on the map opens its sheet here
  useEffect(() => {
    const key = selection.join(",");
    if (key === lastSelection.current) return;
    if (selection.length !== 1) {
      lastSelection.current = key;
      return;
    }
    const m = monsters.find((x) => x.token.id === selection[0]);
    // A token that was just added may not be listed yet: try again when it is
    if (!m) return;
    lastSelection.current = key;
    const link = readMonsterLink(m.token.metadata);
    // In the turn order, the DM picks from the list instead
    if (link && tab !== "combat") {
      setTab("map");
      setOpen(link.i);
    }
  }, [selection, monsters, tab]);

  const select = (tokenId: string) => {
    if (inOwlbear) void OBR.player.select([tokenId]).catch(() => undefined);
  };

  return (
    <div className="dm-view">
      <div className="import-head">
        <IconButton icon="back" label="Back to the sheets" onClick={onBack} />
        <h1>DM tools</h1>
        <form
          className="dm-roll"
          onSubmit={(e) => {
            e.preventDefault();
            const f = formula.trim();
            if (!f) return;
            const card = formulaCard({ inst: { id: "dm", name: "DM" }, player: app.player, ...cardSharing(settings.rollVisibility) }, f);
            if (!card) {
              app.showToast(`Couldn't roll “${f}”. Try something like 2d6 + 3 or 1d20.`, "error");
              return;
            }
            app.showCard(card);
            void publishCard(card, app.player);
            setFormula("");
          }}
        >
          <input value={formula} onChange={(e) => setFormula(e.target.value)} placeholder="Roll 1d20+5" aria-label="Roll dice" />
        </form>
        <label className="vis-select small" title="Who sees your rolls (monsters, initiative, custom rolls), and how much of them">
          Rolls:
          <select value={settings.rollVisibility} onChange={(e) => saveSettings({ ...settings, rollVisibility: e.target.value as RollShare })} aria-label="Who sees your rolls">
            {(Object.keys(ROLL_SHARE_LABEL) as RollShare[]).map((k) => (
              <option key={k} value={k}>
                {ROLL_SHARE_LABEL[k]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <nav className="tabs dm-tabs">
        <button type="button" className={tab === "combat" ? "selected" : ""} onClick={() => setTab("combat")}>
          Combat{combat?.started ? ` (round ${combat.round})` : ""}
        </button>
        <button type="button" className={tab === "map" ? "selected" : ""} onClick={() => setTab("map")}>
          On the map{monsters.length ? ` (${monsters.length})` : ""}
        </button>
        <button type="button" className={tab === "rooms" ? "selected" : ""} onClick={() => setTab("rooms")}>
          Rooms
        </button>
        <button type="button" className={tab === "monsters" ? "selected" : ""} onClick={() => setTab("monsters")}>
          Monsters
        </button>
        <button type="button" className={tab === "log" ? "selected" : ""} onClick={() => setTab("log")}>
          Log
        </button>
      </nav>
      <main className="dm-main">
        {tab === "combat" ? (
          <Tracker />
        ) : tab === "map" ? (
          open ? (
            <div className="dm-page">
              <div className="dm-page-head">
                <button type="button" className="link-btn" onClick={() => setOpen(undefined)}>
                  ← All monsters
                </button>
                {(() => {
                  const m = monsters.find((x) => readMonsterLink(x.token.metadata)?.i === open);
                  return m ? (
                    <button type="button" className="ghost small" onClick={() => select(m.token.id)} title="Select its token on the map">
                      Find on map
                    </button>
                  ) : null;
                })()}
              </div>
              <InstanceSheet id={open} />
            </div>
          ) : (
            <>
              {!inOwlbear ? <p className="hint">Open this in Owlbear Rodeo to put monsters on the map.</p> : null}
              {inOwlbear && !ready ? <p className="hint">Open a scene to see its monsters.</p> : null}
              {ready && !monsters.length ? (
                <Empty>
                  No monsters on this map yet. Add some from <button type="button" className="link-btn" onClick={() => setTab("monsters")}>Monsters</button>, or
                  right-click a token and choose <b>Make a monster</b>.
                </Empty>
              ) : null}
              <ul className="dm-list">
                {monsters.map((m) => (
                  <MonsterRow key={m.token.id} m={m} onOpen={() => m.instance && setOpen(m.instance.id)} />
                ))}
              </ul>
              <details className="dm-settings small">
                <summary>Monster settings</summary>
                <label className="check-row">
                  <input type="checkbox" checked={settings.hpBars} onChange={(e) => saveSettings({ ...settings, hpBars: e.target.checked })} /> Show monster HP under their tokens (only you see it)
                </label>
                <label className="check-row">
                  New monsters get
                  <select value={settings.hpMode} onChange={(e) => saveSettings({ ...settings, hpMode: e.target.value as "average" | "roll" })}>
                    <option value="average">average HP</option>
                    <option value="roll">rolled HP</option>
                  </select>
                </label>
              </details>
            </>
          )
        ) : tab === "rooms" ? (
          <Rooms />
        ) : tab === "log" ? (
          <LogTab />
        ) : (
          <MonsterLibrary />
        )}
      </main>
      {app.lastCard ? (
        <DockedCard>
          <RollCardView card={app.lastCard} compact onClose={app.dismissCard} onApply={gmApplyHandler(app)} />
        </DockedCard>
      ) : null}
    </div>
  );
}
