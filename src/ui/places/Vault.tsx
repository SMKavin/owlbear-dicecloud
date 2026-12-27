/**
 * The vault's pages in Places: loading GM Vault's file, all its pages by
 * their folders, a search, and forgetting them again.
 */
import { type DragEvent, useEffect, useMemo, useState } from "react";
import { type VaultPage, forgetPages, readVault, saveVault, searchPages } from "../../dm/vault";
import { GM_VAULT_STORE } from "../../obr/gmVault";
import { Dialog, Empty } from "../components";
import { useApp } from "../context";
import { Icon } from "../Icon";
import { PageButton } from "./PageButton";
import { useVault } from "./vaultStore";

const many = (n: number) => (n === 1 ? "1 page" : `${n} pages`);

interface Folder {
  name: string;
  folders: Folder[];
  pages: VaultPage[];
  /** With those in its folders. */
  count: number;
}

function foldersOf(pages: readonly VaultPage[]): Folder {
  const root: Folder = { name: "", folders: [], pages: [], count: 0 };
  for (const p of pages) {
    let at = root;
    at.count += 1;
    for (const name of p.path) {
      let next = at.folders.find((f) => f.name === name);
      if (!next) at.folders.push((next = { name, folders: [], pages: [], count: 0 }));
      at = next;
      at.count += 1;
    }
    at.pages.push(p);
  }
  return root;
}

function Tree({ of, open }: { of: Folder; open: boolean }) {
  return (
    <ul className="pv-tree">
      {of.pages.map((p) => (
        <li key={p.id}>
          <PageButton page={p} />
        </li>
      ))}
      {of.folders.map((f) => (
        <li key={f.name}>
          <details open={open || undefined}>
            <summary>
              {f.name} <span className="muted small">{f.count}</span>
            </summary>
            <Tree of={f} open={open} />
          </details>
        </li>
      ))}
    </ul>
  );
}

function when(at: number): string {
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000);
  return days <= 0 ? "today" : days === 1 ? "yesterday" : new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
}

export function VaultPages({ there, onBack }: { there: boolean; onBack: () => void }) {
  const app = useApp();
  const { vault, pages, ready } = useVault();
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  // Pages from a file before, that the newest one doesn't have
  const [stayed, setStayed] = useState<{ count: number; ids: Set<string> }>();
  const [forget, setForget] = useState(false);
  const tree = useMemo(() => foldersOf(pages), [pages]);
  useEffect(() => {
    document.querySelector(".pv")?.closest(".app-page, .panel-body")?.scrollTo({ top: 0 });
  }, []);

  const load = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setProblem(undefined);
    try {
      const read = readVault(await file.text());
      const count = await saveVault(file.name, read);
      setStayed(count ? { count, ids: new Set(read.pages.map((p) => p.id)) } : undefined);
      app.showToast(`${many(read.pages.length)} loaded.`);
    } catch (err) {
      setProblem((err as Error)?.message || String(err));
    } finally {
      setBusy(false);
    }
  };
  const choose = (label: string, className: string) => (
    <label className={className}>
      {label}
      <input
        type="file"
        accept=".json,application/json"
        disabled={busy}
        aria-label={label}
        onChange={(e) => {
          void load(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
    </label>
  );
  const found = searchPages(pages, query);

  if (!ready) return null;
  return (
    <div
      className="places pv"
      onDragOver={(e: DragEvent) => e.preventDefault()}
      onDrop={(e: DragEvent) => {
        e.preventDefault();
        void load(e.dataTransfer.files[0]);
      }}
    >
      <button type="button" className="link-btn" onClick={onBack}>
        ← Places
      </button>
      <h2>Pages from GM Vault</h2>
      {!vault ? (
        <>
          <p>
            GM Vault is an extension for your notes: pages in folders, with colours, pictures and links between them. Load its file here, once for each room, and each page opens with a click: from a place, a token, the map, or this list.
          </p>
          {choose("Choose GM Vault's file", "file-btn pv-choose")}
          <p className="muted small">
            To get the file, open GM Vault, then Settings, then Backup GM Vault. The file your vault was made from works too.
            {there ? null : (
              <>
                {" "}
                GM Vault isn't in this room yet:{" "}
                <a href={GM_VAULT_STORE} target="_blank" rel="noopener noreferrer">
                  see it in the store
                </a>
                .
              </>
            )}
          </p>
        </>
      ) : null}
      {problem ? <p className="pl-problems bad">{problem}</p> : null}
      {stayed ? (
        <p className="pl-problems">
          {many(stayed.count)} you loaded before {stayed.count === 1 ? "isn't" : "aren't"} in this file. {stayed.count === 1 ? "It's" : "They're"} still here.{" "}
          <button
            type="button"
            className="link-btn"
            onClick={() => {
              void forgetPages((p) => !stayed.ids.has(p.id)).then(() => app.showToast(`${many(stayed.count)} forgotten.`));
              setStayed(undefined);
            }}
          >
            Forget {stayed.count === 1 ? "it" : "them"}
          </button>
        </p>
      ) : null}
      {vault ? (
        <>
          <span className="pl-search">
            <Icon name="search" size={16} />
            <input type="search" placeholder="Search pages" aria-label="Search pages" value={query} onChange={(e) => setQuery(e.target.value)} />
          </span>
          {query.trim() ? (
            found.length ? (
              <ul className="pv-tree">
                {found.slice(0, 40).map((p) => (
                  <li key={p.id}>
                    <PageButton page={p} /> <span className="muted small">{p.path.join(" / ")}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty>No page is called “{query}”.</Empty>
            )
          ) : (
            <Tree of={tree} open={tree.folders.length < 3 && tree.count <= 30} />
          )}
          <p className="muted small pv-file">
            {many(pages.length)}, the last ones from {vault.file}, loaded {when(vault.at)}. When you've changed your vault, load its file again.
          </p>
          <div className="pv-do">
            {choose("Load a newer file", "file-btn quiet")}
            <button type="button" onClick={() => setForget(true)}>
              Forget them all
            </button>
          </div>
        </>
      ) : null}
      <p className="pl-safe">
        <Icon name="lock" size={14} />
        <span>The file and its pages stay in this browser. Nothing of them goes to your players or into the scene, so on another computer you load the file again.</span>
      </p>
      {forget ? (
        <Dialog
          title="Forget all pages?"
          onClose={() => setForget(false)}
          actions={
            <>
              <button type="button" onClick={() => setForget(false)}>
                Keep them
              </button>
              <button
                type="button"
                className="primary danger"
                onClick={() => {
                  setForget(false);
                  void forgetPages().then(() => app.showToast("Forgotten. GM Vault still has them."));
                }}
              >
                Forget them
              </button>
            </>
          }
        >
          <p>{many(pages.length)} will be taken out of this extension. GM Vault keeps its own, and you can load the file again.</p>
        </Dialog>
      ) : null}
    </div>
  );
}
