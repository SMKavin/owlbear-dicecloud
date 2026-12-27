import { useContext, useState } from "react";
import type { CharacterStore } from "../../sheet/store";
import type { CharacterData, DCProp } from "../../dicecloud/types";
import { childrenOf, propTitle } from "../../dicecloud/normalize";
import {
  ACTION_TYPE_LABELS,
  ACTION_TYPE_ORDER,
  effectFollowUps,
} from "../../sheet/model";
import { actionInputs, hiddenCounters } from "../../sheet/inputs";
import { activeCopies } from "../../dicecloud/effects";
import {
  activeEffectsOf,
  appliedByAction,
  backAfter,
  canOfferEnd,
  effectBlockedBecause,
  uselessBecause,
} from "../../engine/effects";
import { ActionExecutor, tagWords } from "../../engine/executor";
import { localRoller } from "../../engine/dice";
import {
  ActionScope,
  CharacterScope,
  PropView,
  compiledCalc,
  needsActionScope,
  truthyCalc,
} from "../../engine/scope";
import { attackKinds } from "../../engine/attacks";
import { EvalContext, toString } from "../../engine/expr";
import { RandomDice } from "../../engine/dice";
import { signed } from "../../engine/format";
import { type ClickKeys, useApp } from "../context";
import { OnCharacterContext, RollHints } from "../OnCharacter";
import { Collapsible, Counter, Dialog, Empty, Pips, Section } from "../components";
import { CommonActions } from "../CommonActions";
import { Cards, Controls } from "../Controls";
import { useEndBuffs } from "../DiceCloudBuff";
import { Markdown } from "../Markdown";
import { ShareButton } from "../ShareButton";
import { AddButton, RemoveButton } from "../AddDialog";

/** Advantage DiceCloud gives an attack. */
export function attackOwn(prop: DCProp): number {
  const a = prop.attackRoll;
  return (a?.advantage ? 1 : 0) - (a?.disadvantage ? 1 : 0);
}

