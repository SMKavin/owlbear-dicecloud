/**
 * Encounters: the DM puts monsters on the map ahead of time, hidden, and
 * groups them ("the goblins in the guard room"). When the party meets
 * them: "Add to fight" (their initiative is rolled), then "Reveal".
 * An encounter can point at a Map Location Key, whose notes show here.
 */
import { useEffect, useMemo, useState } from "react";
import OBR, { Item } from "@owlbear-rodeo/sdk";
import { useApp } from "../context";
import { Dialog, Empty, Menu } from "../components";
import { Icon } from "../Icon";
import { Markdown } from "../Markdown";
import { inOwlbear } from "../../obr/env";
import { type PartyMember, getPartyMembers, onPartyChange } from "../../obr/party";
import { plural } from "../../engine/format";
import { HEALTH_LABEL, MonsterInstance, healthTier, readInstance } from "../../dm/instances";
import { getMonster } from "../../dm/library";
import { Monster, monsterXp } from "../../dm/monster";
import { encounterDifficulty, levelFromSummary } from "../../dm/difficulty";
import {
  EncounterSummary,
  STATUS_LABEL,
  createEncounter,
  deleteEncounter,
  encounterOf,
  encounterToFight,
  revealEncounter,
  setMembership,
  showEncounter,
  showItem,
  updateEncounter,
} from "../../dm/encounters";
import { useDmSettings, useEncounters, useScene, useSceneMonsters, useSelection } from "./hooks";
import { TokenPicture } from "../TurnOrder";
import { conditionLabel } from "../../dm/conditionNames";
import { conditionsByToken } from "../../dm/conditions";
import { openPanel } from "../panels";
import type { LocationKey } from "../../obr/locationKeys";
import { extensionPath, pluginId } from "../../obr/ids";

const isImage = (i: Item): i is Item & { image: { url: string } } => i.type === "IMAGE";

/** The party's levels, from the players' characters (or as the DM sets them). */
function usePartyLevels(): [number[], (levels: number[] | undefined) => void, boolean] {
  const [fromParty, setFromParty] = useState<number[]>([]);
  const [manual, setManual] = useState<number[] | undefined>(() => {
    try {
      const v = JSON.parse(localStorage.getItem("dcs.dm.partyLevels") || "null");
      return Array.isArray(v) && v.every((n) => typeof n === "number") ? v : undefined;
    } catch {
      return undefined;
    }
  });
  useEffect(() => {
    if (!inOwlbear) return;
    let alive = true;
    const read = (members: PartyMember[]) => {
      if (!alive) return;
      setFromParty(members.filter((m) => m.role !== "GM").flatMap((m) => (m.info?.characters ?? []).map((c) => levelFromSummary(c.summary)).filter((n): n is number => !!n)));
    };
    void getPartyMembers().then(read);
    const stop = onPartyChange(read);
    return () => {
      alive = false;
      stop();
    };
  }, []);
  const set = (levels: number[] | undefined) => {
    setManual(levels);
    try {
      if (levels) localStorage.setItem("dcs.dm.partyLevels", JSON.stringify(levels));
      else localStorage.removeItem("dcs.dm.partyLevels");
    } catch {
      /* private mode */
    }
  };
  return [manual ?? fromParty, set, !manual];
}

/** Stat blocks for a set of monster ids. */
function useMonsters(ids: string[]): Map<string, Monster> {
  const key = [...new Set(ids)].sort().join(",");
  const [map, setMap] = useState<Map<string, Monster>>(new Map());
  useEffect(() => {
    let alive = true;
    const list = key ? key.split(",") : [];
    void Promise.all(list.map((id) => getMonster(id).catch(() => undefined))).then((ms) => {
      if (!alive) return;
      const m = new Map<string, Monster>();
      ms.forEach((x, i) => x && m.set(list[i], x));
      setMap(m);
    });
    return () => {
      alive = false;
    };
  }, [key]);
  return map;
}

