import { useEffect, useRef, useState } from "react";
import type { CharacterStore } from "../../sheet/store";
import type { Visibility } from "../../engine/rollCard";
import { type ClickKeys, useApp } from "../context";
import { useRollLog, useTick } from "../hooks";
import { clearLog, clearLogForEveryone, editCardResult, publishCard, sendChat } from "../../obr/rollLog";
import { ApplyHandler, RollCardView } from "../RollCardView";
import { inOwlbear } from "../../obr/env";
import { applyToSelected, describeApplied } from "../../obr/tokens";
import { formulaCard } from "../../dm/rolls";
import { ROLL_SHARE_LABEL, RollShare, cardSharing, loadDmSettings } from "../../dm/tokens";
import { useDmSettings } from "../dm/hooks";
import { QUICK_DICE, chatRoll, playerDiceCard, readableFormula } from "../logRoll";
import { Empty } from "../components";
import { Icon } from "../Icon";

/** The GM can deal a roll's damage straight to the selected tokens. */
export function gmApplyHandler(app: ReturnType<typeof useApp>): ApplyHandler | undefined {
  if (!inOwlbear || app.player.role !== "GM") return undefined;
  return (amount, kind, label, damageType) => {
    applyToSelected(amount, kind, damageType)
      .then((results) => {
        const verb = kind === "healing" ? `Healed ${amount}` : `${amount} damage`;
        app.showToast(`${label}: ${verb}. ${describeApplied(results)}`);
      })
      .catch((err) => app.showToast((err as Error)?.message || String(err), "error"));
  };
}

/**
 * Roll a formula from the log: as the open character (its values work, and
 * 3D dice), as the DM (shared the way the DM's rolls are), or as the player.
 * False when it couldn't be rolled (the reason is shown).
 */
async function rollFromLog(app: ReturnType<typeof useApp>, store: CharacterStore | undefined, formula: string, e?: ClickKeys): Promise<boolean> {
  const f = formula.trim();
  if (!f) return false;
  const unreadable = () => {
    app.showToast(`Couldn't roll “${f}”. Try something like 2d6 + 3${store ? " or 1d20 + dexterity.modifier" : " or 1d20"}.`, "error");
    return false;
  };
  if (store?.sheet) {
    if (!readableFormula(f)) return unreadable();
    const card = await app.roll(store, { kind: "formula", formula: f }, e);
    return !!card;
  }
  try {
    if (app.player.role === "GM") {
      const { rollVisibility } = await loadDmSettings();
      const card = formulaCard({ inst: { id: "dm", name: "DM" }, player: app.player, ...cardSharing(rollVisibility) }, f);
      if (!card) return unreadable();
      await publishCard(card, app.player);
      return true;
    }
    const card = playerDiceCard(app.player, f, app.visibility);
    if (!card) return unreadable();
    await publishCard(card, app.player);
    return true;
  } catch (err) {
    app.showToast(`Couldn't roll: ${(err as Error)?.message || err}`, "error");
    return false;
  }
}

const PLAYER_SHARE: Record<Visibility, string> = {
  public: "Everyone sees",
  gm: "GM only",
  blind: "GM only, secret",
  self: "Only me",
};

/** The turn order's choices, said shortly enough to sit beside the dice. */
const DM_SHARE: Record<RollShare, string> = {
  self: "Only me",
  hidden: "Players see I rolled",
  total: "Players see totals",
  dice: "Players see dice",
  public: "Everyone sees all",
};

/** Cards drawn at first, and more each time the end of the list comes into view: a long log is a lot to draw. */
const LOG_PAGE = 30;

/** How much of a list to draw, and what to put at its end to draw more. */
function useMore(length: number, list: string) {
  const [limit, setLimit] = useState(LOG_PAGE);
  const end = useRef<HTMLButtonElement>(null);
  const more = length > limit;
  useEffect(() => setLimit(LOG_PAGE), [list]);
  useEffect(() => {
    const el = end.current;
    if (!more || !el || typeof IntersectionObserver !== "function") return;
    const watcher = new IntersectionObserver((seen) => {
      if (seen.some((s) => s.isIntersecting)) setLimit((n) => n + LOG_PAGE);
    });
    watcher.observe(el);
    return () => watcher.disconnect();
  }, [more, limit]);
  const button = more ? (
    <button ref={end} type="button" className="ghost show-more" onClick={() => setLimit((n) => n + LOG_PAGE)}>
      Show {length - limit} older
    </button>
  ) : null;
  return { limit, button };
}

