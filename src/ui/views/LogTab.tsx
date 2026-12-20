import { useState } from "react";
import { useApp } from "../context";
import { useRollLog, useTick } from "../hooks";
import { clearLog, clearLogForEveryone, editCardResult, sendChat } from "../../obr/rollLog";
import { ApplyHandler, RollCardView } from "../RollCardView";
import { inOwlbear } from "../../obr/env";
import { applyToSelected, describeApplied } from "../../obr/tokens";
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
 * The table log: everyone's rolls, chat messages and shared descriptions,
 * newest first, with a message box like a VTT chat.
 */
export function LogTab({
  onFormula,
  character,
  onHealSelf,
}: {
  onFormula?: () => void;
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

  const send = async () => {
    const message = text.trim();
    if (!message) return;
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
  const shown = log.filter((c) =>
    filter === "all" ? true : filter === "chat" ? c.kind === "chat" || c.kind === "share" : filter === "secret" ? !c.kind && secret(c) : !c.kind,
  );
  const onEdit = (cardId: string) =>
    isGM
      ? (index: number, total: number) =>
          void editCardResult(player, cardId, index, total)
            .then(() => app.showToast("Result changed."))
            .catch((err) => app.showToast((err as Error)?.message || String(err), "error"))
      : undefined;

  return (
    <div className="log-tab">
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
          placeholder={`Message the table${character ? ` as ${character.name}` : ""}… (Enter to send)`}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <div className="row gap between">
          <select value={to} onChange={(e) => setTo(e.target.value as "public" | "gm")} aria-label="Who sees the message">
            <option value="public">To everyone</option>
            <option value="gm">To the GM only</option>
          </select>
          <div className="row gap">
            {onFormula ? (
              <button type="button" className="ghost small" onClick={onFormula} title="Roll a formula">
                <Icon name="d20" size={16} /> Roll
              </button>
            ) : null}
            <button type="submit" className="primary small" disabled={!text.trim()}>
              <Icon name="send" size={14} /> Send
            </button>
          </div>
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
              <button type="button" className="ghost small" onClick={() => { clearLog(player.roomId); setConfirmClear(false); }}>
                Just mine
              </button>
              {isGM ? (
                <button type="button" className="danger small" onClick={() => { void clearLogForEveryone(player); setConfirmClear(false); }}>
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
        shown.map((card) => (
          <RollCardView
            key={card.id}
            card={card}
            onApply={onApply}
            onHealSelf={onHealSelf && character?.id && card.character.id === character.id && card.player.id === player.id ? onHealSelf : undefined}
            onEdit={onEdit(card.id)}
          />
        ))
      ) : (
        <Empty>Rolls, messages and shared descriptions from everyone at the table show up here.</Empty>
      )}
    </div>
  );
}