function Difficulty({ monsters, levels }: { monsters: Monster[]; levels: number[] }) {
  if (!monsters.length) return null;
  const d = encounterDifficulty(monsters, levels);
  const xp = monsters.reduce((s, m) => s + monsterXp(m), 0);
  return (
    <span
      className={`difficulty ${d?.rating ?? ""}`}
      title={d ? `${d.xp} XP × ${d.multiplier} = ${d.adjusted}. Party thresholds: easy ${d.thresholds[0]}, medium ${d.thresholds[1]}, hard ${d.thresholds[2]}, deadly ${d.thresholds[3]} (2014 rules)` : "Set the party's levels to rate it"}
    >
      {xp.toLocaleString()} XP{d ? ` · ${d.rating}` : ""}
    </span>
  );
}

/** "3 Goblins, Bugbear" */
function crowd(members: Item[], instances: Map<string, MonsterInstance>): string {
  const counts = new Map<string, number>();
  for (const m of members) {
    const inst = instances.get(m.id);
    const name = inst ? inst.monsterName || inst.name.replace(/\s+\d+$/, "") : m.name || "Token";
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts].map(([n, k]) => (k > 1 ? `${k} ${plural(n)}` : n)).join(", ");
}

function MemberRow({ item, inst, conditions, onRemove }: { item: Item; inst?: MonsterInstance; conditions: string[]; onRemove: () => void }) {
  const tier = inst ? healthTier(inst) : undefined;
  return (
    <li className={`enc-member ${item.visible ? "" : "hidden"}`}>
      <button type="button" className="fr-pic-btn" onClick={() => void OBR.player.select([item.id])} title="Select on the map">
        <TokenPicture src={isImage(item) ? item.image.url : undefined} name={inst?.name ?? item.name} size={26} />
      </button>
      <span className="enc-member-name">
        {inst?.name ?? item.name}
        {!item.visible ? <Icon name="eye-off" size={12} title="Hidden from players" /> : null}
      </span>
      {inst ? (
        <span className={`fr-hp ${tier}`} title={tier ? HEALTH_LABEL[tier] : undefined}>
          ♥ {inst.hp}
          <span className="muted">/{inst.maxHp}</span>
        </span>
      ) : null}
      {inst ? <span className="fr-ac">🛡 {inst.ac}</span> : null}
      {conditions.length ? <span className="small muted">{conditions.map(conditionLabel).join(", ")}</span> : null}
      <span className="grow" />
      {inst ? (
        <button type="button" className="icon-btn" title="Its sheet, popped out" aria-label="Open its sheet" onClick={() => void openPanel(`monster:${item.id}`)}>
          <Icon name="sheet" size={14} />
        </button>
      ) : null}
      <button type="button" className="icon-btn" title="Take it out of this encounter (it stays on the map)" aria-label="Remove from the encounter" onClick={onRemove}>
        <Icon name="close" size={14} />
      </button>
    </li>
  );
}

