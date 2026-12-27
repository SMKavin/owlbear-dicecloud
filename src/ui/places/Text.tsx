/** The text of a place, with links that open over the map. And its music, a button for each piece. */
import { useMemo } from "react";
import { type KeyPart, type TextLink, linksIn, plainWords } from "../../dm/keyText";
import { linkKind } from "../../dm/links";
import { markLinks, markPictures } from "../../dm/vaultHtml";
import { Icon } from "../Icon";
import { renderMarkdown } from "../Markdown";
import { stopMusic, usePlaying } from "./music";
import { onTextClick, onTextKey, openOver } from "./openLink";
import "./media.css";

export function Text({ text }: { text: string }) {
  const html = useMemo(() => {
    const box = document.createElement("template");
    box.innerHTML = renderMarkdown(text);
    markLinks(box.content);
    markPictures(box.content);
    return box.innerHTML;
  }, [text]);
  // (A click on one of its links bubbles up to here; the links themselves can be reached with the keyboard)
  return <div className="markdown" onClick={onTextClick} onKeyDown={onTextKey} role="presentation" dangerouslySetInnerHTML={{ __html: html }} />;
}

/** What's written in a "Play:" part beside its links and their groups. */
function otherWords(text: string, links: TextLink[]): boolean {
  let rest = plainWords(text.replace(/https?:\/\/\S+/g, " "));
  for (const w of links.flatMap((l) => [l.group, l.name]).sort((a, b) => b.length - a.length)) if (w) rest = rest.replace(w, " ");
  return rest.replace(/[^\p{L}\p{N}]/gu, "").length > 2;
}

/** A "Play:" part: a button for each link. The one that's playing stops with another press. */
export function PlayOf({ part }: { part: KeyPart }) {
  const now = usePlaying();
  const links = useMemo(() => linksIn(part.text), [part.text]);
  if (!links.length) return part.text ? <Text text={part.text} /> : null;
  return (
    <>
      <div className="pl-play">
        <Icon name="note" size={16} />
        {links.map((l, i) => {
          const kind = linkKind(l.url);
          const on = kind === "video" && now?.url === l.url;
          const name = l.name || (kind === "video" ? "Play" : new URL(l.url).hostname.replace(/^www\./, ""));
          return (
            <span key={i} className="pl-play-one">
              {l.group && l.group !== links[i - 1]?.group ? <span className="pl-play-group">{l.group}</span> : null}
              {kind === "tab" ? (
                <a className="pl-play-btn" href={l.url} target="_blank" rel="noopener noreferrer" title="Opens a new tab">
                  {name} ↗
                </a>
              ) : (
                <button type="button" className={`pl-play-btn ${on ? "on" : ""}`} aria-pressed={on} title={on ? "Playing. Press to stop it" : kind === "video" ? "Play it, again and again until you stop it" : "Show it large"} onClick={() => (on ? void stopMusic() : openOver(l.url, name))}>
                  <Icon name={on ? "stop" : kind === "video" ? "play" : "picture"} size={13} /> {name}
                </button>
              )}
            </span>
          );
        })}
      </div>
      {otherWords(part.text, links) ? <Text text={part.text} /> : null}
    </>
  );
}