/** Damage, save and roll children shown as a preview on an action. */
export function actionPreview(
  char: CharacterData,
  prop: DCProp,
  view: PropView = (p) => p,
) {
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
      if (
        !needsActionScope(p.condition, owned) &&
        !truthyCalc(
          p.condition,
          owned,
          new EvalContext({ dice: new RandomDice() }),
        )
      )
        continue;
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
      const node = compiledCalc(
        calc,
        probe,
        new EvalContext({ dice: new RandomDice() }),
      );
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
      const node = compiledCalc(
        p.roll,
        scope.withProp(p),
        new EvalContext({ dice: new RandomDice() }),
      );
      if (node) action.push(p.variableName, { valueNode: node });
    } catch {
      /* leave it undefined */
    }
  }

  const saves: { dc: number | string; stat: string }[] = [];
  for (const p of parts) {
    if (p.type === "damage" && p.amount) {
      const formula = formulaFor(p.amount, p);
      if (formula)
        damages.push({
          formula,
          type: p.damageType === "healing" ? "healing" : p.damageType || "",
        });
      if (p.save?.stat)
        saves.push({
          dc: p.save.dc?.value ?? "?",
          stat: shortStat(p.save.stat),
        });
    }
    if (p.type === "savingThrow" && p.stat)
      saves.push({ dc: p.dc?.value ?? "?", stat: shortStat(p.stat) });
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

function executorFor(store: CharacterStore, view: PropView = store.view) {
  return new ActionExecutor({
    char: store.char!,
    view,
    roller: localRoller,
    input: { advantage: async (a) => a, choose: async () => [] },
    characterName: "",
  });
}

export function resourceInfo(
  store: CharacterStore,
  prop: DCProp,
  view: PropView = store.view,
) {
  const exec = executorFor(store, view);
  const viewed = view(prop);
  const costs: string[] = [];
  // Worked out with the sheet's current values, so a cost like "Amount" shows what will really be spent
  for (const c of exec.resourceCosts(viewed)) {
    // Short of it: say when it comes back
    const back =
      c.available !== undefined && c.available < c.quantity
        ? backAfter(c.reset)
        : "";
    costs.push(
      `${c.quantity} ${c.label}${c.available !== undefined ? ` (${c.available} left${back ? `, ${back}` : ""})` : ""}`,
    );
  }
  for (const item of prop.resources?.itemsConsumed ?? []) {
    const q = item.quantity?.value;
    if (!q) continue;
    let linked = item.itemId ? store.prop(item.itemId) : undefined;
    let none = false;
    if (!linked && item.tag) {
      // No item picked in DiceCloud: the roll uses the only item with this tag
      const tagged = store.char!.props.filter(
        (p) =>
          p.type === "item" &&
          !p.removed &&
          !p.inactive &&
          Array.isArray(p.tags) &&
          p.tags.includes(item.tag!),
      );
      if (tagged.length === 1) linked = store.view(tagged[0]);
      none = !tagged.length;
    }
    const name = linked
      ? propTitle(linked)
      : item.itemName || tagWords(item.tag) || "ammo";
    costs.push(`${q} ${name}${linked ? ` (${linked.quantity} left)` : none ? " (none)" : ""}`);
  }
  return {
    costs,
    // Stops it: slots, Ki, a pool
    shortfall: exec.resourceShortfall(viewed),
    // Doesn't stop it (said in the log): a component or ammunition
    // "No Find Familiar Component in the inventory; needs 2 Arrows, has 1", for the row
    missing: exec
      .missingItemList(viewed)
      .map((m, i) => (i ? m.charAt(0).toLowerCase() + m.slice(1) : m))
      .join("; "),
    // And the log's fuller text, for its tooltip
    missingDetail: exec.missingItems(viewed),
  };
}

/**
 * Asks for the numbers an action needs before it's used (Lay on Hands'
 * Amount), showing what it will spend as you type.
 */
function ActionInputsDialog({
  store,
  action,
  inputs,
  onCancel,
  onConfirm,
}: {
  store: CharacterStore;
  action: DCProp;
  inputs: DCProp[];
  onCancel: () => void;
  onConfirm: (values: Record<string, number>) => void;
}) {
  const [text, setText] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      inputs.map((i) => [i._id, String(Number(i.value) || 0)]),
    ),
  );
  const values: Record<string, number> = {};
  let valid = true;
  for (const input of inputs) {
    const n = Number(text[input._id]);
    if (text[input._id] === "" || !Number.isFinite(n) || n < 0) valid = false;
    values[input._id] = Number.isFinite(n) ? Math.floor(n) : 0;
  }
  // Preview with the typed values in place
  const preview: PropView = (p) => {
    const v = store.view(p);
    if (!(p._id in values)) return v;
    const total = Number(v.total) || 0;
    return { ...v, value: values[p._id], damage: total - values[p._id] };
  };
  const { costs, shortfall } = resourceInfo(store, action, preview);
  const ok = valid && !shortfall;
  const confirm = () => ok && onConfirm(values);
  return (
    <Dialog
      title={propTitle(action)}
      onClose={onCancel}
      actions={
        <>
          <button type="button" className="ghost" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="primary"
            disabled={!ok}
            onClick={confirm}
          >
            Use
          </button>
        </>
      }
    >
      {inputs.map((input) => (
        <label key={input._id} className="input-field">
          <span>{propTitle(input)}</span>
          <input
            type="number"
            min={0}
            inputMode="numeric"
            value={text[input._id]}
            onChange={(e) =>
              setText((t) => ({ ...t, [input._id]: e.target.value }))
            }
            onKeyDown={(e) => {
              if (e.key === "Enter") confirm();
            }}
            aria-label={propTitle(input)}
          />
        </label>
      ))}
      {costs.length ? (
        <p className="muted small">Spends {costs.join(", ")}</p>
      ) : null}
      {shortfall ? <p className="error-text small">{shortfall}</p> : null}
    </Dialog>
  );
}