function EncounterCard({
  s,
  locations,
  selection,
  levels,
  instances,
  monsters,
  conditions,
}: {
  s: EncounterSummary;
  locations: LocationKey[];
  selection: string[];
  levels: number[];
  instances: Map<string, MonsterInstance>;
  monsters: Map<string, Monster>;
  conditions: Map<string, string[]>;
}) {
  const app = useApp();
  const [settings] = useDmSettings();
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(s.enc.name);
  const [editingNotes, setEditingNotes] = useState(false);
  const [notes, setNotes] = useState(s.enc.notes ?? "");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const id = s.enc.id;
  const statBlocks = s.monsters.map((m) => monsters.get(m.monsterId)).filter((m): m is Monster => !!m);
  const run = (fn: () => Promise<unknown>, ok?: string) =>
    void fn()
      .then(() => ok && app.showToast(ok))
      .catch((err) => app.showToast((err as Error)?.message || String(err), "error"));
  const selectedHere = selection.filter((sid) => s.members.some((m) => m.id === sid));
  const selectedElsewhere = selection.filter((sid) => !s.members.some((m) => m.id === sid));
  const revealed = s.hidden === 0 && s.members.length > 0;

  return (
    <li className={`enc-card status-${s.status}`}>
      <div className="enc-head">
        {renaming ? (
          <input
            className="enc-rename"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => setRenaming(false)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setRenaming(false);
              if (e.key === "Enter") {
                if (name.trim()) run(() => updateEncounter(id, { name }));
                setRenaming(false);
              }
            }}
            aria-label="Encounter name"
          />
        ) : (
          <button type="button" className="enc-name" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
            <Icon name="chevron" size={14} />
            {s.enc.name}
          </button>
        )}
        <span className={`enc-status ${s.status}`}>{STATUS_LABEL[s.status]}</span>
        <Menu label={<Icon name="more" size={16} />} align="right">
          <button type="button" onClick={() => run(() => showEncounter(id))}>
            Select and show on the map
          </button>
          <button
            type="button"
            onClick={() => {
              setName(s.enc.name);
              setRenaming(true);
            }}
          >
            Rename
          </button>
          <button
            type="button"
            onClick={() => {
              setNotes(s.enc.notes ?? "");
              setEditingNotes(true);
              setOpen(true);
            }}
          >
            {s.enc.notes ? "Edit notes" : "Add notes"}
          </button>
          {selectedElsewhere.length ? (
            <button type="button" onClick={() => run(() => setMembership(selectedElsewhere, id), `Added ${selectedElsewhere.length} to ${s.enc.name}.`)}>
              Add the selected tokens ({selectedElsewhere.length})
            </button>
          ) : null}
          {selectedHere.length ? (
            <button type="button" onClick={() => run(() => setMembership(selectedHere, undefined))}>
              Take the selected out ({selectedHere.length})
            </button>
          ) : null}
          {s.hidden < s.members.length ? (
            <button type="button" onClick={() => run(() => revealEncounter(id, false, { location: settings.revealLocation }), `${s.enc.name} is hidden again.`)}>
              Hide it again
            </button>
          ) : null}
          <div className="menu-sep" />
          <button type="button" className="danger-text" onClick={() => run(() => deleteEncounter(id), "Encounter deleted. Its tokens are still on the map.")}>
            Delete the encounter (keep its tokens)
          </button>
          {s.members.length ? (
            <button type="button" className="danger-text" onClick={() => setConfirmDelete(true)}>
              Delete it and its tokens…
            </button>
          ) : null}
        </Menu>
      </div>

      <button type="button" className="enc-summary" onClick={() => setOpen((v) => !v)}>
        <span className="enc-pics">
          {s.members.slice(0, 6).map((m) => (
            <TokenPicture key={m.id} src={isImage(m) ? m.image.url : undefined} name={m.name} size={26} />
          ))}
          {s.members.length > 6 ? <span className="muted small">+{s.members.length - 6}</span> : null}
        </span>
        <span className="enc-crowd small">{s.members.length ? crowd(s.members, instances) : "No tokens yet: select some and choose “Add the selected tokens”."}</span>
        <Difficulty monsters={statBlocks} levels={levels} />
      </button>

      {s.location ? (
        <div className="enc-loc small">
          <Icon name="place" size={14} />
          <button type="button" className="link-btn" onClick={() => run(() => showItem(s.location!.id))} title="Show this location on the map">
            {s.location.name}
          </button>
          {s.location.playerVisible ? <span className="tag">players see its notes</span> : null}
        </div>
      ) : null}

      {open ? (
        <div className="enc-body">
          {s.location?.description ? (
            <details className="enc-loc-notes" open>
              <summary className="small muted">Location notes (Map Location Keys)</summary>
              <Markdown text={s.location.description} className="small" />
            </details>
          ) : null}
          {editingNotes ? (
            <div className="enc-notes-edit">
              <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4} placeholder="Tactics, treasure, what sets them off…" aria-label="Notes" />
              <div className="row gap">
                <button
                  type="button"
                  className="primary small"
                  onClick={() => {
                    run(() => updateEncounter(id, { notes }));
                    setEditingNotes(false);
                  }}
                >
                  Save notes
                </button>
                <button type="button" className="small" onClick={() => setEditingNotes(false)}>
                  Cancel
                </button>
              </div>
            </div>
          ) : s.enc.notes ? (
            <Markdown text={s.enc.notes} className="enc-notes small" />
          ) : null}
          {s.members.length ? (
            <ul className="enc-members">
              {s.members.map((m) => (
                <MemberRow key={m.id} item={m} inst={instances.get(m.id)} conditions={conditions.get(m.id) ?? []} onRemove={() => run(() => setMembership([m.id], undefined))} />
              ))}
            </ul>
          ) : null}
          <label className="enc-link small">
            <Icon name="place" size={14} /> Location:
            <select value={s.enc.loc ?? ""} onChange={(e) => run(() => updateEncounter(id, { loc: e.target.value || undefined }))} aria-label="Map Location Key">
              <option value="">{locations.length ? "None" : "No Map Location Keys on this map"}</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      ) : null}

      <div className="enc-actions">
        {s.status === "fighting" ? (
          <span className="small muted enc-fighting">
            <Icon name="swords" size={14} /> {s.inFight === s.members.length ? "In the turn order" : `${s.inFight} of ${s.members.length} in the turn order`}
          </span>
        ) : null}
        {s.status === "fighting" && s.inFight === s.members.length ? null : (
          <button
            type="button"
            className="primary"
            disabled={!s.members.length}
            onClick={() => run(async () => {
              const n = await encounterToFight(id);
              if (!n) throw new Error("They're all in the turn order already.");
            }, `${s.enc.name} is in the turn order, initiative rolled.${s.hidden ? " Reveal it when the players see it." : ""}`)}
            title="Put them in the turn order and roll their initiative"
          >
            <Icon name="swords" size={14} /> {s.inFight ? "Add the rest" : "Add to fight"}
          </button>
        )}
        {!revealed && s.members.length ? (
          <button type="button" onClick={() => run(() => revealEncounter(id, true, { location: settings.revealLocation }), `${s.enc.name} revealed.`)} title="Show its tokens to the players">
            <Icon name="eye" size={14} /> Reveal
          </button>
        ) : null}
        <button type="button" className="ghost" onClick={() => run(() => showEncounter(id))} title="Select its tokens and show them on the map" disabled={!s.members.length}>
          <Icon name="focus" size={14} /> Show
        </button>
      </div>
      {confirmDelete ? (
        <Dialog
          title={`Delete ${s.enc.name}?`}
          onClose={() => setConfirmDelete(false)}
          actions={
            <>
              <button type="button" onClick={() => setConfirmDelete(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="danger"
                onClick={() => {
                  setConfirmDelete(false);
                  run(() => deleteEncounter(id, true), "Encounter and tokens deleted.");
                }}
              >
                Delete {s.members.length} token{s.members.length === 1 ? "" : "s"}
              </button>
            </>
          }
        >
          <p>
            This deletes the encounter and its {s.members.length} token{s.members.length === 1 ? "" : "s"} from the map, with their HP and notes.
          </p>
        </Dialog>
      ) : null}
    </li>
  );
}

