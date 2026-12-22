/** One effect in a row of chips: its name, how much longer it lasts, and who it's on if it's somebody else. */
import type { FightEffectChip } from "../../dm/combat";
import { leftText, shortLeft } from "./words";

/** An effect in a sentence: "Bless (from Ann): 3 rounds left." */
export function effectTitle(e: FightEffectChip): string {
  return `${e.name}${e.from && !e.source ? ` (from ${e.from})` : ""}${(e.source || e.place) && e.onto ? ` on ${e.onto}` : ""}: ${leftText(e.left)}${e.mine && e.concentration ? ", while it concentrates" : ""}.${e.note ? ` ${e.note}` : ""}${e.secret ? " Only you see it." : ""}`;
}

export function EffectChip({ chip, onClick, counts, small = true }: { chip: FightEffectChip; onClick?: () => void; counts?: boolean; small?: boolean }) {
  const label = (
    <>
      {chip.mine && chip.concentration ? <span aria-label="concentrating">◎ </span> : null}
      {chip.name}
      {(chip.source || chip.place) && chip.onto ? <span className="fx-onto"> › {chip.onto}</span> : null}
      {chip.left !== undefined ? <span className="fr-left"> {shortLeft(chip.left)}</span> : null}
    </>
  );
  const className = `chip effect ${small ? "small" : ""} ${chip.secret ? "secret" : ""} ${chip.source || chip.place ? "elsewhere" : ""} ${counts ? "counts" : ""}`;
  return onClick ? (
    <button type="button" className={className} title={`${effectTitle(chip)} Click for more.`} onClick={onClick}>
      {label}
    </button>
  ) : (
    <span className={className} title={effectTitle(chip)}>
      {label}
    </span>
  );
}
