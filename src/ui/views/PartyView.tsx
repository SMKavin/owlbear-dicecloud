import { useEffect, useState } from "react";
import { useApp } from "../context";
import { Avatar, Empty, IconButton } from "../components";
import { Icon } from "../Icon";
import { getPartyMembers, onPartyChange, PartyCharacter, PartyMember } from "../../obr/party";
import { openSheet } from "../panels";
import { getSelectedTokenIds, linkTokens } from "../../obr/tokens";
import type { FightRow } from "../../dm/combat";
import { useFight } from "../dm/hooks";
import { AcText, Chips } from "../TurnOrder";

/** GM only: every player's characters with their HP, and their sheets. */
export function PartyView({ onBack }: { onBack?: () => void }) {
  const app = useApp();
  const [members, setMembers] = useState<PartyMember[]>([]);
  const fight = useFight();
  /** A character in the fight: its row there, with what the fight has put on it. */
  const inFight = (c: PartyCharacter) => {
    const id = fight.state?.combatants.find((x) => x.characterId === c.id)?.id;
    return id ? fight.view?.rows.find((r) => r.id === id) : undefined;
  };

  useEffect(() => {
    let alive = true;
    void getPartyMembers().then((m) => alive && setMembers(m));
    const stop = onPartyChange((m) => setMembers(m));
    return () => {
      alive = false;
      stop();
    };
  }, []);

  const open = (c: PartyCharacter, owner: PartyMember) => void openSheet({ characterId: c.id, ownerId: owner.id });

  const link = async (c: PartyCharacter, owner: PartyMember) => {
    const ids = await getSelectedTokenIds();
    if (!ids.length) {
      app.showToast("Select the player's token on the map first", "error");
      return;
    }
    try {
      await linkTokens(ids, { characterId: c.id, name: c.name, ownerId: owner.id, ownerName: owner.name });
      app.showToast(`Linked ${ids.length === 1 ? "the token" : `${ids.length} tokens`} to ${c.name}. ${owner.name}'s sheet keeps it up to date.`);
    } catch {
      app.showToast("Couldn't link that token", "error");
    }
  };

  const players = members.filter((m) => m.role === "PLAYER" || m.id !== app.player.id);

  return (
    <div className="party-view">
      {onBack ? (
        <div className="import-head">
          <IconButton icon="back" label="Back" onClick={onBack} />
          <h1>Party</h1>
          <span />
        </div>
      ) : null}
      <p className="hint">Everyone's characters, as their players see them. Sheets open read-only.</p>
      {!players.length ? (
        <Empty>No players are in the room yet. Their characters show up here when they open DiceCloud Sheets.</Empty>
      ) : (
        players.map((m) => (
          <section key={m.id} className="party-member">
            <h3 style={{ borderColor: m.color }}>
              {m.name} <span className="muted small">{m.role === "GM" ? "GM" : "Player"}</span>
            </h3>
            {!m.info?.characters.length ? (
              <p className="muted small">No DiceCloud characters yet{m.info ? "" : " (they haven't opened DiceCloud Sheets, or have an older version)"}.</p>
            ) : (
              m.info.characters.map((c) => <PartyRow key={c.id} c={c} row={inFight(c)} onOpen={() => open(c, m)} onLink={() => void link(c, m)} />)
            )}
          </section>
        ))
      )}
    </div>
  );
}

function PartyRow({ c, row, onOpen, onLink }: { c: PartyCharacter; row?: FightRow; onOpen: () => void; onLink: () => void }) {
  return (
    <div className="party-char">
      <Avatar src={c.picture} name={c.name} size={36} />
      <div className="party-text">
        <span className="saved-name">{c.name}</span>
        <span className="saved-sub">
          {c.summary ? `${c.summary} · ` : ""}
          {c.hp !== undefined ? (
            <>
              HP {c.hp}/{c.maxHp}
              {c.tempHp ? ` +${c.tempHp}` : ""}
            </>
          ) : null}
          {row?.ac !== undefined && row.ac !== c.ac ? (
            <>
              {" · "}
              <AcText row={row} />
            </>
          ) : c.ac !== undefined ? (
            ` · AC ${c.ac}`
          ) : null}
        </span>
        {row ? <Chips row={{ ...row, concentration: undefined }} /> : null}
        {c.concentration ? (
          <span className="saved-sub concentration-note">
            <Icon name="focus" size={12} /> Concentrating on {c.concentration}
          </span>
        ) : null}
      </div>
      <div className="party-actions">
        <button type="button" className="small" onClick={onOpen}>
          Sheet
        </button>
        <button type="button" className="ghost small" onClick={onLink} title="Link the selected token to this character">
          <Icon name="link" size={14} />
        </button>
      </div>
    </div>
  );
}