/** Monsters on the map that aren't in any encounter. */
function LooseMonsters({ items, instances }: { items: Item[]; instances: Map<string, MonsterInstance> }) {
  if (!items.length) return null;
  return (
    <section className="enc-loose">
      <h3 className="small muted">On the map, in no encounter ({items.length})</h3>
      <ul className="enc-members">
        {items.map((item) => {
          const inst = instances.get(item.id);
          const tier = inst ? healthTier(inst) : undefined;
          return (
            <li key={item.id} className={`enc-member ${item.visible ? "" : "hidden"}`}>
              <button type="button" className="fr-pic-btn" onClick={() => void OBR.player.select([item.id])} title="Select on the map">
                <TokenPicture src={isImage(item) ? item.image.url : undefined} name={inst?.name ?? item.name} size={26} />
              </button>
              <span className="enc-member-name">
                {inst?.name ?? item.name}
                {!item.visible ? <Icon name="eye-off" size={12} title="Hidden from players" /> : null}
              </span>
              {inst ? (
                <span className={`fr-hp ${tier}`}>
                  ♥ {inst.hp}
                  <span className="muted">/{inst.maxHp}</span>
                </span>
              ) : (
                <button
                  type="button"
                  className="link-btn small"
                  title="It was made a monster in another browser. Choose its stat block again here."
                  onClick={() =>
                    void OBR.popover.open({
                      id: pluginId("monster-link"),
                      url: extensionPath(`index.html?view=monster-link&item=${encodeURIComponent(item.id)}`),
                      width: 380,
                      height: 560,
                      anchorReference: "POSITION",
                      anchorPosition: { left: 480, top: 120 },
                    })
                  }
                >
                  Pick its stat block
                </button>
              )}
              <span className="grow" />
              {inst ? (
                <button type="button" className="icon-btn" title="Its sheet, popped out" aria-label="Open its sheet" onClick={() => void openPanel(`monster:${item.id}`)}>
                  <Icon name="sheet" size={14} />
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
      <p className="hint small">
        Select some of them and press <b>Make an encounter</b> above to group them.
      </p>
    </section>
  );
}

export function Encounters() {
  const app = useApp();
  const scene = useScene();
  const { encounters, locations, ready } = useEncounters();
  const { monsters: sceneMonsters } = useSceneMonsters();
  const selection = useSelection();
  const [levels, setLevels, fromParty] = usePartyLevels();
  const [levelText, setLevelText] = useState("");
  const [editLevels, setEditLevels] = useState(false);
  const instances = useMemo(() => {
    const m = new Map<string, MonsterInstance>();
    for (const item of scene.items) {
      const inst = readInstance(item);
      if (inst) m.set(item.id, inst);
    }
    return m;
  }, [scene.items]);
  const conditions = useMemo(() => conditionsByToken(scene.items), [scene.items]);
  const monsterIds = useMemo(() => encounters.flatMap((e) => e.monsters.map((m) => m.monsterId)), [encounters]);
  const statBlocks = useMonsters(monsterIds);
  const selectedTokens = scene.items.filter((i) => selection.includes(i.id) && (i.layer === "CHARACTER" || i.layer === "MOUNT" || i.layer === "PROP"));
  const loose = sceneMonsters.filter((m) => !encounterOf(m.token)).map((m) => m.token);

  if (!inOwlbear) return <Empty>Open this in Owlbear Rodeo to set up encounters on a map.</Empty>;
  if (!ready) return <Empty>Open a scene to set up its encounters.</Empty>;

  const make = () =>
    void createEncounter(selectedTokens.map((t) => t.id))
      .then((e) => app.showToast(`Made “${e.name}” with ${selectedTokens.length} token${selectedTokens.length === 1 ? "" : "s"}.`))
      .catch((err) => app.showToast((err as Error)?.message || String(err), "error"));

  return (
    <div className="encounters">
      <div className="enc-make">
        <button type="button" className="primary" disabled={!selectedTokens.length} onClick={make}>
          <Icon name="plus" size={14} /> Make an encounter{selectedTokens.length ? ` of the ${selectedTokens.length} selected` : ""}
        </button>
        {!selectedTokens.length ? (
          <p className="hint small">
            Put monsters on the map (hidden, from <b>Monsters</b>), select them, then make them an encounter. When the party meets them, <b>Add to fight</b> and <b>Reveal</b>.
          </p>
        ) : null}
      </div>

      {encounters.length ? (
        <ul className="enc-list">
          {encounters.map((s) => (
            <EncounterCard key={s.enc.id} s={s} locations={locations} selection={selection} levels={levels} instances={instances} monsters={statBlocks} conditions={conditions} />
          ))}
        </ul>
      ) : (
        <Empty>No encounters on this map yet.</Empty>
      )}

      <LooseMonsters items={loose} instances={instances} />

      <div className="enc-party small muted">
        {editLevels ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const list = levelText
                .split(/[\s,]+/)
                .map(Number)
                .filter((n) => Number.isFinite(n) && n >= 1 && n <= 20);
              setLevels(list.length ? list : undefined);
              setEditLevels(false);
            }}
          >
            Party levels <input value={levelText} onChange={(e) => setLevelText(e.target.value)} placeholder="3, 3, 4, 4" aria-label="Party levels" />{" "}
            <button type="submit" className="small">
              Save
            </button>{" "}
            <button
              type="button"
              className="link-btn small"
              onClick={() => {
                setLevels(undefined);
                setEditLevels(false);
              }}
            >
              Use the players' sheets
            </button>
          </form>
        ) : (
          <>
            Difficulty for {levels.length === 1 ? `one level-${levels[0]} character` : levels.length ? `a party of levels ${levels.join(", ")}` : "a party of unknown levels"}
            {fromParty && levels.length ? " (from the players' sheets)" : ""}.{" "}
            <button
              type="button"
              className="link-btn small"
              onClick={() => {
                setLevelText(levels.join(", "));
                setEditLevels(true);
              }}
            >
              Change
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/** From a token's right-click menu: put the chosen tokens in an encounter. */
export function EncounterPicker({ itemIds }: { itemIds: string[] }) {
  const app = useApp();
  const scene = useScene();
  const { encounters } = useEncounters();
  const [name, setName] = useState("");
  const close = () => (inOwlbear ? void OBR.popover.close(pluginId("encounter-pick")) : window.close());
  const tokens = scene.items.filter((i) => itemIds.includes(i.id));
  const current = new Set(tokens.map((t) => encounterOf(t)).filter(Boolean));
  const run = (fn: () => Promise<unknown>, ok: string) =>
    void fn()
      .then(() => {
        app.showToast(ok);
        setTimeout(close, 600);
      })
      .catch((err) => app.showToast((err as Error)?.message || String(err), "error"));
  const n = itemIds.length;
  const what = n === 1 ? (tokens[0]?.name ? `“${tokens[0].name}”` : "the token") : `the ${n} tokens`;
  return (
    <div className="encounter-pick">
      <div className="import-head">
        <h1>Put {what} in…</h1>
        <button type="button" className="icon-btn" aria-label="Close" onClick={close}>
          <Icon name="close" size={16} />
        </button>
      </div>
      <ul className="ep-list">
        {encounters.map((e) => (
          <li key={e.enc.id}>
            <button type="button" className={`ep-item ${current.has(e.enc.id) ? "on" : ""}`} onClick={() => run(() => setMembership(itemIds, e.enc.id), `In ${e.enc.name}.`)} disabled={current.size === 1 && current.has(e.enc.id)}>
              <span>{e.enc.name}</span>
              <span className="muted small">
                {e.members.length} token{e.members.length === 1 ? "" : "s"}
                {current.has(e.enc.id) ? " · here now" : ""}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <form
        className="ep-new"
        onSubmit={(e) => {
          e.preventDefault();
          run(() => createEncounter(itemIds, name), `Made ${name.trim() ? `“${name.trim()}”` : "a new encounter"}.`);
        }}
      >
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={encounters.length ? "Or a new one: name it" : "Name the new encounter"} aria-label="New encounter name" />
        <button type="submit" className="primary">
          New
        </button>
      </form>
      {current.size ? (
        <button type="button" className="link-btn small" onClick={() => run(() => setMembership(itemIds, undefined), "Taken out of the encounter.")}>
          Take {n === 1 ? "it" : "them"} out of {current.size === 1 ? "its encounter" : "their encounters"}
        </button>
      ) : null}
    </div>
  );
}