/** Who sees the GM's rolls: the same choice as in the turn order. */
function DmShareSelect() {
  const [settings, save] = useDmSettings();
  return (
    <select
      value={settings.rollVisibility}
      onChange={(e) => save({ ...settings, rollVisibility: e.target.value as RollShare })}
      aria-label="Who sees your rolls"
      title="Who sees your rolls (here, in the turn order and for monsters), and how much of them"
    >
      {(Object.keys(DM_SHARE) as RollShare[]).map((k) => (
        <option key={k} value={k} title={ROLL_SHARE_LABEL[k]}>
          {DM_SHARE[k]}
        </option>
      ))}
    </select>
  );
}

/** Dice from the log: type a formula, or pick one of the quick dice. */
function LogRoll({ store }: { store?: CharacterStore }) {
  const app = useApp();
  const [formula, setFormula] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const asCharacter = !!store?.sheet;
  const asDm = !asCharacter && app.player.role === "GM";

  const go = async (f: string, e?: ClickKeys, typed?: boolean) => {
    if (!f.trim() || busy) return;
    setBusy(true);
    try {
      const ok = await rollFromLog(app, store, f, e);
      if (ok && typed) setFormula("");
    } finally {
      setBusy(false);
      input.current?.focus();
    }
  };

  return (
    <div className="log-roll">
      <form
        className="log-roll-row"
        onSubmit={(e) => {
          e.preventDefault();
          void go(formula, undefined, true);
        }}
      >
        <Icon name="d20" size={16} />
        <input
          ref={input}
          value={formula}
          onChange={(e) => setFormula(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void go(formula, e, true);
            }
          }}
          placeholder={asCharacter ? "Roll: 1d20+5, 2d6 + strength.modifier…" : "Roll: 1d20+5, 8d6, 4d6kh3…"}
          aria-label="Roll dice"
          title={
            asCharacter
              ? `Rolls as ${store!.sheet!.name}: DiceCloud formulas, so your character's values work (like dexterity.modifier). Shift: advantage, Ctrl: disadvantage.`
              : asDm
                ? "Rolls as the DM"
                : "Rolls under your name (open your character to roll with its values)"
          }
        />
        <button type="submit" className="primary small" disabled={!formula.trim() || busy}>
          Roll
        </button>
      </form>
      <div className="log-roll-row">
        <span className="log-dice" role="group" aria-label="Quick dice">
          {QUICK_DICE.map((n) => (
            <button key={n} type="button" className="ghost small" onClick={(e) => void go(`1d${n}`, e)} title={`Roll a d${n}`} disabled={busy}>
              d{n}
            </button>
          ))}
        </span>
        {asDm ? (
          <DmShareSelect />
        ) : (
          <select
            value={app.visibility}
            onChange={(e) => app.setVisibility(e.target.value as Visibility)}
            aria-label="Who sees your rolls"
            title="Who sees your rolls (here and on your sheet). Secret: the GM rolls your secret checks for you."
          >
            {(Object.keys(PLAYER_SHARE) as Visibility[]).map((v) => (
              <option key={v} value={v}>
                {PLAYER_SHARE[v]}
              </option>
            ))}
          </select>
        )}
      </div>
    </div>
  );
}

/**
 * The table log: everyone's rolls, chat messages and shared descriptions,
 * newest first, with a roll box and a message box like a VTT chat.
 */