export function UsesPips({
  store,
  prop,
}: {
  store: CharacterStore;
  prop: DCProp;
}) {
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
    <span
      className="row gap-s"
      title={`${left} of ${total} uses left${prop.reset ? `, resets on ${prop.reset === "longRest" ? "a long rest" : prop.reset === "shortRest" ? "a short rest" : prop.reset}` : ""}`}
    >
      <Pips
        value={left}
        total={total}
        onChange={
          store.editable ? (v) => store.setUses(prop, total - v) : undefined
        }
        label={`${propTitle(prop)} uses`}
      />
    </span>
  );
}

/**
 * A counter an action spends that the sheet shows nowhere else (Arcane
 * Recovery Levels), so a use made by mistake can be given back by hand.
 */
function SpentCounter({ store, prop }: { store: CharacterStore; prop: DCProp }) {
  const value = Number(prop.value) || 0;
  const total = Number(prop.total) || 0;
  const back = backAfter(prop.reset);
  const set = store.editable
    ? (v: number) => {
        const delta = value - v;
        if (delta) store.changeAttribute(prop._id, "increment", delta, propTitle(prop));
      }
    : undefined;
  return (
    <span
      className="spent-counter"
      title={`${propTitle(prop)}: ${value} of ${total} left${back ? `, ${back}` : ""}${set ? ". Click to change" : ""}`}
    >
      <span className="muted small">{propTitle(prop)}</span>
      {total <= 10 ? (
        <Pips value={value} total={total} onChange={set} label={propTitle(prop)} />
      ) : (
        <Counter value={value} total={total} onChange={set} label={propTitle(prop)} />
      )}
      <span className="muted small">
        {value}/{total}
      </span>
    </span>
  );
}

