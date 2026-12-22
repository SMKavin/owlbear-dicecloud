import { useEffect, useState } from "react";
import { inOwlbear } from "../obr/env";
import { isOutdated, onNewerVersion } from "../obr/version";
import { Icon } from "./Icon";

/** A background page that isn't there after this long isn't starting any more. */
const STARTING_MS = 12_000;

/** Says so when this browser tab still runs an older version (see version.ts). */
export function OutdatedNote() {
  const [outdated, setOutdated] = useState(() => inOwlbear && !!isOutdated());
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    if (!inOwlbear) return;
    const since = Date.now();
    let newer = false;
    const look = () => setOutdated(newer || (isOutdated() ?? Date.now() - since > STARTING_MS));
    const timer = setInterval(look, 5000);
    const off = onNewerVersion(() => {
      newer = true;
      look();
    });
    look();
    return () => {
      clearInterval(timer);
      off();
    };
  }, []);
  if (!outdated || hidden) return null;
  return (
    <div className="outdated-note" role="status">
      <span>
        <strong>DiceCloud Sheets was updated.</strong> Reload this browser tab (F5) to use the new version. If this note stays, try again in a few minutes.
      </span>
      <button type="button" className="icon-btn" title="Hide this" aria-label="Hide this" onClick={() => setHidden(true)}>
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}
