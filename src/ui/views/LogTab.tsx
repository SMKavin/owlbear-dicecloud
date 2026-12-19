import { useApp } from "../context";
import { useRollLog, useTick } from "../hooks";
import { clearLog } from "../../obr/rollLog";
import { RollCardView } from "../RollCardView";
import { Empty } from "../components";
import { Icon } from "../Icon";

export function LogTab({ onFormula }: { onFormula: () => void }) {
  const { player } = useApp();
  const log = useRollLog(player.roomId);
  useTick(30_000);
  return (
    <div className="log-tab">
      <div className="row gap between">
        <button type="button" onClick={onFormula}>
          <Icon name="d20" size={16} /> Roll a formula
        </button>
        {log.length ? (
          <button type="button" className="ghost small" onClick={() => clearLog(player.roomId)}>
            Clear log
          </button>
        ) : null}
      </div>
      {log.length ? log.map((card) => <RollCardView key={card.id} card={card} />) : <Empty>Rolls from everyone at the table show up here.</Empty>}
    </div>
  );
}