export function ActionRow({
  store,
  prop,
  counters = true,
}: {
  store: CharacterStore;
  prop: DCProp;
  /** Show the hidden counters it spends (off where the row above already shows them) */
  counters?: boolean;
}) {
  const app = useApp();
  const char = store.char!;
  const spent = counters ? hiddenCounters(char, store.view, prop) : [];
  const { damages, saves } = actionPreview(char, prop, store.view);
  const { costs, shortfall, missing, missingDetail } = resourceInfo(store, prop);
  const inputs = store.editable ? actionInputs(char, store.view, prop) : [];
  const [asking, setAsking] = useState<ClickKeys | null>(null);
  const attack =
    prop.attackRoll?.calculation || prop.attackRoll?.parseNode
      ? Number(prop.attackRoll?.value)
      : undefined;
  const noUses = !!prop.uses && Number(prop.usesLeft) <= 0;
  // Its effect is on the character now (Rage while raging)
  const active = activeEffectsOf(char, store.view, prop, store.isApplying);
  // Using it would change nothing: the effect is active already, would end at
  // once (Arcane Recovery with no levels left), or what it restores is full
  const useless = uselessBecause(char, store.view, prop, store.isApplying);
  // With inputs, the dialog can fix a shortfall (a smaller Amount), so let it open
  const blocked = noUses || !!useless || (!!shortfall && !inputs.length);
  const summary = prop.summary?.value || prop.summary?.text;
  const description = prop.description?.value || prop.description?.text;

  const run = (keys?: ClickKeys) => void app.roll(store, { kind: "action", propId: prop._id }, keys);
  const use = (e: React.MouseEvent) => {
    const mods = {
      shiftKey: e.shiftKey,
      ctrlKey: e.ctrlKey,
      metaKey: e.metaKey,
      altKey: e.altKey,
    };
    if (inputs.length) setAsking(mods);
    else run(mods);
  };
  const confirmInputs = (values: Record<string, number>) => {
    for (const input of inputs) {
      if (values[input._id] !== (Number(input.value) || 0))
        store.setAttributeValue(input._id, values[input._id]);
    }
    const mods = asking ?? undefined;
    setAsking(null);
    run(mods);
  };

  return (
    <>
      <Collapsible
        className="action-row"
        header={
          <div
            className="action-head"
            style={prop.color ? { borderLeftColor: prop.color } : undefined}
          >
            <div className="action-text">
              <span className="action-name">
                {propTitle(prop)}
                {active.length ? (
                  <span
                    className="active-chip"
                    title={`${active.map((e) => propTitle(e)).join(", ")} is on your character now`}
                  >
                    Active
                  </span>
                ) : null}
              </span>
              <span className="action-meta">
                {damages.map((d, i) => (
                  <span
                    key={i}
                    className={`dmg-chip ${d.type === "healing" ? "heal" : ""}`}
                  >
                    {d.formula} {d.type}
                  </span>
                ))}
                {saves.map((s, i) => (
                  <span key={`s${i}`} className="dc-chip">
                    DC {s.dc} {s.stat}
                  </span>
                ))}
                {inputs.map((input) => (
                  <span
                    key={input._id}
                    className="input-chip"
                    title="Asked for when you use it"
                  >
                    {propTitle(input)}: {Number(input.value) || 0}
                  </span>
                ))}
                {costs.length ? (
                  <span className="muted small">{costs.join(", ")}</span>
                ) : null}
                {useless && !active.length && !noUses ? (
                  <span className="blocked-reason small">{useless}</span>
                ) : null}
                {missing ? (
                  <span className="missing-items small" title={missingDetail}>
                    {missing}: it can still be used
                  </span>
                ) : null}
              </span>
              {spent.length ? (
                <span className="spent-counters">
                  {spent.map((c) => (
                    <SpentCounter key={c._id} store={store} prop={c} />
                  ))}
                </span>
              ) : null}
              <Controls store={store} of={prop} />
            </div>
            <div className="action-controls">
              {attack !== undefined ? <RollHints kind="attack" attack={attackKinds(store.char!, prop)} own={attackOwn(prop)} /> : null}
              <UsesPips store={store} prop={prop} />
              <button
                type="button"
                className={`use-btn ${attack !== undefined && Number.isFinite(attack) ? "attack" : ""}`}
                onClick={use}
                disabled={blocked}
                title={
                  blocked
                    ? noUses
                      ? "No uses left"
                      : (useless ?? shortfall)
                    : attack !== undefined
                      ? "Attack (shift: advantage, ctrl: disadvantage)"
                      : "Use"
                }
              >
                {attack !== undefined && Number.isFinite(attack)
                  ? signed(attack)
                  : "Use"}
              </button>
            </div>
          </div>
        }
      >
        {summary || description ? (
          <>
            {summary ? <Markdown text={summary} /> : null}
            {description && description !== summary ? (
              <Markdown text={description} className="muted-md" />
            ) : null}
          </>
        ) : null}
        {shortfall ? <p className="error-text small">{shortfall}</p> : null}
        <Cards of={prop} />
        <div className="row-tools">
          <ShareButton store={store} prop={prop} />
          <RemoveButton store={store} prop={prop} />
        </div>
      </Collapsible>
      {/* Outside the row's body, which only renders while it's expanded */}
      {asking ? (
        <ActionInputsDialog
          store={store}
          action={prop}
          inputs={inputs}
          onCancel={() => setAsking(null)}
          onConfirm={confirmInputs}
        />
      ) : null}
    </>
  );
}

/**
 * An effect on the character and the choices it brings (Arcane Recovery's
 * "Recover Level N Spell Slot"), with a way to end it.
 */
