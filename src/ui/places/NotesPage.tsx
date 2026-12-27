/**
 * A page of the DM's vault, in a panel over the map. Its links lead from
 * page to page, and Back to where you were in the one before. The text comes
 * from the file the DM loaded and is cleaned first (see dm/vaultHtml.ts).
 */
import { type MouseEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { type VaultPage, pageText } from "../../dm/vault";
import { type CleanPage, cleanPage } from "../../dm/vaultHtml";
import { sharePicture, takePictureAway } from "../../obr/pictures";
import { onStorageKey } from "../../storage";
import { Empty, Spinner } from "../components";
import { useApp } from "../context";
import { Icon } from "../Icon";
import { onTextClick, onTextKey } from "./openLink";
import { showVault } from "./PageButton";
import { useShownPicture } from "./ShownPicture";
import { type Step, TRAIL, openPage, readTrail, useVault, writeTrail } from "./vaultStore";
import "./media.css";
import "./notes.css";

export function NotesPage({ onName }: { onName: (name: string) => void }) {
  const app = useApp();
  const { pages, vault, ready } = useVault();
  const [trail, setTrail] = useState(readTrail);
  const [text, setText] = useState<CleanPage & { id: string; failed?: string }>();
  const box = useRef<HTMLDivElement>(null);
  const scroller = () => box.current?.closest(".panel-body");
  // Another window asked for a page
  useEffect(() => onStorageKey(TRAIL, () => setTrail(readTrail())), []);

  const now = trail[trail.length - 1] as Step | undefined;
  const id = now?.id;
  const page = pages.find((p) => p.id === id);
  const before = pages.find((p) => p.id === trail[trail.length - 2]?.id);
  const name = page?.name;
  useEffect(() => onName(name ?? "Notes"), [name, onName]);

  const loaded = vault?.at;
  useEffect(() => {
    if (!id) return;
    let alive = true;
    void pageText(id)
      .then((html) => ({ id, ...cleanPage(html ?? "", (to, called) => pages.find((p) => p.id === to) ?? pages.find((p) => p.name === called)) }))
      .catch((err) => ({ id, html: "", dark: false, failed: (err as Error)?.message || String(err) }))
      .then((read) => alive && setText(read));
    return () => {
      alive = false;
    };
    // (Read again when a newer file was loaded)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, loaded]);

  const move = (steps: Step[]) => {
    setTrail(steps);
    writeTrail(steps);
  };
  // Where it was left, as far as the pictures in it are loaded; a new page from its top
  const shown = text?.id === id ? text : undefined;
  const top = now?.top ?? 0;
  useLayoutEffect(() => {
    if (shown) scroller()?.scrollTo({ top });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown]);
  useEffect(() => {
    const el = scroller();
    if (!el) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onScroll = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const steps = readTrail();
        const last = steps[steps.length - 1];
        if (last?.id === id) writeTrail([...steps.slice(0, -1), { ...last, top: Math.round(el.scrollTop) }]);
      }, 250);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      clearTimeout(timer);
      el.removeEventListener("scroll", onScroll);
    };
  }, [id]);

  // The button under a picture says whether the players are being shown it
  const toPlayers = useShownPicture();
  useEffect(() => {
    for (const b of box.current?.querySelectorAll<HTMLElement>("button[data-image-url]") ?? []) {
      const on = b.dataset.imageUrl === toPlayers;
      b.textContent = on ? "Take it away from the players" : "Show to players";
      b.classList.toggle("on", on);
    }
  }, [shown, toPlayers]);

  const go = (to: VaultPage) => {
    if (to.url) return void openPage(to).catch((err) => app.showToast(`Couldn't open it: ${(err as Error)?.message || err}`, "error"));
    const steps = readTrail().slice(0, -1);
    if (now) steps.push({ id: now.id, top: Math.round(scroller()?.scrollTop ?? 0) });
    move([...steps, { id: to.id }]);
  };
  const back = () => move(readTrail().slice(0, -1));

  const onClick = (e: MouseEvent) => {
    const at = e.target as HTMLElement;
    const link = at.closest<HTMLElement>("[data-page]");
    const to = link && pages.find((p) => p.id === link.dataset.page);
    if (to) return go(to);
    const share = at.closest<HTMLElement>("button[data-image-url]")?.dataset.imageUrl;
    if (share) void (share === toPlayers ? takePictureAway() : sharePicture(share)).catch((err) => app.showToast((err as Error)?.message || String(err), "error"));
    else onTextClick(e);
  };

  if (!ready) return <Spinner />;
  if (!page)
    return (
      <Empty>
        {id ? "This page isn't among those you've loaded." : "Open a page from a place, a token or the list of your pages."}{" "}
        <button type="button" className="link-btn" onClick={showVault}>
          Pages from GM Vault
        </button>
      </Empty>
    );
  return (
    <div className="vault" ref={box}>
      {before ? (
        <button type="button" className="vp-back" onClick={back} title="Back to the page before">
          <Icon name="back" size={15} /> <span>{before.name}</span>
        </button>
      ) : null}
      {!shown ? (
        <Spinner />
      ) : shown.failed ? (
        <Empty>This page can't be shown: {shown.failed}</Empty>
      ) : (
        <article className={`vault-page ${shown.dark ? "made-dark" : ""}`} onClick={onClick} onKeyDown={onTextKey} dangerouslySetInnerHTML={{ __html: shown.html }} />
      )}
    </div>
  );
}
