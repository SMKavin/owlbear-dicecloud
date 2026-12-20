/**
 * Rooms and saved encounters: monsters waiting off the map until the DM
 * reveals them, a room at a time or one by one. Adding them to the fight is
 * a separate step, so a hidden ambush can roll initiative first.
 */
import { useEffect, useMemo, useState } from "react";
import { useApp } from "../context";
import { Dialog, Empty, Menu } from "../components";
import { Icon } from "../Icon";
import { onPartyChange } from "../../obr/party";
import { inOwlbear } from "../../obr/env";
import { HEALTH_LABEL, MonsterInstance, healthTier } from "../../dm/instances";
import { getMonster } from "../../dm/library";
import { Monster, crLabel, monsterXp } from "../../dm/monster";
import { onDm } from "../../dm/store";
import {
  EncounterTemplate,
  Room,
  RoomStatus,
  addRoomToFight,
  deleteRoom,
  deleteTemplate,
  encounterDifficulty,
  levelFromSummary,
  listRooms,
  listTemplates,
  newRoom,
  revealRoom,
  roomCounts,
  roomInstances,
  roomStatus,
  saveRoom,
  saveTemplate,
  setCount,
  spotHere,
  templateFrom,
} from "../../dm/rooms";
import { MonsterSearch } from "./MonsterLibrary";

const STATUS_LABEL: Record<RoomStatus, string> = { waiting: "not revealed", active: "revealed", cleared: "cleared" };

function useRooms() {
  const [rooms, setRooms] = useState<Room[]>([]);
  const [templates, setTemplates] = useState<EncounterTemplate[]>([]);
  const [instances, setInstances] = useState<Map<string, MonsterInstance>>(new Map());
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let alive = true;
    const read = async () => {
      const [r, t] = await Promise.all([listRooms(), listTemplates()]);
      const inst = await roomInstances(r);
      if (!alive) return;
      setRooms(r);
      setTemplates(t);
      setInstances(inst);
      setLoaded(true);
    };
    void read();
    const stops = [onDm("encounters", () => void read()), onDm("instances", () => void read())];
    return () => {
      alive = false;
      stops.forEach((s) => s());
    };
  }, []);
  return { rooms, templates, instances, loaded };
}

/** Monsters by id, loaded as needed. */
function useMonsters(ids: string[]): Map<string, Monster> {
  const [map, setMap] = useState<Map<string, Monster>>(new Map());
  const key = [...new Set(ids)].sort().join(",");
  useEffect(() => {
    let alive = true;
    void Promise.all(key ? key.split(",").map((id) => getMonster(id)) : []).then((list) => {
      if (!alive) return;
      setMap(new Map(list.filter((m): m is Monster => !!m).map((m) => [m.id, m])));
    });
    return () => {
      alive = false;
    };
  }, [key]);
  return map;
}

/** The party's levels: from the players' characters, or as the DM sets them. */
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
    return onPartyChange((members) => {
      const levels = members.filter((m) => m.role !== "GM").flatMap((m) => (m.info?.characters ?? []).map((c) => levelFromSummary(c.summary)).filter((n): n is number => !!n));
      setFromParty(levels);
    });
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

function Difficulty({ monsters, levels }: { monsters: Monster[]; levels: number[] }) {
  const d = encounterDifficulty(monsters, levels);
  const xp = monsters.reduce((s, m) => s + monsterXp(m), 0);
  if (!monsters.length) return null;
  return (
    <span className={`difficulty ${d?.rating ?? ""}`} title={d ? `${d.xp} XP × ${d.multiplier} = ${d.adjusted}. Party thresholds: easy ${d.thresholds[0]}, medium ${d.thresholds[1]}, hard ${d.thresholds[2]}, deadly ${d.thresholds[3]} (2014 rules)` : "Set the party's levels to rate it"}>
      {xp.toLocaleString()} XP{d ? ` · ${d.rating}` : ""}
    </span>
  );
}