function EffectGroup({
  store,
  buff,
  actions,
  underSource,
}: {
  store: CharacterStore;
  buff: DCProp;
  actions: DCProp[];
  /** Shown under the action that applied it, whose row shows the counters */
  underSource: boolean;
}) {
  const char = store.char!;
  const endThem = useEndBuffs(store, useContext(OnCharacterContext));
  const name = propTitle(buff);
  const copies = activeCopies(char, buff);
  const count = Math.max(copies.length, 1);
  // Nothing in it can be used now: its end condition is met but DiceCloud
  // hasn't removed it, or every choice is blocked
  const stuck = effectBlockedBecause(char, store.view, buff);
  // An effect an action applied can always be ended (used by mistake, say):
  // give the use back and the action applies it again
  const endable =
    store.canWrite &&
    (underSource || appliedByAction(char, store.view, buff) || canOfferEnd(buff, count, stuck));
  return (
    <div className="follow-ups">
      <div className="follow-ups-head">
        <span>
          {name} is active
          {count > 1 ? ` (${count} copies)` : ""}
        </span>
        <span className="row gap-s">
          {store.canWrite && count > 1 && !stuck ? (
            <button
              type="button"
              className="ghost small-btn"
              title="Keep one copy of this effect and remove the others"
              onClick={() => void endThem(store.extraCopies(buff), `The extra copies of ${name} are gone.`, "They're back.")}
            >
              Remove extra
            </button>
          ) : null}
          {endable ? (
            <button
              type="button"
              className="ghost small-btn"
              title={`End ${name}${count > 1 ? " (every copy)" : ""}`}
              onClick={() => void endThem(copies.length ? copies : [buff], `${name} is over.`, `${name} is back.`)}
            >
              End
            </button>
          ) : null}
        </span>
      </div>
      {stuck ? (
        <p className="blocked-reason small">
          {stuck}. Nothing here can be used right now.
        </p>
      ) : null}
      {actions.map((ev) => (
        <ActionRow key={ev._id} store={store} prop={ev} counters={!underSource} />
      ))}
    </div>
  );
}

export function ActionsTab({ store }: { store: CharacterStore }) {
  const sheet = store.sheet!;
  const char = store.char!;
  const types = [
    ...ACTION_TYPE_ORDER,
    ...Object.keys(sheet.actions).filter(
      (t) => !(ACTION_TYPE_ORDER as readonly string[]).includes(t),
    ),
  ];
  const groups = types.filter((t) => sheet.actions[t]?.length);
  const { bySource, unplaced } = effectFollowUps(
    char,
    sheet,
    sheet.effectEvents,
  );
  if (!groups.length && !unplaced.length) {
    return (
      <div className="actions-tab">
        {store.editable ? (
          <div className="tab-toolbar">
            <AddButton store={store} kind="action" label="Add action" />
          </div>
        ) : null}
        <Empty>
          This character has no actions. Weapons and abilities with actions in
          DiceCloud show up here.
        </Empty>
        <CommonActions store={store} />
      </div>
    );
  }
  const followUps = (actionId: string) =>
    (bySource.get(actionId) ?? []).map((entry) => (
      <EffectGroup
        key={entry.buff._id}
        store={store}
        buff={entry.buff}
        actions={entry.actions}
        underSource
      />
    ));
  return (
    <div className="actions-tab">
      <div className="row actions-toolbar">
        <p className="hint">
          Click the button to roll. Shift-click for advantage, ctrl-click for
          disadvantage.
        </p>
        <AddButton store={store} kind="action" label="Add action" />
      </div>
      {unplaced.length ? (
        <Section title="Active effects">
          {unplaced.map(({ buff, actions }) => (
            <EffectGroup
              key={buff._id}
              store={store}
              buff={buff}
              actions={actions}
              underSource={false}
            />
          ))}
        </Section>
      ) : null}
      {groups.map((t) => (
        <Section key={t} title={ACTION_TYPE_LABELS[t] ?? t}>
          {sheet.actions[t].map((a) => (
            <div key={a._id}>
              <ActionRow store={store} prop={a} />
              {followUps(a._id)}
            </div>
          ))}
        </Section>
      ))}
      <CommonActions store={store} />
    </div>
  );
}
