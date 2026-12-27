/** The picture that the players are being shown: said at the top of Places, so it can be taken away again when its own window is long closed. */
import { useSyncExternalStore } from "react";
import { onShownPicture, openPicture, shownPicture, takePictureAway } from "../../obr/pictures";
import { useApp } from "../context";
import { Icon } from "../Icon";
import "./media.css";

export function useShownPicture(): string | undefined {
  return useSyncExternalStore(onShownPicture, shownPicture);
}

export function ShownPicture() {
  const app = useApp();
  const url = useShownPicture();
  if (!url) return null;
  return (
    <p className="pic-shown small">
      <Icon name="eye" size={14} /> <span>You're showing the players a picture.</span>
      <button type="button" className="link-btn small" onClick={() => void openPicture(url)}>
        Look at it
      </button>
      <button type="button" className="link-btn small" onClick={() => void takePictureAway().catch((err) => app.showToast((err as Error)?.message || String(err), "error"))}>
        Take it away
      </button>
    </p>
  );
}
