import { useEffect, useState } from "react";
import { isOutdated, onNewerVersion } from "../obr/version";
import { Icon } from "./Icon";

/** Says so when this browser tab still runs an older version (see version.ts). */
export function OutdatedNote() {
  const [outdated, setOutdated] = useState(isOutdated);
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const look = () => setOutdated((was) => was || isOutdated());
    look();
    // (The background page may still be starting)
    const timer = setTimeout(look, 5000);
    const off = onNewerVersion(() => setOutdated(true));
    return () => {
      clearTimeout(timer);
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
