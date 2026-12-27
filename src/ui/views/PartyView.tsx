import { useEffect, useState } from "react";
import { useApp } from "../context";
import { Avatar, Empty, IconButton } from "../components";
import { Icon } from "../Icon";
import { getPartyMembers, onPartyChange, PartyCharacter, PartyMember } from "../../obr/party";
import { openSheet } from "../panels";
import { getSelectedTokenIds, linkTokens } from "../../obr/tokens";
import { sayWhose } from "../../dm/handOver";
import type { FightRow } from "../../dm/combat";
import { readLink } from "../../obr/ids";
import { conditionLabel } from "../../dm/conditionNames";
import { signed } from "../../engine/format";
import { ABILITIES } from "../../rules";
import { useFight, useOnToken, useScene } from "../dm/hooks";
import { inOwlbear } from "../../obr/env";
import { useShowsCards } from "../cardsInSight";
import { PartyTools } from "../dm/PartyTools";
import { WhoseToken } from "../dm/WhoseToken";
import { CallCards } from "../effects/CallCards";
import { EffectChip } from "../effects/Chip";
import { useCreatures } from "../effects/creatures";
import { EffectInfo } from "../effects/EffectInfo";
import { EffectWindow } from "../effects/EffectWindow";
import { AcText, RowHints } from "../TurnOrder";

/** GM only: every player's characters with their HP, and their sheets. */
export function PartyView({ onBack }: { onBack?: () => void }) {
  const app = useApp();
  const [members, setMembers] = useState<PartyMember[]>([]);
  const fight = useFight();
  const scene = useScene();
  const creatures = useCreatures();
  const [adding, setAdding] = useState<string>();
  useShowsCards(inOwlbear);
  /** A character in the fight: its row there. */
  const inFight = (c: PartyCharacter) => {
    const id = fight.state?.combatants.find((x) => x.characterId === c.id)?.id;
    return id ? fight.view?.rows.find((r) => r.id === id) : undefined;
  };
  const tokenOf = (c: PartyCharacter) => inFight(c)?.tokenId ?? scene.items.find((i) => readLink(i.metadata)?.characterId === c.id)?.id;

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
      // (Somebody else may have the character too: the DM has just said whose it is)
      await sayWhose(c.id, owner);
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
      <CallCards />
      <PartyTools />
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
              m.info.characters.map((c) => (
                <PartyRow key={c.id} c={c} owner={m.id} members={members} row={inFight(c)} token={tokenOf(c)} onOpen={() => open(c, m)} onLink={() => void link(c, m)} onAdd={() => setAdding(creatures.find((x) => x.whose.character === c.id)?.key)} />
              ))
            )}
          </section>
        ))
      )}
      {adding ? <EffectWindow creatures={creatures} targets={[adding]} onClose={() => setAdding(undefined)} /> : null}
    </div>
  );
}

function PartyRow({ c, owner, members, row, token, onOpen, onLink, onAdd }: { c: PartyCharacter; owner: string; members: readonly PartyMember[]; row?: FightRow; token?: string; onOpen: () => void; onLink: () => void; onAdd: () => void }) {
  const { state, view } = useFight();
  const { effects, conditions } = useOnToken(token ?? "");
  const [shown, setShown] = useState<string>();
  const effect = effects.find((e) => e.id === shown);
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
        {c.passive?.length === 3 ? (
          <span className="saved-sub party-glance" title="Passive scores: what they notice without rolling">
            Passive: Perception <b>{c.passive[0]}</b> · Insight <b>{c.passive[2]}</b> · Investigation <b>{c.passive[1]}</b>
          </span>
        ) : null}
        {c.saves?.length === 6 ? (
          <span className="saved-sub party-glance" title="Saving throws">
            Saves: {ABILITIES.map((a, i) => `${a.slice(0, 3).toUpperCase()} ${signed(c.saves![i])}`).join(" · ")}
          </span>
        ) : null}
        <WhoseToken character={c.id} name={c.name} members={members} />
        <span className="fr-chips-line">
          {row ? <RowHints row={row} /> : null}
          {conditions.map((x) => (
            <span key={x} className="chip condition on small">
              {conditionLabel(x)}
            </span>
          ))}
          {effects.map((e) => (
            <EffectChip key={e.id} chip={e} onClick={() => setShown(e.id)} />
          ))}
          <button type="button" className="fr-add" onClick={onAdd} title={`Put an effect on ${c.name}: a spell, a condition, a potion…`}>
            + Effect
          </button>
        </span>
        {c.concentration && !effects.some((e) => e.mine && e.concentration) ? (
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
      {effect ? <EffectInfo chip={effect} holder={{ combatant: row?.id, token, character: c.id, name: c.name, owner }} fight={state} view={view} onClose={() => setShown(undefined)} /> : null}
    </div>
  );
}
