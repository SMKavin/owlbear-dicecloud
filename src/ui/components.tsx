import { Children, ReactNode, RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./Icon";
import { signed } from "../engine/format";

export function IconButton({
  icon,
  label,
  onClick,
  active,
  disabled,
  size = 18,
  className,
}: {
  icon: string;
  label: string;
  onClick?: (e: React.MouseEvent) => void;
  active?: boolean;
  disabled?: boolean;
  size?: number;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={`icon-btn ${active ? "active" : ""} ${className ?? ""}`}
      title={label}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
    >
      <Icon name={icon} size={size} />
    </button>
  );
}

/** A roll button showing a modifier such as +5. Shift-click rolls with advantage, ctrl-click with disadvantage. */
export function RollChip({
  value,
  label,
  onRoll,
  disabled,
  title,
  className,
}: {
  value?: number | string;
  label?: ReactNode;
  onRoll: (e: React.MouseEvent) => void;
  disabled?: boolean;
  title?: string;
  className?: string;
}) {
  const text = typeof value === "number" ? signed(value) : value;
  return (
    <button
      type="button"
      className={`roll-chip ${className ?? ""}`}
      onClick={onRoll}
      disabled={disabled}
      title={title ?? "Roll (shift: advantage, ctrl: disadvantage)"}
    >
      {label ? <span className="roll-chip-label">{label}</span> : null}
      {text !== undefined ? <span className="roll-chip-value">{text}</span> : <Icon name="d20" size={14} />}
    </button>
  );
}

export function Pips({
  value,
  total,
  onChange,
  disabled,
  label,
}: {
  value: number;
  total: number;
  onChange?: (value: number) => void;
  disabled?: boolean;
  label?: string;
}) {
  const pips = [];
  for (let i = 0; i < total; i++) {
    const filled = i < value;
    pips.push(
      <button
        type="button"
        key={i}
        className={`pip ${filled ? "filled" : ""}`}
        disabled={disabled || !onChange}
        aria-label={`${label ?? ""} ${i + 1}`}
        onClick={() => onChange?.(filled && value === i + 1 ? i : i + 1)}
      />,
    );
  }
  return <span className="pips">{pips}</span>;
}

export function Counter({
  value,
  total,
  onChange,
  disabled,
  label,
}: {
  value: number;
  total?: number;
  onChange?: (value: number) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <span className="counter">
      <button type="button" className="counter-btn" disabled={disabled || !onChange} aria-label={`${label} minus one`} onClick={() => onChange?.(value - 1)}>
        <Icon name="minus" size={14} />
      </button>
      <span className="counter-value">
        {value}
        {total !== undefined ? <span className="muted">/{total}</span> : null}
      </span>
      <button type="button" className="counter-btn" disabled={disabled || !onChange} aria-label={`${label} plus one`} onClick={() => onChange?.(value + 1)}>
        <Icon name="plus" size={14} />
      </button>
    </span>
  );
}

export function Section({ title, right, children, className }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`section ${className ?? ""}`}>
      {title || right ? (
        <div className="section-head">
          <h3>{title}</h3>
          {right}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function Collapsible({
  header,
  children,
  defaultOpen = false,
  className,
}: {
  header: ReactNode;
  children?: ReactNode;
  defaultOpen?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const hasBody = Children.toArray(children).some((c) => c !== "");
  return (
    <div className={`collapsible ${open ? "open" : ""} ${className ?? ""}`}>
      <div className="collapsible-head">
        {hasBody ? (
          <button type="button" className="disclosure" aria-expanded={open} aria-label={open ? "Hide details" : "Show details"} onClick={() => setOpen(!open)}>
            <Icon name="chevron" size={16} />
          </button>
        ) : (
          <span className="disclosure-spacer" />
        )}
        <div className="collapsible-header">{header}</div>
      </div>
      {open && hasBody ? <div className="collapsible-body">{children}</div> : null}
    </div>
  );
}

/**
 * Whatever covers the page (dialogs, the whole picture) goes at the end of
 * the page, not where it's opened from: inside a header that stays in place,
 * it would lie under the row of pages, its close button out of reach. In a
 * panel it's part of the panel, whose title bar stays free.
 */
export function Overlay({ children }: { children: ReactNode }) {
  const [host] = useState(() => document.querySelector(".panel") ?? document.body);
  return createPortal(children, host);
}

export function Dialog({
  title,
  children,
  onClose,
  actions,
  className,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  actions?: ReactNode;
  /** "dialog-tall": the body fills the height and scrolls inside itself (a list of results) */
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // Focus once, when it opens: callers pass a new onClose every render, and
  // focusing again then would pull the cursor out of whatever is being typed
  // in. The cursor goes to the field marked for it, else the first text box,
  // else the close button; and stays put if something inside already has it.
  useEffect(() => {
    const root = ref.current;
    if (!root || root.contains(document.activeElement)) return;
    const field =
      root.querySelector<HTMLElement>("[data-autofocus]") ??
      root.querySelector<HTMLElement>(".dialog-body input:not([type=hidden]):not(:disabled), .dialog-body textarea:not(:disabled)");
    (field ?? root.querySelector<HTMLElement>("button"))?.focus();
  }, []);
  return (
    <Overlay>
      <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        <div className={`dialog ${className ?? ""}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
          <div className="dialog-head">
            <h2>{title}</h2>
            <IconButton icon="close" label="Close" onClick={onClose} />
          </div>
          <div className="dialog-body">{children}</div>
          {actions ? <div className="dialog-actions">{actions}</div> : null}
        </div>
      </div>
    </Overlay>
  );
}

export function Avatar({ src, name, color, size = 40 }: { src?: string; name: string; color?: string; size?: number }) {
  // The picture that didn't load, so another one gets its chance
  const [failed, setFailed] = useState<string>();
  if (src && failed !== src) {
    return <img className="avatar" src={src} alt="" width={size} height={size} onError={() => setFailed(src)} referrerPolicy="no-referrer" />;
  }
  return (
    <span className="avatar avatar-letter" style={{ width: size, height: size, background: color || "var(--primary-dark)" }}>
      {(name || "?").trim().charAt(0).toUpperCase()}
    </span>
  );
}

/** A token's picture in a list; without one, the first letter of its name. */
export function TokenPicture({ src, name, size = 34 }: { src?: string; name: string; size?: number }) {
  if (src) return <img className="fr-pic" src={src} alt="" width={size} height={size} draggable={false} />;
  return (
    <span className="fr-pic fr-pic-empty" style={{ width: size, height: size }} aria-hidden>
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

export function ProficiencyDot({ value }: { value?: number }) {
  const v = Number(value) || 0;
  const cls = v >= 2 ? "expert" : v >= 1 ? "prof" : v > 0 ? "half" : "none";
  const title = v >= 2 ? "Expertise" : v >= 1 ? "Proficient" : v > 0 ? "Half proficiency" : "Not proficient";
  return <span className={`prof-dot ${cls}`} title={title} aria-label={title} />;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

export function Spinner() {
  return <span className="spinner" aria-label="Loading" />;
}

/**
 * For what stays at the bottom of a page. Its height is kept in --card-space
 * so that messages (Added Rope., Undo...) show above it rather than over it.
 */
export function useCardSpace(ref: RefObject<HTMLElement>, on = true) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !on) return;
    const root = document.documentElement;
    const set = () => root.style.setProperty("--card-space", `${el.offsetHeight + 8}px`);
    set();
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(set);
    observer?.observe(el);
    return () => {
      observer?.disconnect();
      root.style.removeProperty("--card-space");
    };
  }, [ref, on]);
}

/** The last roll, docked at the bottom of the sheet. */
export function DockedCard({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useCardSpace(ref);
  return (
    <div className="toast-card" ref={ref}>
      {children}
    </div>
  );
}

/**
 * A value changed in place. Enter or a click elsewhere keeps what was typed,
 * Escape doesn't. `onDone` gets the text, or undefined when nothing changed.
 */
export function InlineInput({
  value,
  onDone,
  label,
  className,
  placeholder,
  numeric,
}: {
  value: string;
  onDone: (text: string | undefined) => void;
  label: string;
  className?: string;
  placeholder?: string;
  numeric?: boolean;
}) {
  const [text, setText] = useState(value);
  // Enter takes the box away, which counts as leaving it too
  const over = useRef(false);
  const finish = (keep: boolean) => {
    if (over.current) return;
    over.current = true;
    onDone(keep && text.trim() !== value.trim() ? text.trim() : undefined);
  };
  return (
    <input
      autoFocus
      className={className}
      inputMode={numeric ? "numeric" : undefined}
      value={text}
      placeholder={placeholder}
      aria-label={label}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setText(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.key !== "Enter" && e.key !== "Escape") return;
        // Only this box closes, not the dialog it may be in
        e.stopPropagation();
        finish(e.key === "Enter");
      }}
    />
  );
}

/** A small drop-down: closes when one of its buttons is used, or on a click elsewhere. */
export function Menu({ label, title, children, align }: { label: ReactNode; title: string; children: ReactNode; align?: "right" }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const d = ref.current;
      if (d?.open && !d.contains(e.target as Node)) d.open = false;
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);
  return (
    <details
      className="menu"
      ref={ref}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest(".menu-list > button") && ref.current) ref.current.open = false;
      }}
    >
      <summary className="ghost small" title={title} aria-label={title}>
        {label}
      </summary>
      <div className={`menu-list ${align ?? ""}`}>{children}</div>
    </details>
  );
}
