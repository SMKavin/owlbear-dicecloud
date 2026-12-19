import type { CharacterStore } from "../../sheet/store";
import type { CharacterData, DCProp } from "../../dicecloud/types";
import { childrenOf, propTitle } from "../../dicecloud/normalize";
import { ACTION_TYPE_LABELS, ACTION_TYPE_ORDER } from "../../sheet/model";
import { ActionExecutor } from "../../engine/executor";
import { localRoller } from "../../engine/dice";
import { ActionScope, CharacterScope, PropView, compiledCalc, needsActionScope, truthyCalc } from "../../engine/scope";
import { EvalContext, toString } from "../../engine/expr";
import { RandomDice } from "../../engine/dice";
import { signed } from "../../engine/format";
import { useApp } from "../context";
import { Collapsible, Empty, Pips, Section } from "../components";
import { Markdown } from "../Markdown";
import { ShareButton } from "../ShareButton";

/** Damage, save and roll children shown as a preview on an action. */
export function actionPreview(char: CharacterData, prop: DCProp, view: PropView = (p) => p) {
  const damages: { formula: string; type: string }[] = [];
  // Spells scale with the slot they're cast with: preview at the spell's own level
  const action = new ActionScope();
  if (prop.type === "spell") {
    action.push("slotLevel", { value: prop.level ?? 0 });
    action.push("~slotLevel", { value: prop.level ?? 0 });
  }
  const scope = new CharacterScope(char, view, action);

  // Children of this action, not of actions nested inside it
  const parts: DCProp[] = [];
  const stack = [...childrenOf(char, prop._id)];
  let guard = 0;
  while (stack.length && guard++ < 200) {
    const p = stack.shift()!;
    if (p.type === "action" || p.type === "spell") continue;
    // Skip "if" branches that can't apply to this character (e.g. another class's feature)
    if (p.type === "branch" && p.branchType === "if" && p.condition) {
      const owned = scope.withProp(p);
      if (!needsActionScope(p.condition, owned) && !truthyCalc(p.condition, owned, new EvalContext({ dice: new RandomDice() }))) continue;
    }
    parts.push(p);
    stack.unshift(...childrenOf(char, p._id));
  }

  /** The formula as it will roll, or DiceCloud's text if it needs things only known mid-action. */
  const formulaFor = (calc: DCProp["amount"], owner: DCProp): string => {
    if (!calc) return "";
    const owned = scope.withProp(owner);
    const missing: string[] = [];
    const probe: CharacterScope = Object.create(owned);
    probe.get = (name: string) => {
      const value = owned.get(name);
      if (value === undefined) missing.push(name);
      return value;
    };
    try {
      const node = compiledCalc(calc, probe, new EvalContext({ dice: new RandomDice() }));
      if (node && !missing.length) return toString(node);
    } catch {
      /* fall back to the stored formula */
    }
    return String(calc.value ?? calc.calculation ?? "");
  };

  // Roll properties set variables (e.g. sacredFlameDamage) that later damage uses
  for (const p of parts) {
    if (p.type !== "roll" || !p.variableName || !p.roll) continue;
    try {
      const node = compiledCalc(p.roll, scope.withProp(p), new EvalContext({ dice: new RandomDice() }));
      if (node) action.push(p.variableName, { valueNode: node });
    } catch {
      /* leave it undefined */
    }
  }

  const saves: { dc: number | string; stat: string }[] = [];
  for (const p of parts) {
    if (p.type === "damage" && p.amount) {
      const formula = formulaFor(p.amount, p);
      if (formula) damages.push({ formula, type: p.damageType === "healing" ? "healing" : p.damageType || "" });
      if (p.save?.stat) saves.push({ dc: p.save.dc?.value ?? "?", stat: shortStat(p.save.stat) });
    }
    if (p.type === "savingThrow" && p.stat) saves.push({ dc: p.dc?.value ?? "?", stat: shortStat(p.stat) });
  }
  return { damages: damages.slice(0, 4), saves: saves.slice(0, 2) };
}

function shortStat(variableName: string): string {
  const base = variableName.replace(/Save$/i, "").toLowerCase();
  const map: Record<string, string> = {
    strength: "STR",
    dexterity: "DEX",
    constitution: "CON",
    intelligence: "INT",
    wisdom: "WIS",
    charisma: "CHA",
  };
  return map[base] ?? variableName;
}

export function resourceInfo(store: CharacterStore, prop: DCProp) {
  const costs: string[] = [];
  for (const att of prop.resources?.attributesConsumed ?? []) {
    const q = att.quantity?.value;
    if (!q) continue;
    const name = att.statName || att.variableName || "resource";
    costs.push(`${q} ${name}`);
  }
  for (const item of prop.resources?.itemsConsumed ?? []) {
    const q = item.quantity?.value;
    if (!q) continue;
    let linked = item.itemId ? store.prop(item.itemId) : undefined;
    if (!linked && item.tag) {
      // No item picked in DiceCloud: the roll uses the only item with this tag
      const tagged = store.char!.props.filter(
        (p) => p.type === "item" && !p.removed && !p.inactive && Array.isArray(p.tags) && p.tags.includes(item.tag!),
      );
      if (tagged.length === 1) linked = store.view(tagged[0]);
    }
    const name = linked ? propTitle(linked) : item.itemName || item.tag || "ammo";
    costs.push(`${q} ${name}${linked ? ` (${linked.quantity} left)` : ""}`);
  }
  const exec = new ActionExecutor({
    char: store.char!,
    view: store.view,
    roller: localRoller,
    input: { advantage: async (a) => a, choose: async () => [] },
    characterName: "",
  });
  return { costs, shortfall: exec.resourceShortfall(store.view(prop)) };
}

