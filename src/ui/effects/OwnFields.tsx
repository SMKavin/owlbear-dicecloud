/**
 * An effect somebody makes up: a name, and what it does to rolls, AC, speed
 * and so on, in a few boxes. Anything else goes in the note.
 */
import { useState } from "react";
import { BASIC_CONDITIONS, conditionLabel } from "../../dm/conditionNames";
import type { DamageMod, Fx, RollMod } from "../../rules";
import { DAMAGE_TYPES } from "../../rules/build";

/** "+2", "-1", "1d4", "-1d4", "2d6 + 1" */
export function readBonus(text: string): { die?: number; dice?: number; bonus?: number } | undefined {
  const t = text.replace(/−/g, "-").replace(/\s+/g, "");
  if (!t) return {};
  if (!/^[+-]?(\d+d\d+|\d+)([+-]\d+)?$/i.test(t)) return undefined;
  const out: { die?: number; dice?: number; bonus?: number } = {};
  for (const m of t.matchAll(/([+-]?)(\d+)(?:d(\d+))?/gi)) {
    const sign = m[1] === "-" ? -1 : 1;
    if (m[3]) {
      out.die = sign * Number(m[3]);
      out.dice = Number(m[2]);
    } else out.bonus = (out.bonus ?? 0) + sign * Number(m[2]);
  }
  if (out.dice === 1) delete out.dice;
  if (out.bonus === 0) delete out.bonus;
  return out;
}

export interface OwnDraft {
  attack: { adv: string; bonus: string };
  save: { adv: string; bonus: string };
  check: { adv: string; bonus: string };
  damage: { bonus: string; type: string };
  ac: string;
  speed: string;
  resist: string[];
  conds: string[];
}

export const EMPTY_OWN: OwnDraft = {
  attack: { adv: "", bonus: "" },
  save: { adv: "", bonus: "" },
  check: { adv: "", bonus: "" },
  damage: { bonus: "", type: "" },
  ac: "",
  speed: "",
  resist: [],
  conds: [],
};

/** What it comes to, or what in it can't be read. */
export function ownFx(d: OwnDraft): { fx: Fx; bad?: string } {
  const fx: Fx = {};
  let bad: string | undefined;
  const names = { attack: "attack rolls", save: "saving throws", check: "ability checks" } as const;
  for (const k of ["attack", "save", "check"] as const) {
    const b = readBonus(d[k].bonus);
    if (!b) bad ??= `“${d[k].bonus}” for ${names[k]} isn't a bonus: try +2 or 1d4`;
    const mod: RollMod = { ...b, ...(d[k].adv ? { adv: d[k].adv === "adv" ? 1 : -1 } : {}) };
    if (Object.keys(mod).length) fx[k] = mod;
  }
  const dmg = readBonus(d.damage.bonus);
  if (!dmg) bad ??= `“${d.damage.bonus}” for damage isn't a bonus: try +2 or 1d6`;
  else if (dmg.die || dmg.bonus) {
    const mod: DamageMod = { by: [] };
    if (dmg.die) mod.dice = `${dmg.die < 0 ? "-" : ""}${dmg.dice ?? 1}d${Math.abs(dmg.die)}`;
    if (dmg.bonus) mod.bonus = dmg.bonus;
    if (d.damage.type) mod.type = d.damage.type;
    fx.damage = mod;
  }
  const ac = readBonus(d.ac);
  if (!ac || ac.die) bad ??= `“${d.ac}” for AC isn't a number: try +1`;
  else if (ac.bonus) fx.ac = ac.bonus;
  const speed = d.speed.trim().toLowerCase().replace(/−/g, "-").replace(/\s*(feet|ft\.?)$/, "");
  if (speed === "half") fx.speed = 0.5;
  else if (speed === "double") fx.speed = 2;
  else if (speed === "0") fx.speed = 0;
  else if (speed) {
    if (/^[+-]?\d+$/.test(speed)) fx.feet = Number(speed);
    else bad ??= `“${d.speed}” isn't a speed: try +10, −10, half, double or 0`;
  }
  if (d.resist.length) fx.resist = d.resist;
  return { fx, bad };
}

const signed = (n: number) => (n < 0 ? `−${-n}` : `+${n}`);
const first = <T,>(x: T | readonly T[] | undefined): T | undefined => (Array.isArray(x) ? (x as readonly T[])[0] : (x as T | undefined));

