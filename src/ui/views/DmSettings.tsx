/** The GM's settings: who rolls saves, which effects of players wait, what's done by itself, and the DM tools. They're kept in the GM's browser. */
import { type ReactNode, useEffect, useRef } from "react";
import type { DmSettings } from "../../dm/tokens";
import { Section } from "../components";
import { useDmSettings } from "../dm/hooks";

/** The GM's choice of who rolls saves, and what happens then. */
export function SavesSettings() {
  const [dm, saveDm] = useDmSettings();
  const set = (patch: Partial<DmSettings>) => saveDm({ ...dm, ...patch });
  return (
    <Section title="Who rolls saves">
      <p className="hint">Whoever casts a spell only says who has to save. You roll for monsters, and players for their own characters, unless you change it here.</p>
      <label className="setting-row">
        <span>Monsters' saves</span>
        <select value={dm.monsterSaves} onChange={(e) => set({ monsterSaves: e.target.value as DmSettings["monsterSaves"] })} aria-label="Who rolls monsters' saves">
          <option value="dm">I roll them</option>
          <option value="caster">Whoever cast the spell</option>
          <option value="auto">Rolled at once, by themselves</option>
        </select>
      </label>
      <label className="setting-row">
        <span>Characters' saves</span>
        <select value={dm.characterSaves} onChange={(e) => set({ characterSaves: e.target.value as DmSettings["characterSaves"] })} aria-label="Who rolls characters' saves">
          <option value="player">Each player, on their own screen</option>
          <option value="dm">I roll them</option>
          <option value="auto">Rolled at once, by themselves</option>
        </select>
      </label>
      <label className="setting-row">
        <input type="checkbox" checked={dm.showDc} onChange={(e) => set({ showDc: e.target.checked })} />
        <span>
          Show players the DC
          <span className="hint block">Off: they see what they rolled, and you see whether it's enough.</span>
        </span>
      </label>
      <label className="setting-row">
        <input type="checkbox" checked={dm.settleRolls} onChange={(e) => set({ settleRolls: e.target.checked })} />
        <span>
          Once everyone has rolled, take off the damage and put on the effect by itself
          <span className="hint block">There's an Undo on the turn order page. Off: you press a button for it.</span>
        </span>
      </label>
      <label className="setting-row">
        <input type="checkbox" checked={dm.tellPlayers} onChange={(e) => set({ tellPlayers: e.target.checked })} />
        <span>
          Tell players how their attack or spell went
          <span className="hint block">Who it hit and who saved, without your monsters' numbers.</span>
        </span>
      </label>
    </Section>
  );
}

/** Whether what players put on others waits for the GM's yes. */
export function PlayerEffectsSettings() {
  const [dm, saveDm] = useDmSettings();
  return (
    <Section title="Players' effects on others">
      <p className="hint">What players put on their own character is on at once. When they want something on a monster or on somebody else's character, you get a card on the turn order page: add it, change it or say no.</p>
      <label className="setting-row">
        <span>Effects on others</span>
        <select value={dm.playerEffects} onChange={(e) => saveDm({ ...dm, playerEffects: e.target.value as DmSettings["playerEffects"] })} aria-label="Players' effects on others">
          <option value="ask">Wait for me</option>
          <option value="monsters">Only those on monsters wait for me</option>
          <option value="free">Are on at once</option>
        </select>
      </label>
    </Section>
  );
}

type Switch = { [K in keyof DmSettings]: DmSettings[K] extends boolean ? K : never }[keyof DmSettings];

/** Everything that's done by itself, each with a switch. */
export const AUTOMATION: { title: string; of: { key: Switch; label: string; hint: string }[] }[] = [
  {
    title: "Attacks and spells",
    of: [
      { key: "askTargets", label: "Attacks and damage go to their target", hint: "Whoever attacks picks a target. Hit or miss is worked out from its Armor Class, and the damage comes off by itself, with an Undo for you. Off: everyone reads their dice, and you take the damage off." },
      { key: "limited", label: "Breath weapons and the like are marked as used", hint: "Rolling a “Recharge 5–6” or “3/Day” ability uses it up, and recharging is rolled at the start of the monster's turn." },
    ],
  },
  {
    title: "Turns",
    of: [
      { key: "endTurn", label: "Players can end their own turn", hint: "They get an “End turn” button on their sheet while it's their turn." },
      { key: "turnRing", label: "A ring on the map around whoever's turn it is", hint: "Everyone sees it. For a hidden monster, only you do." },
      { key: "reactions", label: "Keep track of reactions", hint: "Shield or an opportunity attack marks the reaction as used until that creature's next turn. You and the players can mark it by hand too." },
      { key: "legendary", label: "Point out legendary actions, lair actions and Legendary Resistance", hint: "Legendary actions show over the turn order between turns, and a failed save offers a Legendary Resistance." },
      { key: "stealth", label: "Compare Stealth with passive Perception", hint: "After a Stealth check you see who notices and who doesn't. Players aren't told." },
      { key: "auras", label: "Point out auras by the distance on the map", hint: "A character who starts their turn close enough to a ghast is asked for the save against its Stench. If it depends on something else (whether they see it, say), you're asked first." },
    ],
  },
  {
    title: "Getting hurt",
    of: [
      { key: "monsterConcentration", label: "Ask for a monster's concentration save when it's hurt", hint: "With the DC worked out. If it fails, its spell ends on everyone." },
      { key: "monsterTraits", label: "Regeneration, Undead Fortitude, Relentless and Evasion", hint: "A troll heals at the start of its turn unless it took fire or acid, a zombie saves to stay up, and Evasion counts against a fireball." },
      { key: "downMarks", label: "Cross out monsters that are down, on the map", hint: "Everyone sees it, except on hidden ones." },
      { key: "dropAt0", label: "Characters at 0 hit points are unconscious", hint: "Unconscious and Prone go on their sheet and token, damage counts as a failed death save, and healing wakes them." },
    ],
  },
  {
    title: "Tokens",
    of: [
      { key: "handOver", label: "A token goes by the sheet of the player who has its character", hint: "Also if you linked it, or if they're back with another Owlbear login. Their sheet keeps its hit points, and they hear when it's their turn. If two players have the character, or its player isn't here, you're asked. The Party page shows whose it is." },
    ],
  },
  { title: "After a fight", of: [{ key: "xp", label: "Work out the experience points", hint: "What the monsters that went down are worth, and each character's share. Players only see it if you tell them." }] },
];