export function UsesPips({ store, prop }: { store: CharacterStore; prop: DCProp }) {
  const total = Number(prop.uses?.value);
  if (!prop.uses || !Number.isFinite(total) || total <= 0) return null;
  const left = Math.max(0, Number(prop.usesLeft ?? total));
  if (total > 10) {
    return (
      <span className="muted small">
        {left}/{total} uses
      </span>
    );
  }
  return (
    <span className="row gap-s" title={`${left} of ${total} uses left${prop.reset ? `, resets on ${prop.reset === "longRest" ? "a long rest" : prop.reset === "shortRest" ? "a short rest" : prop.reset}` : ""}`}>
      <Pips value={left} total={total} onChange={store.editable ? (v) => store.setUses(prop, total - v) : undefined} label={`${propTitle(prop)} uses`} />
    </span>
  );
}

export function ActionRow({ store, prop }: { store: CharacterStore; prop: DCProp }) {
  const app = useApp();
  const char = store.char!;
  const { damages, saves } = actionPreview(char, prop, store.view);
  const { costs, shortfall } = resourceInfo(store, prop);
  const attack = prop.attackRoll?.calculation || prop.attackRoll?.parseNode ? Number(prop.attackRoll?.value) : undefined;
  const noUses = !!prop.uses && Number(prop.usesLeft) <= 0;
  const blocked = noUses || !!shortfall;
  const summary = prop.summary?.value || prop.summary?.text;
  const description = prop.description?.value || prop.description?.text;

  const use = (e: React.MouseEvent) =>
    void app.roll(
      store,
      {
        title: propTitle(prop),
        subtitle: ACTION_TYPE_LABELS[prop.actionType]?.replace(/s$/, "") ?? undefined,
        run: async (exec) => exec.useAction(prop),
      },
      e,
    );

  return (
    <Collapsible
      className="action-row"
      header={
        <div className="action-head" style={prop.color ? { borderLeftColor: prop.color } : undefined}>
          <div className="action-text">
            <span className="action-name">{propTitle(prop)}</span>
            <span className="action-meta">
              {damages.map((d, i) => (
                <span key={i} className={`dmg-chip ${d.type === "healing" ? "heal" : ""}`}>
                  {d.formula} {d.type}
                </span>
              ))}
              {saves.map((s, i) => (
                <span key={`s${i}`} className="dc-chip">
                  DC {s.dc} {s.stat}
                </span>
              ))}
              {costs.length ? <span className="muted small">{costs.join(", ")}</span> : null}
            </span>
          </div>
          <div className="action-controls">
            <UsesPips store={store} prop={prop} />
            <button
              type="button"
              className={`use-btn ${attack !== undefined && Number.isFinite(attack) ? "attack" : ""}`}
              onClick={use}
              disabled={blocked}
              title={blocked ? (noUses ? "No uses left" : shortfall) : attack !== undefined ? "Attack (shift: advantage, ctrl: disadvantage)" : "Use"}
            >
              {attack !== undefined && Number.isFinite(attack) ? signed(attack) : "Use"}
            </button>
          </div>
        </div>
      }
    >
      {summary || description ? (
        <>
          {summary ? <Markdown text={summary} /> : null}
          {description && description !== summary ? <Markdown text={description} className="muted-md" /> : null}
        </>
      ) : null}
      {shortfall ? <p className="error-text small">{shortfall}</p> : null}
      <ShareButton store={store} prop={prop} />
    </Collapsible>
  );
}

export function ActionsTab({ store }: { store: CharacterStore }) {
  const sheet = store.sheet!;
  const types = [...ACTION_TYPE_ORDER, ...Object.keys(sheet.actions).filter((t) => !(ACTION_TYPE_ORDER as readonly string[]).includes(t))];
  const groups = types.filter((t) => sheet.actions[t]?.length);
  if (!groups.length) return <Empty>This character has no actions. Weapons and abilities with actions in DiceCloud show up here.</Empty>;
  return (
    <div className="actions-tab">
      <p className="hint">Click the button to roll. Shift-click for advantage, ctrl-click for disadvantage.</p>
      {groups.map((t) => (
        <Section key={t} title={ACTION_TYPE_LABELS[t] ?? t}>
          {sheet.actions[t].map((a) => (
            <ActionRow key={a._id} store={store} prop={a} />
          ))}
        </Section>
      ))}
    </div>
  );
}
