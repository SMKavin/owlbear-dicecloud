/**
 * What the two extensions that this page works with are good for, and how
 * to add them, for a DM who hasn't got them. GM Vault can be noticed in the
 * room; Map Location Keys can't, so the DM says when it's there.
 */
import { useState } from "react";
import { GM_VAULT_STORE, LOCATION_KEYS_STORE } from "../../obr/gmVault";
import { readJSON, writeJSON } from "../../storage";
import { IconButton } from "../components";

const KNOWN = "places.known";

export function OtherExtensions({ gmVault }: { gmVault: boolean }) {
  const [known, setKnown] = useState(() => readJSON<string[]>(KNOWN, []));
  const [how, setHow] = useState<string>();
  const list = [
    { id: "keys", name: "Map Location Keys", store: LOCATION_KEYS_STORE, good: "gives your players a list of the places you've shared, to read again" },
    { id: "vault", name: "GM Vault", store: GM_VAULT_STORE, good: "keeps your notes as pages, and links them to tokens and maps" },
  ].filter((x) => !known.includes(x.id) && !(x.id === "vault" && gmVault));
  if (!list.length) return null;
  return (
    <section className="pl-others">
      <h4 className="pl-h">Goes well with this page</h4>
      {list.map((x) => (
        <div key={x.id} className="pl-other">
          <p className="small">
            <b>{x.name}</b> {x.good}.{" "}
            <button type="button" className="link-btn small" aria-expanded={how === x.id} onClick={() => setHow((h) => (h === x.id ? undefined : x.id))}>
              How to add it
            </button>
          </p>
          <IconButton
            icon="close"
            size={14}
            label={`Don't show ${x.name} here again: it's in the room, or you don't need it`}
            onClick={() => {
              const next = [...known, x.id];
              setKnown(next);
              writeJSON(KNOWN, next);
            }}
          />
          {how === x.id ? (
            <p className="small muted pl-how">
              Open{" "}
              <a href={x.store} target="_blank" rel="noopener noreferrer">
                its page in Owlbear's store
              </a>{" "}
              and press Copy Install Link. In your Owlbear profile, press Add Extension and paste the link. Then add it in this room from the extensions menu, and reload.
            </p>
          ) : null}
        </div>
      ))}
    </section>
  );
}
