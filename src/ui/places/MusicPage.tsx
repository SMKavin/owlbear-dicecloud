/** The small player over the map: YouTube's own, which has to stay in sight while it plays. */
import { useEffect } from "react";
import { playerUrl, videoOf } from "../../dm/links";
import { Empty } from "../components";
import { usePlaying } from "./music";
import "./media.css";

export function MusicPage({ onName }: { onName: (name: string) => void }) {
  const now = usePlaying();
  const video = now && videoOf(now.url);
  const name = now?.name;
  useEffect(() => onName(name || "Music"), [name, onName]);
  if (!now || !video) return <Empty>Press the button of a piece in Places, and it plays here.</Empty>;
  return (
    <div className="music">
      <iframe
        key={now.at}
        src={playerUrl(video, true)}
        title={name || "Music"}
        allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
      />
      <p className="music-foot">
        <span className="muted">Plays for you only, again and again. Close this to stop it.</span>
        <a href={now.url} target="_blank" rel="noopener noreferrer" title="Some videos may only be played there">
          On YouTube ↗
        </a>
      </p>
    </div>
  );
}
