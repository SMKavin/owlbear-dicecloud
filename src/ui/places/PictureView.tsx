/** A picture large, over the whole map. The DM can show it to the players from here, and take it away again. */
import { type MouseEvent, useEffect, useState } from "react";
import OBR from "@owlbear-rodeo/sdk";
import { pictureUrl } from "../../dm/links";
import { inOwlbear } from "../../obr/env";
import { PICTURE_WINDOW, sharePicture, takePictureAway } from "../../obr/pictures";
import { IconButton } from "../components";
import { useApp } from "../context";
import { Icon } from "../Icon";
import { useShownPicture } from "./ShownPicture";
import "./media.css";

const params = new URLSearchParams(location.search);

const close = () => {
  if (inOwlbear) void OBR.modal.close(PICTURE_WINDOW);
  else window.close();
};

export function PictureView() {
  const app = useApp();
  const url = pictureUrl(params.get("url"));
  const name = params.get("name") ?? "";
  const mine = app.player.role === "GM" && !params.has("shown");
  const shown = useShownPicture() === url;
  const [failed, setFailed] = useState(!url);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const toggle = () => {
    void (shown ? takePictureAway() : sharePicture(url!)).catch((err) => app.showToast((err as Error)?.message || String(err), "error"));
  };
  const stay = (e: MouseEvent) => e.stopPropagation();
  return (
    <div className="pic-window" onClick={close} role="presentation">
      {failed ? (
        <p className="pic-failed" onClick={stay} role="presentation">
          This picture can't be shown here.
        </p>
      ) : (
        <img src={url} alt={name || "Picture"} referrerPolicy="no-referrer" onClick={stay} onError={() => setFailed(true)} role="presentation" />
      )}
      <div className="pic-bar" onClick={stay} role="presentation">
        {name && mine ? <span className="pic-name">{name}</span> : null}
        {mine && !failed ? (
          <button type="button" className={shown ? "" : "primary"} onClick={toggle}>
            <Icon name={shown ? "eye-off" : "eye"} size={15} /> {shown ? "Take it away from the players" : "Show it to the players"}
          </button>
        ) : null}
        {url && mine ? (
          <a href={url} target="_blank" rel="noopener noreferrer">
            In a new tab ↗
          </a>
        ) : null}
        <IconButton icon="close" label="Close" onClick={close} />
      </div>
    </div>
  );
}
