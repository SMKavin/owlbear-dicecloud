/** After a fight: what it was worth, for the DM to share out. */
import { useEffect, useState } from "react";
import { type Spoils, dropSpoils, groupsOf, loadSpoils, shareOf, spoilsCard } from "../../dm/spoils";
import { onDm } from "../../dm/store";
import { publishCard } from "../../obr/rollLog";
import { useApp } from "../context";
import { Icon } from "../Icon";

function useSpoils(): Spoils | undefined {
  const [spoils, setSpoils] = useState<Spoils>();
  useEffect(() => {
    let alive = true;
    const read = () => void loadSpoils().then((s) => alive && setSpoils(s), () => undefined);
    read();
    const stop = onDm("spoils", read);
    return () => {
      alive = false;
      stop();
    };
  }, []);
  return spoils;
}

function Worth({ spoils }: { spoils: Spoils }) {
  const app = useApp();
  const [off, setOff] = useState<ReadonlySet<string>>(() => new Set(spoils.monsters.filter((m) => !m.down).map((m) => m.id)));
  const [among, setAmong] = useState(String(Math.max(1, spoils.characters.length)));
  const counted = spoils.monsters.filter((m) => !off.has(m.id));
  const total = counted.reduce((n, m) => n + m.xp, 0);
  const of = Math.max(1, Math.min(20, Math.floor(Number(among)) || 1));
  const each = shareOf(total, of);
  const close = () => void dropSpoils();
  return (
    <section className="spoils" aria-label="What the fight was worth">
      <div className="call-head">
        <b>The fight was worth {total.toLocaleString()} XP</b>
        <button type="button" className="icon-btn small" aria-label="Close what the fight was worth" onClick={close}>
          <Icon name="close" size={13} />
        </button>
      </div>
      <div className="spoils-who">
        {groupsOf(spoils.monsters).map((g) => {
          const on = g.ids.some((id) => !off.has(id));
          return (
            <button
              key={g.ids[0]}
              type="button"
              className={`chip small ${on ? "on" : ""}`}
              aria-pressed={on}
              title={on ? "Counted. Click to leave out" : `${g.down ? "Left out" : "Still up at the end"}. Click to count`}
              onClick={() => setOff((s) => new Set(on ? [...s, ...g.ids] : [...s].filter((x) => !g.ids.includes(x))))}
            >
              {on ? <span aria-hidden>✓ </span> : null}
              {g.ids.length > 1 ? `${g.ids.length} × ` : ""}
              {g.kind} <span className="muted">{(g.xp * g.ids.length).toLocaleString()}</span>
            </button>
          );
        })}
      </div>
      <label className="spoils-share small">
        {each.toLocaleString()} each for
        <input inputMode="numeric" value={among} onChange={(e) => setAmong(e.target.value)} aria-label="How many characters share it" />
        {of === 1 ? "character" : "characters"}
      </label>
      <div className="row gap">
        <button
          type="button"
          className="primary small"
          disabled={!total}
          onClick={() => {
            void publishCard(spoilsCard(total, each, spoils.characters, of, app.player), app.player);
            app.showToast("The players see it in the log.");
            close();
          }}
        >
          Tell the players
        </button>
        <button type="button" className="small ghost" onClick={close}>
          No XP
        </button>
      </div>
    </section>
  );
}

export function FightOver() {
  const spoils = useSpoils();
  return spoils ? <Worth key={spoils.fight + spoils.at} spoils={spoils} /> : null;
}