export function LogTab({
  store,
  character,
  onHealSelf,
}: {
  /** The player's own open character, to roll as. */
  store?: CharacterStore;
  /** Who the player speaks as: their open character, if any. */
  character?: { id?: string; name: string; color?: string };
  /** Heal the open character with one of its own healing rolls. */
  onHealSelf?: (amount: number) => void;
}) {
  const app = useApp();
  const { player } = app;
  const log = useRollLog(player.roomId);
  const [text, setText] = useState("");
  const [to, setTo] = useState<"public" | "gm">("public");
  const [confirmClear, setConfirmClear] = useState(false);
  const [filter, setFilter] = useState<"all" | "rolls" | "chat" | "secret">("all");
  useTick(30_000);

  const onApply = gmApplyHandler(app);

  const send = async (e?: ClickKeys) => {
    const message = text.trim();
    if (!message) return;
    // "/r 2d6" rolls instead
    const formula = chatRoll(message);
    if (formula) {
      if (await rollFromLog(app, store, formula, e)) setText("");
      return;
    }
    setText("");
    try {
      await sendChat(message, { player, character, visibility: to });
    } catch (err) {
      app.showToast(`Couldn't send the message: ${(err as Error)?.message || err}`, "error");
      setText(message);
    }
  };

  const isGM = player.role === "GM";
  // The GM's history of what players didn't see in full: their secret and partial rolls, and rolls sent to the GM
  const secret = (c: (typeof log)[number]) => c.visibility !== "public" || !!c.reveal;
  const shown = log.filter((c) => (filter === "all" ? true : filter === "chat" ? c.kind === "chat" || c.kind === "share" : filter === "secret" ? !c.kind && secret(c) : !c.kind));
  const older = useMore(shown.length, filter);
  const onEdit = (cardId: string) =>
    isGM
      ? (index: number, total: number) =>
          void editCardResult(player, cardId, index, total)
            .then(() => app.showToast("Result changed."))
            .catch((err) => app.showToast((err as Error)?.message || String(err), "error"))
      : undefined;

  return (
    <div className="log-tab">
      <LogRoll store={store} />
      <form
        className="chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <textarea
          rows={2}
          value={text}
          maxLength={2000}
          aria-label="Message the table"
          placeholder={`Message the table${character ? ` as ${character.name}` : ""}… (Enter to send, /r 2d6 to roll)`}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send(e);
            }
          }}
        />
        <div className="row gap between">
          <select value={to} onChange={(e) => setTo(e.target.value as "public" | "gm")} aria-label="Who sees the message">
            <option value="public">To everyone</option>
            <option value="gm">To the GM only</option>
          </select>
          <button type="submit" className="primary small" disabled={!text.trim()}>
            <Icon name="send" size={14} /> {chatRoll(text) ? "Roll" : "Send"}
          </button>
        </div>
      </form>

      <div className="row gap between log-tools">
        <div className="segmented" role="group" aria-label="Show">
          {(isGM ? (["all", "rolls", "secret", "chat"] as const) : (["all", "rolls", "chat"] as const)).map((f) => (
            <button type="button" key={f} className={filter === f ? "selected" : ""} onClick={() => setFilter(f)} title={f === "secret" ? "Rolls players didn't see in full" : undefined}>
              {f === "all" ? "All" : f === "rolls" ? "Rolls" : f === "secret" ? "Secret" : "Chat"}
            </button>
          ))}
        </div>
        {log.length ? (
          confirmClear ? (
            <span className="row gap">
              <button
                type="button"
                className="ghost small"
                onClick={() => {
                  clearLog(player.roomId);
                  setConfirmClear(false);
                }}
              >
                Just mine
              </button>
              {isGM ? (
                <button
                  type="button"
                  className="danger small"
                  onClick={() => {
                    void clearLogForEveryone(player);
                    setConfirmClear(false);
                  }}
                >
                  Everyone's
                </button>
              ) : null}
              <button type="button" className="ghost small" onClick={() => setConfirmClear(false)}>
                Cancel
              </button>
            </span>
          ) : (
            <button type="button" className="ghost small" onClick={() => setConfirmClear(true)}>
              Clear log
            </button>
          )
        ) : null}
      </div>

      {shown.length ? (
        <>
          {shown.slice(0, older.limit).map((card) => (
            <RollCardView
              key={card.id}
              card={card}
              onApply={onApply}
              onHealSelf={onHealSelf && character?.id && card.character.id === character.id && card.player.id === player.id ? onHealSelf : undefined}
              onEdit={onEdit(card.id)}
            />
          ))}
          {older.button}
        </>
      ) : (
        <Empty>Rolls, messages and shared descriptions from everyone at the table show up here.</Empty>
      )}
    </div>
  );
}
