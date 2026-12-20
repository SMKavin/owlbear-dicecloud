import type { RollCard, RollEntry } from "../engine/rollCard";
import { Breakdown, Markdown } from "./Markdown";
import { Icon } from "./Icon";

function timeAgo(time: number): string {
  const s = Math.round((Date.now() - time) / 1000);
  if (s < 10) return "just now";
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return new Date(time).toLocaleDateString();
}

export type ApplyHandler = (amount: number, kind: "damage" | "healing", label: string) => void;

function numericTotal(entry: RollEntry): number | undefined {
  const n = typeof entry.total === "number" ? entry.total : Number(entry.total);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

/**
 * Buttons to use a roll's total: the GM deals damage to (or heals) the
 * selected tokens; a player can take their own healing roll themselves.
 */
function ApplyButtons({ entry, onApply, onHealSelf }: { entry: RollEntry; onApply?: ApplyHandler; onHealSelf?: (amount: number) => void }) {
  const n = numericTotal(entry);
  // Already applied to the roller's sheet (Second Wind and the like)
  if (n === undefined || n === 0 || entry.appliedToSelf) return null;
  const label = entry.label || (entry.kind === "healing" ? "Healing" : "Damage");
  if (entry.kind === "healing") {
    if (!onApply && !onHealSelf) return null;
    return (
      <div className="apply-row">
        {onApply ? (
          <button type="button" className="apply-btn" title="Heal the selected tokens" onClick={() => onApply(n, "healing", label)}>
            Heal selected
          </button>
        ) : null}
        {onHealSelf ? (
          <button type="button" className="apply-btn" title="You were the target: heal your character" onClick={() => onHealSelf(n)}>
            Heal me
          </button>
        ) : null}
      </div>
    );
  }
  if (!onApply) return null;
  return (
    <div className="apply-row">
      <button type="button" className="apply-btn" title="Deal this damage to the selected tokens" onClick={() => onApply(n, "damage", label)}>
        Apply to selected
      </button>
      <button type="button" className="apply-btn" title="Half damage (resistance or a successful save)" onClick={() => onApply(Math.floor(n / 2), "damage", `${label} (half)`)}>
        ½
      </button>
      <button type="button" className="apply-btn" title="Double damage (vulnerability)" onClick={() => onApply(n * 2, "damage", `${label} (double)`)}>
        ×2
      </button>
    </div>
  );
}

function EntryView({ entry, onApply, onHealSelf }: { entry: RollEntry; onApply?: ApplyHandler; onHealSelf?: (amount: number) => void }) {
  const total = entry.total;
  switch (entry.kind) {
    case "attack":
    case "check":
    case "save": {
      const cls = entry.crit ? "crit" : entry.fumble ? "fumble" : "";
      return (
        <div className={`entry entry-roll ${cls}`}>
          <div className="entry-main">
            <span className="entry-label">
              {entry.label || (entry.kind === "attack" ? "To Hit" : entry.kind === "save" ? "Save" : "Check")}
              {entry.advantage === 1 && entry.label !== "Advantage" ? <span className="adv-badge">ADV</span> : null}
              {entry.advantage === -1 && entry.label !== "Disadvantage" ? <span className="adv-badge dis">DIS</span> : null}
              {entry.dc !== undefined ? <span className="muted"> vs DC {entry.dc}</span> : null}
            </span>
            <span className="entry-total">{total}</span>
          </div>
          <div className="entry-detail">
            <Breakdown text={entry.breakdown} />
          </div>
        </div>
      );
    }
    case "damage":
    case "healing":
      return (
        <div className={`entry entry-roll ${entry.kind} ${entry.crit ? "crit" : ""}`}>
          <div className="entry-main">
            <span className="entry-label">
              {entry.label}
              {entry.damageType ? <span className="dmg-type"> {entry.damageType}</span> : null}
            </span>
            <span className="entry-total">{total}</span>
          </div>
          {entry.breakdown ? (
            <div className="entry-detail">
              <Breakdown text={entry.breakdown} />
            </div>
          ) : null}
          {entry.dc !== undefined || entry.saveNote ? (
            <div className="entry-note">
              {entry.dc !== undefined ? `DC ${entry.dc} ${entry.stat ?? ""} save` : ""}
              {entry.saveNote ? `${entry.dc !== undefined ? ", " : ""}${entry.saveNote}` : ""}
            </div>
          ) : null}
          {entry.text ? <div className="entry-note">{entry.text}</div> : null}
          {onApply || onHealSelf ? <ApplyButtons entry={entry} onApply={onApply} onHealSelf={onHealSelf} /> : null}
        </div>
      );
    case "roll":
      return (
        <div className="entry entry-roll">
          <div className="entry-main">
            <span className="entry-label">{entry.label}</span>
            <span className="entry-total">{total}</span>
          </div>
          {entry.breakdown ? (
            <div className="entry-detail">
              <Breakdown text={entry.breakdown} />
            </div>
          ) : null}
        </div>
      );
    case "dc":
      return (
        <div className="entry entry-dc">
          <span className="entry-label">{entry.label || `${entry.stat} save`}</span>
          <span className="dc-badge">DC {entry.dc}</span>
        </div>
      );
    case "resource":
      return (
        <div className="entry entry-resource">
          <span className="entry-label">{entry.label}</span>
          <span>
            {entry.breakdown ? <Breakdown text={entry.breakdown} /> : null} {entry.text ?? (entry.total !== undefined ? entry.total : "")}
          </span>
        </div>
      );
    case "branch":
      return <div className="entry entry-branch">{entry.label}</div>;
    case "warning":
      return (
        <div className="entry entry-warning" role="note">
          {entry.label ? <b>{entry.label}: </b> : null}
          {entry.text}
        </div>
      );
    case "error":
      return (
        <div className="entry entry-error">
          {entry.label ? <b>{entry.label}: </b> : null}
          {entry.text}
        </div>
      );
    case "info":
      return (
        <div className="entry entry-info">
          {entry.label ? <div className="entry-label">{entry.label}</div> : null}
          {entry.text ? <Markdown text={entry.text} className="small" /> : null}
        </div>
      );
    case "note":
    default:
      return (
        <div className="entry entry-note-block">
          {entry.label ? <div className="entry-label">{entry.label}</div> : null}
          {entry.text ? <Markdown text={entry.text} className="small" /> : null}
        </div>
      );
  }
}

function VisibilityBadge({ card }: { card: RollCard }) {
  if (card.visibility === "public") return null;
  return (
    <span className="vis-badge" title={card.visibility === "gm" ? "Shown to the GM only" : "Only you can see this"}>
      <Icon name={card.visibility === "gm" ? "gm" : "private"} size={14} />
    </span>
  );
}

function ChatCardView({ card, onClose }: { card: RollCard; onClose?: () => void }) {
  const asCharacter = card.character.name && card.character.name !== card.player.name;
  return (
    <article className="chat-card" style={{ borderColor: card.player.color }}>
      <header className="chat-head">
        <span>
          <b>{asCharacter ? card.character.name : card.player.name}</b>
          {asCharacter ? <span className="muted"> · {card.player.name}</span> : null}
          {card.visibility === "gm" ? <span className="muted"> · to the GM</span> : null}
        </span>
        <span className="roll-card-meta">
          <VisibilityBadge card={card} />
          <span className="muted small">{timeAgo(card.time)}</span>
          {onClose ? (
            <button type="button" className="icon-btn small" aria-label="Dismiss" onClick={onClose}>
              <Icon name="close" size={14} />
            </button>
          ) : null}
        </span>
      </header>
      <Markdown text={card.text ?? ""} className="small chat-text" />
    </article>
  );
}

export function RollCardView({
  card,
  compact,
  onClose,
  onApply,
  onHealSelf,
}: {
  card: RollCard;
  compact?: boolean;
  onClose?: () => void;
  /** GM: apply damage and healing totals to the selected tokens. */
  onApply?: ApplyHandler;
  /** The roller's own healing, taken by their open character. */
  onHealSelf?: (amount: number) => void;
}) {
  if (card.kind === "chat") return <ChatCardView card={card} onClose={onClose} />;
  const rolled = card.entries.filter((e) => e.kind !== "note" && e.kind !== "info");
  const entries = compact && rolled.length && card.kind !== "share" ? rolled : card.entries;
  return (
    <article className={`roll-card ${compact ? "compact" : ""} ${card.kind === "share" ? "share-card" : ""}`} style={{ borderColor: card.player.color }}>
      <header className="roll-card-head">
        <div>
          <div className="roll-card-title">{card.title}</div>
          <div className="roll-card-sub">
            {card.character.name}
            {card.subtitle ? ` · ${card.subtitle}` : ""}
            {card.player.name && card.player.name !== card.character.name ? <span className="muted"> · {card.player.name}</span> : null}
          </div>
        </div>
        <div className="roll-card-meta">
          <VisibilityBadge card={card} />
          {card.physical ? (
            <span className="vis-badge" title="Rolled with 3D dice">
              <Icon name="d20" size={14} />
            </span>
          ) : null}
          <span className="muted small">{timeAgo(card.time)}</span>
          {onClose ? (
            <button type="button" className="icon-btn small" aria-label="Dismiss" onClick={onClose}>
              <Icon name="close" size={14} />
            </button>
          ) : null}
        </div>
      </header>
      <div className="roll-card-body">
        {entries.length ? (
          entries.map((e, i) => <EntryView key={i} entry={e} onApply={onApply} onHealSelf={onHealSelf} />)
        ) : (
          <div className="muted small">Used {card.title}.</div>
        )}
      </div>
    </article>
  );
}
