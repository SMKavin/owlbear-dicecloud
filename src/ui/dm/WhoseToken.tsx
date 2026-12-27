/**
 * Whose a character's tokens are, for the DM to say (dm/handOver.ts): the
 * card that asks where nobody else can tell, among the rolls that wait, and
 * the choice on the Party page, which can always be changed.
 */
import { useEffect, useMemo, useState } from "react";
import type { Call } from "../../dm/calls";
import { type Player, type Said, choiceOf, loadSaid, sayNot, sayWhose } from "../../dm/handOver";
import { onDm } from "../../dm/store";
import { readLink } from "../../obr/ids";
import type { PartyMember } from "../../obr/party";
import { useApp } from "../context";
import { listNames } from "../effects/words";
import { useScene } from "../sceneStore";
import "./whose.css";

/** Says it, and what follows from it. */
function useSay() {
  const app = useApp();
  const nameOf = (p: Player) => (p.id === app.player.id ? "you" : p.name || "somebody");
  const say = async (character: string, name: string, to: Player) => {
    try {
      app.showToast((await sayWhose(character, to)) || `${name} belongs to ${nameOf(to)} now.`);
    } catch (err) {
      app.showToast((err as Error)?.message || String(err), "error");
    }
  };
  return { nameOf, say };
}

/** "Is Wizard Riya's now?", or whose of two. */
export function WhoseCard({ call }: { call: Call }) {
  const { say } = useSay();
  const [busy, setBusy] = useState(false);
  const { character, name, from, to } = call.whose!;
  const [one] = to;
  const who = from.name || "somebody";
  const have = `${listNames(to.map((p) => p.name))} ${["has", "both have"][to.length - 1] ?? "all have"} this character`;
  const why = {
    dm: `${have}.`,
    away: `Its token is ${who}'s, who isn't here. ${have}${to.length > 1 ? "" : " too"}.`,
    without: `Its token is ${who}'s, who doesn't have this character any more. ${have}.`,
  }[from.is];
  const run = (fn: () => Promise<unknown>) => {
    setBusy(true);
    void fn().finally(() => setBusy(false));
  };
  return (
    <div className="call whose" role="group" aria-label={`Whose is ${name}?`}>
      <div className="small call-title">
        {to.length > 1 ? (
          <>
            Whose is <b>{name}</b>?
          </>
        ) : (
          <>
            Is <b>{name}</b> {one.name}'s now?
          </>
        )}
      </div>
      <p className="small muted call-note">{why} Whoever has it hears when it's their turn, and their sheet keeps the token's hit points. You can change that on the Party page.</p>
      <div className="call-do">
        {to.map((p) => (
          <button key={p.id} type="button" className={`${to.length > 1 ? "" : "primary "}small`} disabled={busy} onClick={() => run(() => say(character, name, p))}>
            {to.length > 1 ? `It's ${p.name}'s` : `Yes, it's ${p.name}'s`}
          </button>
        ))}
        <button type="button" className="small ghost" disabled={busy} onClick={() => run(() => sayNot(call.whose!))}>
          {from.is === "dm" ? "It stays mine" : `No, it stays ${who}'s`}
        </button>
      </div>
    </div>
  );
}

function useSaid(): Record<string, Said> {
  const [said, setSaid] = useState<Record<string, Said>>({});
  useEffect(() => {
    let alive = true;
    const read = () => void loadSaid().then((s) => alive && setSaid(s), () => undefined);
    read();
    const stop = onDm("keepers", read);
    return () => {
      alive = false;
      stop();
    };
  }, []);
  return said;
}

/** On the Party page: whose a character's token is. Nothing where only one could be meant. */
export function WhoseToken({ character, name, members }: { character: string; name: string; members: readonly PartyMember[] }) {
  const app = useApp();
  const { items } = useScene();
  const said = useSaid();
  const { nameOf, say } = useSay();
  const choice = useMemo(() => {
    const { id, name: mine, color, role } = app.player;
    const characters = app.characters.map((c) => ({ id: c.id, name: c.name, updatedAt: 0 }));
    const everyone = [...members.filter((m) => m.id !== id), { id, name: mine, color, role, info: { v: 1 as const, characters, updatedAt: 0 } }];
    const links = items.flatMap((i) => readLink(i.metadata) ?? []).filter((l) => l.characterId === character);
    return choiceOf(character, links, everyone, said[character]);
  }, [app.player, app.characters, members, items, said, character]);
  if (!choice) return null;
  const { now, away, could } = choice;
  const options = now && !could.some((p) => p.id === now.id) ? [now, ...could] : could;
  return (
    <label className="saved-sub whose-token">
      Its token belongs to
      <select
        value={now?.id ?? ""}
        aria-label={`Whose ${name}'s token is`}
        onChange={(e) => {
          const to = options.find((p) => p.id === e.target.value);
          if (to) void say(character, name, to);
        }}
      >
        {now ? null : <option value="">choose who</option>}
        {options.map((p) => (
          <option key={p.id} value={p.id}>
            {away && p.id === now?.id ? `${nameOf(p)} (not here)` : nameOf(p)}
          </option>
        ))}
      </select>
    </label>
  );
}
