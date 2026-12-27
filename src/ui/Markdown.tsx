import { useMemo } from "react";
import { marked } from "marked";
import DOMPurify from "dompurify";

marked.setOptions({ gfm: true, breaks: true });

let hooked = false;
function ensureHook() {
  if (hooked) return;
  hooked = true;
  DOMPurify.addHook("afterSanitizeAttributes", (node) => {
    if (node.tagName === "A") {
      node.setAttribute("target", "_blank");
      node.setAttribute("rel", "noopener noreferrer");
    }
  });
}

/** Renders DiceCloud markdown safely (sheet text comes from other people's characters). */
export function renderMarkdown(text: string): string {
  ensureHook();
  const html = marked.parse(text ?? "", { async: false }) as string;
  return DOMPurify.sanitize(html, {
    FORBID_TAGS: ["style", "iframe", "form", "input", "script", "object", "embed"],
    FORBID_ATTR: ["style", "onerror", "onclick"],
  });
}

const plain = new Map<string, string>();
/** The text without DiceCloud's formatting signs, for a line that has room for no more: "equals **15**" → "equals 15". */
export function plainText(text: string | undefined): string {
  if (!text) return "";
  let out = plain.get(text);
  if (out === undefined) {
    const page = document.createElement("template");
    page.innerHTML = renderMarkdown(text).replace(/<br\s*\/?>|<\/(?:p|li|h\d|td|th|tr|blockquote)>/g, "$& ");
    out = (page.content.textContent ?? "").replace(/\s+/g, " ").trim();
    plain.set(text, out);
  }
  return out;
}

export function Markdown({ text, className, inline }: { text?: string; className?: string; inline?: boolean }) {
  const html = useMemo(() => (text ? renderMarkdown(text) : ""), [text]);
  if (!text) return null;
  if (inline) return <span className={`markdown inline ${className ?? ""}`} dangerouslySetInnerHTML={{ __html: html.replace(/^<p>([\s\S]*)<\/p>\s*$/, "$1") }} />;
  return <div className={`markdown ${className ?? ""}`} dangerouslySetInnerHTML={{ __html: html }} />;
}

/**
 * Renders a DiceCloud dice breakdown such as "1d20 [ 14, ~~3~~ ] + 7" with
 * dropped dice struck through and bold/italic markers applied, without
 * running it through full markdown.
 */
export function Breakdown({ text }: { text?: string }) {
  if (!text) return null;
  const parts: JSX.Element[] = [];
  const re = /(~~[^~]+~~|\*\*[^*]+\*\*|\*[^*]+\*)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push(<span key={i++}>{text.slice(last, m.index)}</span>);
    const token = m[0];
    if (token.startsWith("~~")) parts.push(<s key={i++} className="dropped">{token.slice(2, -2)}</s>);
    else if (token.startsWith("**")) parts.push(<b key={i++}>{token.slice(2, -2)}</b>);
    else parts.push(<i key={i++}>{token.slice(1, -1)}</i>);
    last = m.index + token.length;
  }
  if (last < text.length) parts.push(<span key={i++}>{text.slice(last)}</span>);
  return <span className="breakdown">{parts}</span>;
}