export function AutomationSettings({ focus }: { focus?: boolean }) {
  const [dm, saveDm] = useDmSettings();
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focus) top.current?.scrollIntoView({ block: "start" });
  }, [focus]);
  const keys = AUTOMATION.flatMap((g) => g.of.map((x) => x.key));
  const on = keys.filter((k) => dm[k]).length;
  const all = (value: boolean) => saveDm({ ...dm, ...Object.fromEntries(keys.map((k) => [k, value])) });
  return (
    <div ref={top}>
      <Section
        title="Automation"
        right={
          <span className="small muted">
            {on} of {keys.length} on ·{" "}
            <button type="button" className="link-btn small" onClick={() => all(on < keys.length)}>
              {on < keys.length ? "All on" : "All off"}
            </button>
          </span>
        }
      >
        <p className="hint">What the extension does by itself while you play. Switch off whatever you'd rather do yourself: it changes for everyone at the table right away.</p>
        {AUTOMATION.map((group) => (
          <fieldset key={group.title} className="setting-group">
            <legend>{group.title}</legend>
            {group.of.map(({ key, label, hint }) => (
              <Toggle key={key} on={dm[key]} hint={hint} onChange={(v) => saveDm({ ...dm, [key]: v })}>
                {label}
              </Toggle>
            ))}
          </fieldset>
        ))}
      </Section>
    </div>
  );
}

function Toggle({ on, hint, onChange, children }: { on: boolean; hint?: string; onChange: (on: boolean) => void; children: ReactNode }) {
  return (
    <label className="setting-row">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {children}
        {hint ? <span className="hint block">{hint}</span> : null}
      </span>
    </label>
  );
}

/** The GM's settings for the DM tools (kept in the GM's browser). */
export function DmToolsSettings() {
  const [dm, saveDm] = useDmSettings();
  const set = (patch: Partial<DmSettings>) => saveDm({ ...dm, ...patch });
  const check = (key: "placeHidden" | "groupInitiative" | "concentrationMarkers" | "revealLocation" | "followTracker", label: string, hint?: string) => (
    <label className="setting-row">
      <input type="checkbox" checked={!!dm[key]} onChange={(e) => set({ [key]: e.target.checked })} />
      <span>
        {label}
        {hint ? <span className="hint block">{hint}</span> : null}
      </span>
    </label>
  );
  return (
    <Section title="DM tools">
      <label className="setting-row">
        <span>Monster HP and AC on the map</span>
        <select value={dm.mapStats} onChange={(e) => set({ mapStats: e.target.value as DmSettings["mapStats"] })} aria-label="Monster HP and AC on the map">
          <option value="auto">Stat Bubbles, or this extension without it</option>
          <option value="stat-bubbles">Stat Bubbles only</option>
          <option value="own">This extension's bars</option>
          <option value="off">Don't show them</option>
        </select>
      </label>
      <p className="hint">Monsters keep their HP and AC on their token in Stat Bubbles' format, hidden from players, so Stat Bubbles for D&D draws them when it's installed. This extension's bars are drawn on your screen only.</p>
      <label className="setting-row">
        <span>New monsters' HP</span>
        <select value={dm.hpMode} onChange={(e) => set({ hpMode: e.target.value as DmSettings["hpMode"] })} aria-label="New monsters' HP">
          <option value="average">Average (7 for 2d6)</option>
          <option value="roll">Rolled (2d6)</option>
        </select>
      </label>
      {check("placeHidden", "Put new monsters on the map hidden", "Only you see them until you reveal them.")}
      {check("groupInitiative", "Monsters of one kind share an initiative roll")}
      {check("followTracker", "Owlbear's “Add to Initiative” adds to this turn order too", "For the menu entry of Owlbear's own Initiative Tracker, if that extension is in the room. This turn order's own entry is “Add to turn order”.")}
      {check("concentrationMarkers", "Show Condition Markers' “Concentrating” marker on whoever concentrates", "Needs the Condition Markers extension.")}
      {check("revealLocation", "Revealing an encounter also shares its Map Location Key with players", "Players then see the key's player notes. Needs the Map Location Keys extension.")}
    </Section>
  );
}