function RoomEditor({ room, onDone }: { room: Room; onDone: (saved?: Room) => void }) {
  const app = useApp();
  const [draft, setDraft] = useState<Room>(room);
  const counts = roomCounts(draft);
  const monsters = useMonsters(counts.map((c) => c.monsterId));
  const fixed = (monsterId: string) => draft.creatures.filter((c) => c.monsterId === monsterId && (c.instanceId || c.tokenId)).length;
  const save = async () => {
    if (!draft.name.trim()) {
      app.showToast("Give the room a name.", "error");
      return;
    }
    const saved = await saveRoom({ ...draft, name: draft.name.trim() });
    onDone(saved);
  };
  return (
    <div className="dm-page room-editor">
      <div className="dm-page-head">
        <button type="button" className="link-btn" onClick={() => onDone()}>
          ← Cancel
        </button>
        <button type="button" className="primary" onClick={() => void save()}>
          Save room
        </button>
      </div>
      <label className="field">
        Name
        <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Room A: guard post" aria-label="Room name" autoFocus={!room.name} onFocus={(e) => e.target.select()} />
      </label>
      <label className="field">
        Notes
        <textarea rows={2} value={draft.notes ?? ""} onChange={(e) => setDraft({ ...draft, notes: e.target.value || undefined })} placeholder="They're asleep unless the bell rings" aria-label="Notes" />
      </label>
      <div className="field">
        Where they appear
        <span className="row gap small">
          {draft.spot ? <span className="muted">a saved spot</span> : <span className="muted">the middle of your view</span>}
          <button
            type="button"
            className="ghost small"
            title="Pan the map to the room first"
            onClick={() =>
              void spotHere()
                .then((spot) => setDraft({ ...draft, spot }))
                .catch((err) => app.showToast((err as Error).message, "error"))
            }
          >
            Use the middle of my view
          </button>
          {draft.spot ? (
            <button type="button" className="link-btn" onClick={() => setDraft({ ...draft, spot: undefined })}>
              Forget it
            </button>
          ) : null}
        </span>
      </div>
      <div className="field">
        Monsters
        {counts.length ? (
          <ul className="room-counts">
            {counts.map((c) => {
              const m = monsters.get(c.monsterId);
              return (
                <li key={c.monsterId}>
                  <span className="room-count">
                    <button type="button" className="ghost small" aria-label={`One fewer ${m?.name ?? ""}`} disabled={c.count <= fixed(c.monsterId)} onClick={() => setDraft(setCount(draft, c.monsterId, c.count - 1))}>
                      −
                    </button>
                    <b>{c.count}</b>
                    <button type="button" className="ghost small" aria-label={`One more ${m?.name ?? ""}`} onClick={() => setDraft(setCount(draft, c.monsterId, c.count + 1))}>
                      +
                    </button>
                  </span>
                  <span>
                    {m?.name ?? c.monsterId} <span className="muted small">CR {m ? crLabel(m.cr) : "?"}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="muted small">Pick monsters below.</p>
        )}
      </div>
      <MonsterSearch onOpen={(id) => setDraft(setCount(draft, id, draft.creatures.filter((c) => c.monsterId === id).length + 1))} />
    </div>
  );
}

function RoomCard({ room, instances, levels }: { room: Room; instances: Map<string, MonsterInstance>; levels: number[] }) {
  const app = useApp();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const status = roomStatus(room, instances);
  const counts = roomCounts(room);
  const monsters = useMonsters(counts.map((c) => c.monsterId));
  const all = room.creatures.map((c) => monsters.get(c.monsterId)).filter((m): m is Monster => !!m);
  const act = (fn: () => Promise<unknown>, done?: (r: unknown) => string | undefined) => {
    setBusy(true);
    void fn()
      .then((r) => {
        const msg = done?.(r);
        if (msg) app.showToast(msg);
      })
      .catch((err) => app.showToast((err as Error)?.message || String(err), "error"))
      .finally(() => setBusy(false));
  };
  const reveal = (keys?: string[]) =>
    act(
      () => revealRoom(room.id, keys),
      (r) => {
        const { placed, shown } = r as { placed: number; shown: number };
        return placed || shown ? `${room.name}: ${placed ? `${placed} on the map` : ""}${placed && shown ? ", " : ""}${shown ? `${shown} shown` : ""}.` : "They're already on the map.";
      },
    );
  const fight = (keys?: string[]) =>
    act(
      () => addRoomToFight(room.id, keys),
      (r) => {
        const res = (r as { result?: { added: number; already: number } } | undefined)?.result;
        if (!res) return undefined;
        return res.added ? `Added ${res.added} to the fight${res.already ? ` (${res.already} already in it)` : ""}.` : "They're already in the fight.";
      },
    );
  const [editing, setEditing] = useState(false);
  if (editing) return <RoomEditor room={room} onDone={() => setEditing(false)} />;
  return (
    <li className={`room-card ${status}`}>
      <div className="room-head">
        <button type="button" className="room-name" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <span className={`room-caret ${open ? "open" : ""}`} aria-hidden>▸</span> {room.name}
        </button>
        <span className={`tag status ${status}`}>{STATUS_LABEL[status]}</span>
      </div>
      <div className="room-line small">
        <span>{counts.map((c) => `${c.count} × ${monsters.get(c.monsterId)?.name ?? "…"}`).join(", ") || "No monsters"}</span>
        <Difficulty monsters={all} levels={levels} />
      </div>
      {room.notes ? <p className="room-notes small">{room.notes}</p> : null}
      <div className="room-actions">
        <button type="button" className="primary small" disabled={busy || !room.creatures.length} onClick={() => reveal()}>
          <Icon name="eye" size={14} /> Reveal
        </button>
        <button type="button" className="small" disabled={busy || !room.creatures.length} onClick={() => fight()}>
          <Icon name="swords" size={14} /> Add to fight
        </button>
        <Menu label="More" align="right">
          <button type="button" onClick={() => setEditing(true)}>
            Edit
          </button>
          <button
            type="button"
            onClick={() =>
              void saveTemplate(templateFrom(room))
                .then(() => app.showToast(`Saved “${room.name}” as an encounter.`))
                .catch((err) => app.showToast((err as Error).message, "error"))
            }
          >
            Save as an encounter
          </button>
          <button type="button" onClick={() => void saveRoom({ ...room, cleared: !room.cleared })}>
            {room.cleared ? "Not cleared after all" : "Mark cleared"}
          </button>
          <button
            type="button"
            className="danger-text"
            onClick={() =>
              void deleteRoom(room.id).then((old) => {
                if (old) app.showToast(`Deleted ${old.name}.`, "info", { label: "Undo", run: () => void saveRoom(old) });
              })
            }
          >
            Delete
          </button>
        </Menu>
      </div>
      {open ? (
        <ul className="room-creatures">
          {room.creatures.map((c) => {
            const inst = c.instanceId ? instances.get(c.instanceId) : undefined;
            const m = monsters.get(c.monsterId);
            return (
              <li key={c.key}>
                <span className="room-creature-name">
                  {inst?.name ?? m?.name ?? "…"}
                  {inst ? <span className={`muted small`}> · {inst.hp}/{inst.maxHp} HP{inst.hp <= 0 ? " · down" : inst.hp < inst.maxHp ? ` · ${HEALTH_LABEL[healthTier(inst)]}` : ""}</span> : null}
                  {c.tokenId ? <span className="tag">on map</span> : <span className="tag muted">off map</span>}
                </span>
                <span className="row gap">
                  <button type="button" className="ghost small" disabled={busy} onClick={() => reveal([c.key])}>
                    Reveal
                  </button>
                  <button type="button" className="ghost small" disabled={busy} onClick={() => fight([c.key])}>
                    Fight
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
    </li>
  );
}

function Templates({ templates, onUse, onClose }: { templates: EncounterTemplate[]; onUse: (t: EncounterTemplate) => void; onClose: () => void }) {
  const app = useApp();
  const ids = templates.flatMap((t) => t.monsters.map((m) => m.monsterId));
  const monsters = useMonsters(ids);
  return (
    <Dialog title="Saved encounters" onClose={onClose}>
      {templates.length ? (
        <ul className="template-list">
          {templates.map((t) => (
            <li key={t.id}>
              <span>
                <b>{t.name}</b>
                <span className="muted small"> · {t.monsters.map((m) => `${m.count} × ${monsters.get(m.monsterId)?.name ?? "…"}`).join(", ")}</span>
              </span>
              <span className="row gap">
                <button type="button" className="small primary" onClick={() => onUse(t)}>
                  New room
                </button>
                <button
                  type="button"
                  className="ghost small danger-text"
                  onClick={() =>
                    void deleteTemplate(t.id).then((old) => old && app.showToast(`Deleted ${old.name}.`, "info", { label: "Undo", run: () => void saveTemplate(old) }))
                  }
                >
                  Delete
                </button>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <Empty>No saved encounters yet. Use a room's “More” menu to save one.</Empty>
      )}
    </Dialog>
  );
}

export function Rooms() {
  const { rooms, templates, instances, loaded } = useRooms();
  const [editing, setEditing] = useState<Room>();
  const [showTemplates, setShowTemplates] = useState(false);
  const [levels, setLevels, fromParty] = usePartyLevels();
  const [levelText, setLevelText] = useState<string>();
  const sorted = useMemo(() => {
    const rank: Record<RoomStatus, number> = { active: 0, waiting: 1, cleared: 2 };
    return [...rooms].sort((a, b) => rank[roomStatus(a, instances)] - rank[roomStatus(b, instances)] || a.name.localeCompare(b.name, undefined, { numeric: true }));
  }, [rooms, instances]);

  if (editing) return <RoomEditor room={editing} onDone={() => setEditing(undefined)} />;
  return (
    <div className="rooms">
      <div className="dm-toolbar">
        <button type="button" className="ghost small" onClick={() => setEditing(newRoom(""))}>
          + New room
        </button>
        <button type="button" className="ghost small" onClick={() => setShowTemplates(true)}>
          Saved encounters{templates.length ? ` (${templates.length})` : ""}
        </button>
      </div>
      <div className="party-levels small muted">
        Party:{" "}
        {levelText !== undefined ? (
          <input
            autoFocus
            className="levels-input"
            value={levelText}
            placeholder="3, 3, 4, 2"
            aria-label="Party levels"
            onChange={(e) => setLevelText(e.target.value)}
            onBlur={() => setLevelText(undefined)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setLevelText(undefined);
              if (e.key !== "Enter") return;
              const list = levelText
                .split(/[\s,]+/)
                .map(Number)
                .filter((n) => Number.isFinite(n) && n >= 1 && n <= 20);
              setLevels(list.length ? list : undefined);
              setLevelText(undefined);
            }}
          />
        ) : (
          <button type="button" className="link-btn" title="Change the levels used to rate rooms" onClick={() => setLevelText(levels.join(", "))}>
            {levels.length ? `${levels.length} character${levels.length === 1 ? "" : "s"}, level ${levels.join(", ")}` : "set the levels"}
          </button>
        )}
        {levels.length && fromParty ? " (from the players' sheets)" : null}
        {!fromParty ? (
          <>
            {" "}
            <button type="button" className="link-btn" onClick={() => setLevels(undefined)}>
              use the players' sheets
            </button>
          </>
        ) : null}
      </div>
      {!loaded ? null : sorted.length ? (
        <ul className="room-list">
          {sorted.map((r) => (
            <RoomCard key={r.id} room={r} instances={instances} levels={levels} />
          ))}
        </ul>
      ) : (
        <Empty>
          No rooms yet. A room keeps monsters off the map, where players can't see them or find them, until you <b>Reveal</b> it. You can add them to the fight before or after.
        </Empty>
      )}
      {showTemplates ? (
        <Templates
          templates={templates}
          onClose={() => setShowTemplates(false)}
          onUse={(t) => {
            setShowTemplates(false);
            setEditing(newRoom(t.name, t.monsters, t.notes));
          }}
        />
      ) : null}
    </div>
  );
}