/** The boxes as somebody filled them in: what ownFx() made of them. */
export function draftOf(fx: Fx, conds: readonly string[] = []): OwnDraft {
  const roll = (mod: RollMod | undefined) => ({
    adv: mod?.adv ? (mod.adv > 0 ? "adv" : "dis") : "",
    bonus: [mod?.die ? `${mod.die < 0 ? "−" : ""}${mod.dice ?? 1}d${Math.abs(mod.die)}` : "", mod?.bonus ? signed(mod.bonus) : ""].filter(Boolean).join(" "),
  });
  const damage = first(fx.damage);
  return {
    attack: roll(first(fx.attack)),
    save: roll(first(fx.save)),
    check: roll(first(fx.check)),
    damage: { bonus: [String(damage?.dice ?? "").replace("-", "−"), damage?.bonus ? signed(damage.bonus) : ""].filter(Boolean).join(" "), type: damage?.type ?? "" },
    ac: fx.ac ? signed(fx.ac) : "",
    speed: fx.speed === 0.5 ? "half" : fx.speed === 2 ? "double" : fx.speed === 0 ? "0" : fx.feet ? signed(fx.feet) : "",
    resist: [...(fx.resist ?? [])],
    conds: [...conds],
  };
}

export function OwnFields({ draft, onChange }: { draft: OwnDraft; onChange: (d: OwnDraft) => void }) {
  const [more, setMore] = useState(false);
  const set = (part: Partial<OwnDraft>) => onChange({ ...draft, ...part });
  const roll = (k: "attack" | "save" | "check", label: string) => (
    <>
      <span className="ed-label">{label}</span>
      <div className="ed-own-row">
        <select value={draft[k].adv} onChange={(e) => set({ [k]: { ...draft[k], adv: e.target.value } })} aria-label={`${label}: advantage or disadvantage`}>
          <option value="">as usual</option>
          <option value="adv">advantage</option>
          <option value="dis">disadvantage</option>
        </select>
        <input value={draft[k].bonus} onChange={(e) => set({ [k]: { ...draft[k], bonus: e.target.value } })} placeholder="+2 or 1d4" aria-label={`${label}: bonus`} />
      </div>
    </>
  );
  const toggle = (list: string[], x: string) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);
  return (
    <div className="ed-own">
      <div className="ed-grid">
        {roll("attack", "Attacks")}
        {roll("save", "Saves")}
        {roll("check", "Checks")}
        <span className="ed-label">Damage</span>
        <div className="ed-own-row">
          <input value={draft.damage.bonus} onChange={(e) => set({ damage: { ...draft.damage, bonus: e.target.value } })} placeholder="+2 or 1d6" aria-label="Damage: bonus" />
          <select value={draft.damage.type} onChange={(e) => set({ damage: { ...draft.damage, type: e.target.value } })} aria-label="Damage: type">
            <option value="">the attack's own</option>
            {DAMAGE_TYPES.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </div>
        <span className="ed-label">AC, speed</span>
        <div className="ed-own-row">
          <input value={draft.ac} onChange={(e) => set({ ac: e.target.value })} placeholder="AC: +1" aria-label="Armor Class" />
          <input value={draft.speed} onChange={(e) => set({ speed: e.target.value })} placeholder="Speed: −10, half" aria-label="Speed" />
        </div>
        <span className="ed-label">Gives</span>
        <div className="ed-conditions">
          {BASIC_CONDITIONS.map((c) => (
            <button key={c} type="button" className={`chip small ${draft.conds.includes(c) ? "on condition" : ""}`} aria-pressed={draft.conds.includes(c)} onClick={() => set({ conds: toggle(draft.conds, c) })}>
              {conditionLabel(c)}
            </button>
          ))}
        </div>
        {more || draft.resist.length ? (
          <>
            <span className="ed-label">Resists</span>
            <div className="ed-conditions">
              {DAMAGE_TYPES.map((t) => (
                <button key={t} type="button" className={`chip small ${draft.resist.includes(t) ? "on" : ""}`} aria-pressed={draft.resist.includes(t)} onClick={() => set({ resist: toggle(draft.resist, t) })}>
                  {t}
                </button>
              ))}
            </div>
          </>
        ) : null}
      </div>
      {more || draft.resist.length ? null : (
        <button type="button" className="link-btn small" onClick={() => setMore(true)}>
          + Resistances
        </button>
      )}
    </div>
  );
}
