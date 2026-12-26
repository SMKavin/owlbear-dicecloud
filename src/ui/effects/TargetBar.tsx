/**
 * Who attacks are aimed at, chosen before rolling: whether they hit, the
 * damage, and advantage for what's on the target are worked out then. Without
 * a target it's asked after each attack instead.
 */
import { useState } from "react";
import { readRules } from "../../obr/openCalls";
import { TokenPicture } from "../components";
import { useApp } from "../context";
import { feetBetween } from "../../obr/distance";
import { useScene, useSelection } from "../dm/hooks";
import { Icon } from "../Icon";
import { useGrid } from "../useGrid";
import { aimedAt, aimerOf, setAim, targetHints, useAim } from "./aim";
import { type Creature } from "./creatures";
import { lastTargets, likely } from "./strike";

const FEW = 10;

/** "Attacks have advantage: Restrained. Disadvantage from farther away: Prone". */
function hintWords(hints: ReturnType<typeof targetHints>): string {
  return hints.map((h) => `${h.adv > 0 ? "advantage" : "disadvantage"}${h.when ? ` ${h.when}` : ""} (${h.title})`).join(", ");
}

export function TargetBar({ by, creatures }: { by: Creature | undefined; creatures: readonly Creature[] }) {
  const app = useApp();
  const gm = app.player.role === "GM";
  const scene = useScene();
  const selection = useSelection();
  const mine = aimerOf(by);
  const aim = useAim(mine);
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const grid = useGrid();
  if (!by || !mine || !readRules(scene.metadata).targets) return null;
  const list = likely(creatures, {}, by, lastTargets(mine));
  if (!list.length) return null;
  const target = aimedAt(aim, creatures);
  const hints = target ? targetHints(target, gm, scene) : [];
  const tokenOf = (c: Creature | undefined) => (c?.token ? scene.items.find((i) => i.id === c.token) : undefined);
  const feet = target ? feetBetween(tokenOf(by), tokenOf(target), grid) : undefined;
  const fighting = list.some((c) => c.fighting);
  const near = fighting ? list.filter((c) => c.fighting) : list;
  const shown = all ? list : near.slice(0, FEW);
  const selected = list.find((c) => c.token && selection.includes(c.token) && c.key !== target?.key);
  const choose = (c: Creature | undefined) => {
    setAim(mine, c?.whose);
    setOpen(false);
    setAll(false);
  };
  return (
    <div className={`target-bar ${target ? "set" : ""}`} role="group" aria-label="Target">
      <div className="tb-line">
        <Icon name="target" size={15} />
        <span className="tb-label">Target</span>
        {target ? (
          <>
            <button type="button" className="chip on tb-who" onClick={() => setOpen(!open)} aria-expanded={open} title="Choose somebody else">
              <TokenPicture src={target.image} name={target.name} size={18} /> {target.name}
              {gm && target.ac !== undefined ? <span className="muted"> AC {target.ac}</span> : null}
            </button>
            {feet !== undefined ? (
              <span className="small muted tb-feet" title={`${feet} feet away on the map`}>
                {feet} ft
              </span>
            ) : null}
            <button type="button" className="icon-btn small" aria-label="No target" title="No target: you're asked after each attack" onClick={() => choose(undefined)}>
              <Icon name="close" size={13} />
            </button>
          </>
        ) : (
          <button type="button" className="small tb-choose" aria-expanded={open} onClick={() => setOpen(!open)} title="Attacks then say whether they hit, and the damage is taken off. Without one you're asked after each attack">
            Choose…
          </button>
        )}
        {selected && !open ? (
          <button type="button" className="link-btn small" onClick={() => choose(selected)} title="It's selected on the map">
            {selected.name}?
          </button>
        ) : null}
      </div>
      {target && hints.length ? <div className="small muted tb-hints">Attacks against it: {hintWords(hints)}</div> : null}
      {open ? (
        <div className="against-who">
          {shown.map((c) => (
            <button key={c.key} type="button" className={`chip ew-target ${c.key === target?.key ? "on" : ""} ${c.out ? "faded" : ""}`} aria-pressed={c.key === target?.key} onClick={() => choose(c)}>
              <TokenPicture src={c.image} name={c.name} size={18} />
              {c.name}
            </button>
          ))}
          {list.length > shown.length ? (
            <button type="button" className="link-btn small" onClick={() => setAll(true)}>
              {list.length - shown.length} more…
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
