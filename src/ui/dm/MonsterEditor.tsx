/** Making or changing one of your monsters: a form, or the JSON itself. */
import { useEffect, useState } from "react";
import {
  ABILITIES,
  ABILITY_NAMES,
  ACTION_GROUPS,
  CONDITIONS,
  DAMAGE_TYPES,
  Monster,
  MonsterAction,
  SIZES,
  SKILLS,
  TYPES,
  checkMonster,
  crLabel,
  skillName,
} from "../../dm/monster";
import { saveCustom } from "../../dm/library";

const CRS = [0, 0.125, 0.25, 0.5, ...Array.from({ length: 30 }, (_, i) => i + 1)];

function cap(s: string) {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

function numOrUndef(v: string): number | undefined {
  if (v.trim() === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * A number, typed freely: an empty box or a lone "-" are fine on the way to
 * one. One that's needed goes back to what it was when it's left empty.
 */
function NumField({
  value,
  onChange,
  needed,
  placeholder,
  title,
  label,
}: {
  value: number | undefined;
  onChange: (n: number | undefined) => void;
  needed?: boolean;
  placeholder?: string;
  title?: string;
  label?: string;
}) {
  const shown = value === undefined ? "" : String(value);
  const [text, setText] = useState(shown);
  // Changed somewhere else (in the JSON, or by removing the one above it)
  useEffect(() => {
    setText((t) => (numOrUndef(t) === value ? t : shown));
  }, [value, shown]);
  return (
    <input
      className="me-num"
      value={text}
      placeholder={placeholder}
      title={title}
      aria-label={label}
      onChange={(e) => {
        const typed = e.target.value.replace("−", "-");
        if (!/^[+-]?\d*$/.test(typed.trim())) return;
        setText(typed);
        const n = numOrUndef(typed);
        if (n !== undefined || (!needed && typed.trim() === "")) onChange(n);
      }}
      onBlur={() => setText(shown)}
    />
  );
}

/** "stealth +5, perception 3" ↔ {stealth: 5, perception: 3} */
function skillsToText(skills: Monster["skills"]): string {
  return Object.entries(skills ?? {})
    .map(([k, v]) => `${skillName(k)} ${v >= 0 ? "+" : ""}${v}`)
    .join(", ");
}
function textToSkills(text: string): { skills: Record<string, number>; bad: string[] } {
  const skills: Record<string, number> = {};
  const bad: string[] = [];
  for (const part of text.split(",").map((p) => p.trim()).filter(Boolean)) {
    const m = part.match(/^(.+?)\s*([+\-−]?\s*\d+)$/);
    const key = m?.[1].trim().toLowerCase().replace(/\s+/g, "_");
    if (!m || !key || !(key in SKILLS)) {
      bad.push(part);
      continue;
    }
    skills[key] = Number(m[2].replace(/\s/g, "").replace("−", "-"));
  }
  return { skills, bad };
}

/** The usual choices, and the one it has when that's another. */
const choices = (usual: number[], has?: number) => (has === undefined || usual.includes(has) ? usual : [...usual, has]);

function ListEditor({ title, list, onChange }: { title: string; list: MonsterAction[]; onChange: (list: MonsterAction[]) => void }) {
  const update = (i: number, patch: Partial<MonsterAction>) => onChange(list.map((a, j) => (j === i ? { ...a, ...patch } : a)));
  return (
    <fieldset className="me-list">
      <legend>{title}</legend>
      {list.map((a, i) => {
        const atk = a.attacks?.[0];
        return (
          <div key={i} className="me-item">
            <div className="me-row">
              <input value={a.name} placeholder="Name" onChange={(e) => update(i, { name: e.target.value })} aria-label={`${title} name`} />
              <button type="button" className="ghost small danger-text" onClick={() => onChange(list.filter((_, j) => j !== i))} title="Remove">
                ×
              </button>
            </div>
            <textarea value={a.desc} placeholder="What it does" rows={2} onChange={(e) => update(i, { desc: e.target.value })} aria-label={`${title} description`} />
            <div className="me-row small">
              <label>
                To hit
                <NumField
                  value={atk?.toHit}
                  onChange={(toHit) => {
                    const next = { ...(atk ?? { damage: [] }), toHit };
                    update(i, { attacks: toHit === undefined && !next.damage.length ? undefined : [next, ...(a.attacks?.slice(1) ?? [])] });
                  }}
                  label="To hit"
                />
              </label>
              <label>
                Damage
                <input
                  className="me-dice"
                  placeholder="2d6 + 4"
                  value={atk?.damage[0]?.dice ?? ""}
                  onChange={(e) => {
                    const dice = e.target.value;
                    const damage = dice.trim() ? [{ dice, type: atk?.damage[0]?.type }, ...(atk?.damage.slice(1) ?? [])] : (atk?.damage.slice(1) ?? []);
                    const next = { ...(atk ?? {}), damage };
                    update(i, { attacks: next.toHit === undefined && !damage.length ? undefined : [next, ...(a.attacks?.slice(1) ?? [])] });
                  }}
                  aria-label="Damage dice"
                />
              </label>
              <select
                value={atk?.damage[0]?.type ?? ""}
                onChange={(e) => {
                  if (!atk?.damage[0]) return;
                  const damage = [{ ...atk.damage[0], type: e.target.value || undefined }, ...atk.damage.slice(1)];
                  update(i, { attacks: [{ ...atk, damage }, ...(a.attacks?.slice(1) ?? [])] });
                }}
                aria-label="Damage type"
              >
                <option value="">type</option>
                {DAMAGE_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              <select
                value={a.uses?.recharge ? `r${a.uses.recharge}` : a.uses?.perDay ? `d${a.uses.perDay}` : ""}
                onChange={(e) => {
                  const v = e.target.value;
                  update(i, { uses: v.startsWith("r") ? { recharge: Number(v.slice(1)) } : v.startsWith("d") ? { perDay: Number(v.slice(1)) } : undefined });
                }}
                aria-label="Uses"
              >
                <option value="">at will</option>
                {choices([6, 5, 4], a.uses?.recharge).map((n) => (
                  <option key={`r${n}`} value={`r${n}`}>
                    Recharge {n === 6 ? "6" : `${n}–6`}
                  </option>
                ))}
                {choices([1, 2, 3], a.uses?.perDay).map((n) => (
                  <option key={`d${n}`} value={`d${n}`}>
                    {n}/Day
                  </option>
                ))}
              </select>
            </div>
          </div>
        );
      })}
      <button type="button" className="ghost small" onClick={() => onChange([...list, { name: "", desc: "" }])}>
        + Add
      </button>
    </fieldset>
  );
}

function DamageChecks({ title, list, onChange }: { title: string; list: string[]; onChange: (l: string[]) => void }) {
  return (
    <div className="me-checks">
      <span className="me-k">{title}</span>
      {DAMAGE_TYPES.map((t) => (
        <label key={t} className={`chip ${list.includes(t) ? "on" : ""}`}>
          <input type="checkbox" checked={list.includes(t)} onChange={(e) => onChange(e.target.checked ? [...list, t] : list.filter((x) => x !== t))} />
          {t}
        </label>
      ))}
    </div>
  );
}

export function MonsterEditor({ monster, onCancel, onSaved }: { monster: Monster; onCancel: () => void; onSaved: (m: Monster) => void }) {
  const [draft, setDraft] = useState<Monster>(() => structuredClone(monster));
  const [mode, setMode] = useState<"form" | "json">("form");
  const [json, setJson] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const [skillText, setSkillText] = useState(() => skillsToText(monster.skills));
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<Monster>) => setDraft((d) => ({ ...d, ...patch }));

  const toJson = () => {
    const copy: Record<string, unknown> = { ...draft };
    delete copy.source;
    delete copy.updatedAt;
    if (!draft.id) delete copy.id;
    setJson(JSON.stringify(copy, null, 2));
    setErrors([]);
    setMode("json");
  };
  /** Back from JSON: only when it reads as a monster. */
  const fromJson = (): Monster | undefined => {
    let data: unknown;
    try {
      data = JSON.parse(json);
    } catch (err) {
      setErrors([`That isn't valid JSON: ${(err as Error).message}`]);
      return undefined;
    }
    const check = checkMonster({ ...(data as object), id: draft.id });
    if (!check.monster) {
      setErrors(check.errors);
      return undefined;
    }
    setErrors([]);
    setDraft(check.monster);
    setSkillText(skillsToText(check.monster.skills));
    return check.monster;
  };

  const submit = async () => {
    let m = draft;
    if (mode === "json") {
      const parsed = fromJson();
      if (!parsed) return;
      m = parsed;
    } else {
      const { skills, bad } = textToSkills(skillText);
      if (bad.length) {
        setErrors([`Skills: couldn't read ${bad.map((b) => `“${b}”`).join(", ")}. Write them like “Stealth +5, Perception +3”.`]);
        return;
      }
      m = { ...draft, skills, name: draft.name.trim() };
      // Drop empty actions people added and didn't fill in
      for (const { key } of ACTION_GROUPS) {
        const list = m[key]?.filter((a) => a.name.trim() || a.desc.trim());
        m = { ...m, [key]: list?.length ? list : undefined };
      }
    }
    const check = checkMonster(m);
    if (!check.monster) {
      setErrors(check.errors);
      return;
    }
    setBusy(true);
    try {
      onSaved(await saveCustom({ ...check.monster, id: m.id }));
    } catch (err) {
      setErrors([(err as Error)?.message || String(err)]);
    } finally {
      setBusy(false);
    }
  };

  const ab = draft.abilities;
  return (
    <div className="dm-page monster-editor">
      <div className="dm-page-head">
        <button type="button" className="link-btn" onClick={onCancel}>
          ← Cancel
        </button>
        <div className="segmented">
          <button type="button" className={mode === "form" ? "selected" : ""} onClick={() => mode === "json" && fromJson() && setMode("form")}>
            Form
          </button>
          <button type="button" className={mode === "json" ? "selected" : ""} onClick={() => mode === "form" && toJson()}>
            JSON
          </button>
        </div>
      </div>
      <h2>{monster.id ? `Edit ${monster.name}` : monster.name ? `New: ${monster.name}` : "New monster"}</h2>
      {mode === "json" ? (
        <textarea className="json-box tall" value={json} onChange={(e) => setJson(e.target.value)} spellCheck={false} aria-label="Monster JSON" />
      ) : (
        <div className="me-form">
          <label className="me-wide">
            Name
            <input value={draft.name} onChange={(e) => set({ name: e.target.value })} autoFocus={!draft.name} />
          </label>
          <div className="me-row">
            <label>
              Size
              <select value={draft.size} onChange={(e) => set({ size: e.target.value as Monster["size"] })}>
                {SIZES.map((s) => (
                  <option key={s} value={s}>
                    {cap(s)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Type
              <input list="monster-types" value={draft.type} onChange={(e) => set({ type: e.target.value.toLowerCase() })} />
              <datalist id="monster-types">
                {TYPES.map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
            </label>
            <label>
              CR
              <select value={draft.cr} onChange={(e) => set({ cr: Number(e.target.value) })}>
                {CRS.map((c) => (
                  <option key={c} value={c}>
                    {crLabel(c)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="me-wide">
            Alignment
            <input value={draft.alignment ?? ""} onChange={(e) => set({ alignment: e.target.value || undefined })} />
          </label>
          <div className="me-row">
            <label>
              AC
              <NumField needed value={draft.ac} onChange={(ac) => set({ ac: ac! })} />
            </label>
            <label className="me-grow">
              AC note
              <input value={draft.acNote ?? ""} placeholder="natural armor" onChange={(e) => set({ acNote: e.target.value || undefined })} />
            </label>
          </div>
          <div className="me-row">
            <label>
              HP
              <NumField needed value={draft.hp} onChange={(hp) => set({ hp: hp! })} />
            </label>
            <label className="me-grow">
              Hit dice
              <input value={draft.hitDice ?? ""} placeholder="4d8 + 4" onChange={(e) => set({ hitDice: e.target.value || undefined })} />
            </label>
            <label>
              Initiative
              <NumField placeholder="Dex" value={draft.initiative} onChange={(initiative) => set({ initiative })} />
            </label>
          </div>
          <div className="me-row">
            {(["walk", "fly", "swim", "climb", "burrow"] as const).map((k) => (
              <label key={k}>
                {cap(k)}
                <NumField value={draft.speed[k]} onChange={(n) => set({ speed: { ...draft.speed, [k]: n } })} />
              </label>
            ))}
          </div>
          <div className="me-abilities">
            {ABILITIES.map((a) => (
              <label key={a} title={ABILITY_NAMES[a]}>
                {a.toUpperCase()}
                <NumField needed value={ab[a]} onChange={(n) => set({ abilities: { ...ab, [a]: n! } })} />
                <NumField
                  placeholder="save"
                  title={`${ABILITY_NAMES[a]} save bonus, if proficient`}
                  value={draft.saves?.[a]}
                  onChange={(v) => {
                    const saves = { ...(draft.saves ?? {}) };
                    if (v === undefined) delete saves[a];
                    else saves[a] = v;
                    set({ saves });
                  }}
                />
              </label>
            ))}
          </div>
          <label className="me-wide">
            Skills
            <input value={skillText} placeholder="Stealth +5, Perception +3" onChange={(e) => setSkillText(e.target.value)} />
          </label>
          <DamageChecks title="Vulnerable" list={draft.vulnerabilities ?? []} onChange={(l) => set({ vulnerabilities: l })} />
          <DamageChecks title="Resistant" list={draft.resistances ?? []} onChange={(l) => set({ resistances: l })} />
          <label className="me-wide small">
            Resistance wording (optional)
            <input value={draft.resistanceNote ?? ""} placeholder="bludgeoning, piercing, and slashing from nonmagical attacks" onChange={(e) => set({ resistanceNote: e.target.value || undefined })} />
          </label>
          <DamageChecks title="Immune" list={draft.immunities ?? []} onChange={(l) => set({ immunities: l })} />
          <div className="me-checks">
            <span className="me-k">Condition immune</span>
            {CONDITIONS.map((c) => {
              const list = draft.conditionImmunities ?? [];
              return (
                <label key={c} className={`chip ${list.includes(c) ? "on" : ""}`}>
                  <input type="checkbox" checked={list.includes(c)} onChange={(e) => set({ conditionImmunities: e.target.checked ? [...list, c] : list.filter((x) => x !== c) })} />
                  {c}
                </label>
              );
            })}
          </div>
          <div className="me-row">
            {(["darkvision", "blindsight", "tremorsense", "truesight"] as const).map((k) => (
              <label key={k}>
                {cap(k)}
                <NumField value={draft.senses?.[k]} onChange={(n) => set({ senses: { ...(draft.senses ?? {}), [k]: n } })} />
              </label>
            ))}
          </div>
          <label className="me-wide">
            Languages
            <input value={draft.languages ?? ""} onChange={(e) => set({ languages: e.target.value || undefined })} />
          </label>
          {ACTION_GROUPS.map(({ key, title }) => (
            <ListEditor key={key} title={title} list={draft[key] ?? []} onChange={(list) => set({ [key]: list })} />
          ))}
          <label className="me-wide">
            Notes (Markdown)
            <textarea rows={3} value={draft.description ?? ""} onChange={(e) => set({ description: e.target.value || undefined })} />
          </label>
          <label className="me-wide">
            Token picture (https:// link, optional)
            <input value={draft.image ?? ""} placeholder="https://…" onChange={(e) => set({ image: e.target.value.trim() || undefined })} />
          </label>
        </div>
      )}
      {errors.length ? (
        <ul className="error-text small me-errors">
          {errors.map((e, i) => (
            <li key={i}>{e}</li>
          ))}
        </ul>
      ) : null}
      <div className="form-actions">
        <button type="button" className="ghost" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="primary" disabled={busy} onClick={() => void submit()}>
          Save monster
        </button>
      </div>
    </div>
  );
}
