# DiceCloud Sheets for Owlbear Rodeo

An Owlbear Rodeo extension that brings your [DiceCloud](https://dicecloud.com) (v2) character into the room. You can roll and play straight from the sheet:

- **The whole sheet:** ability scores, saves, skills, proficiencies, actions, spells, inventory, features, notes, buffs and toggles. DiceCloud computes the numbers, so they match your sheet.
- **Roll anything:** checks, saves, initiative, death saves, hit dice, attacks, damage and spells. Actions run the same way DiceCloud runs them:
  - attack rolls, crits that double the damage dice, and saving throw DCs
  - spells cast with a chosen slot, upcasting included (`slotLevel` formulas work), or as rituals
  - roll variables, branches (hit, miss, choices), triggers and ammunition
  - spending resources and uses
- **Track your play:** HP and temp HP (temp HP is used up first, like in DiceCloud), spell slots, resources such as Ki or Superiority Dice, uses, item quantities, short and long rests, death saves (using your character's own DiceCloud death-save counters when it has them) and concentration (the sheet asks for the Constitution save when you take damage).
- **Table log and chat, like Roll20:** everyone's rolls go to one log for the whole table, with history for players who join late. Type messages to everyone or to the GM only, and post a spell's, action's, feature's or item's description with **Share to log**. Rolls can be public, GM-only or private. With **Dice+** installed, rolls are thrown as 3D dice.
- **Link tokens:** right-click a token and choose *Link DiceCloud character*. The token then shows HP and AC through **Stat Bubbles for D&D**. HP changes the GM makes on the token come back to your sheet, and initiative goes into the **Initiative Tracker**.
- **The GM sees every sheet, players only their own:** the GM can open any player's linked token or use the **Party** screen, which lists every player's characters with HP, AC and concentration. Players can only open their own sheets. If DiceCloud won't show a private character to the GM, the player's browser sends the GM a read-only copy.
- **GM damage tools:** on any damage or healing roll in the log, the GM can apply the amount to the selected tokens: full, half (resistance or a successful save) or double.
- **DiceCloud login to save changes:** opens private characters and saves every change back to DiceCloud: HP, temp HP, uses, slots, resources, items and rests, as well as buffs such as Rage starting and ending. It also turns on live updates both ways: edit the sheet in DiceCloud and Owlbear updates within a second.
- **Add, edit and remove from Owlbear, as in DiceCloud:** search your DiceCloud libraries (Tameran's Library of Everything, or any you own or subscribe to) for items, spells, features, actions and conditions, and add them to the character; or make your own item or feature. Write, edit and remove notes, and change alignment and gender. Everything goes straight to DiceCloud (needs a login).

## 1. Put the extension online

Owlbear Rodeo loads extensions from a web address, so the files need to be hosted somewhere. Two free ways:

### Option A: Netlify Drop (quickest, no coding)

1. Unzip `dicecloud-sheets-site.zip`. You get a folder containing `manifest.json`, `index.html`, `background.html` and more.
2. Go to <https://app.netlify.com/drop>, sign up for a free account, and drag the **folder** onto the page.
3. Netlify gives you an address like `https://something-random-123.netlify.app`. Your install link is that address plus `/manifest.json`.

### Option B: GitHub Pages (easy updates)

1. Create a new GitHub repository, for example `owlbear-dicecloud`, and upload everything from the source zip. Don't upload `node_modules` or `dist`.
2. The included workflow (`.github/workflows/deploy.yml`) tests and builds the extension on every push to `main`, then publishes it to the `gh-pages` branch. GitHub usually turns on Pages for that branch by itself. If it doesn't, open **Settings → Pages**, choose **Deploy from a branch**, and pick `gh-pages` and `/ (root)`.
3. Your install link is `https://YOUR-NAME.github.io/owlbear-dicecloud/manifest.json`.

This copy is published at <https://smkavin.github.io/owlbear-dicecloud/manifest.json>.

Any static host works if it serves the files over HTTPS and sends `Access-Control-Allow-Origin: *`.

## 2. Add it to Owlbear Rodeo

1. Open your Owlbear Rodeo profile, click **Add Extension** (the **+** for a custom extension), paste the install link and add it.
2. Enable it in your room. For a new room, tick it in the Create Room dialog. In an existing room, open the extension menu inside the room.
3. Optional companions from the [extension store](https://extensions.owlbear.rodeo): **Stat Bubbles for D&D** (HP and AC on tokens), **Dice+** (3D dice) and **Initiative Tracker**.

Every player who wants their own sheet just opens the extension from the toolbar. The GM enables it once for the room.

## 3. Use it

- **Import:** paste your DiceCloud character link (`https://dicecloud.com/character/…`). Without a login, the character must be shared as *Anyone with the link can view* (DiceCloud → Sharing).
- **Roll:** click any number or button. **Shift-click** rolls with advantage and **Ctrl-click** (Cmd or Alt) with disadvantage. On touch screens, use the **NRM / ADV / DIS** toggle in the header for the next roll. The people icon cycles who sees your rolls: everyone, the GM, or only you. The die icon rolls a typed formula. Formulas use DiceCloud syntax, so `1d20 + strength.modifier` or `4d6kh3` work.
- **HP:** click the HP box to take damage, heal, set temp HP or set HP. When you drop to 0, death saves appear.
- **Table log:** the Log tab (or *Table log* on the start screen) shows everyone's rolls and messages. Press Enter to send a message, Shift+Enter for a new line. Choose *To the GM only* for a private message. Clear the log from there; the GM can clear it for everyone.
- **Share a description:** open a spell, action, feature or item and press **Share to log**.
- **Healing yourself:** if you were the target of your own healing roll (Lay on Hands, Cure Wounds), press **Heal me** on it in the log.
- **GM:** the token button in the sheet's header (or *Party* on the start screen) opens the Party screen. To deal a player's damage to monsters, select the tokens and press **Apply to selected**, **½** or **×2** on the roll in the log.
- **Spells:** pick a slot when casting. Higher slots upcast automatically. A spell that uses up an item it needs (Find Familiar's component) is still cast without it: the spell shows what's missing, and the log says so with the material it needs. The same goes for ammunition. Slots, Ki and other resources still have to be there.
- **Adding things:** press **+ Add item** (Gear), **+ Add spell** (Spells, or **+ Add** on one spell list), **+ Add feature**, **+ Add action** or **+ Effect** (in the header, for conditions such as Poisoned). Search, press **Add**, and it's on the character in DiceCloud and in Owlbear. *Add to* picks the container or spell list, and **Make your own** makes an item or feature with your own text. Spells from a library come unprepared: open one and tick **Prepared**.
- **Removing things:** open an item, spell, feature or action and press **Remove**. **Undo** on the message brings it back. Parts of something else, such as a weapon's attack or a class's own features, aren't removed on their own.
- **Notes:** in the Notes tab, **+ New note** writes one and **Edit** changes one (title, summary and text; Markdown works). Alignment and gender save when you leave the field or press Enter.
- **Actions that need a number:** some features spend an amount you choose, like Lay on Hands (the *Amount* field in many DiceCloud libraries). Press **Use** and the sheet asks how much, shows what it will spend and stops you going over what's left.
- **Effects that bring choices:** when an action applies an effect with its own buttons, like Arcane Recovery's *Recover Level N Spell Slot*, those buttons appear right under the action in the Actions tab.
- **No wasted uses:** an action that would change nothing is greyed out with the reason, and isn't spent if it's clicked anyway (two quick clicks included). That covers Rage while already raging, Arcane Recovery with no levels left or no used slot to recover, and recovering a slot level that's already full. An action whose effect is on shows *Active*, and an effect is never added twice.
- **Undo a use by hand:** every effect an action applied has an *End* button (using the action again brings it back), even where the library hides DiceCloud's remove button, and an action shows circles for any hidden counter it spends, such as Arcane Recovery Levels. So a use made by mistake is undone with clicks (end the effect, click the use's circle, the level's circle, a slot's circle) instead of a long rest.
- **Ending stuck or repeated effects:** an effect that can't do anything any more (Arcane Recovery with its levels spent but not removed) says why. An effect added twice shows as one chip with ×2, its choices appear once, and *Remove extra* or *End* cleans it up.
- **Initiative:** click INIT. With your token linked, the roll goes straight into the Initiative Tracker; if it isn't linked yet, the sheet tells you how to link it.
- **Rests:** use the buttons at the bottom of the Main tab. A long rest also gives back half your hit dice.
- **Bigger sheet:** the expand icon opens the sheet in a large window.
- **Link your token:** select it and use *Settings → Link the selected token*, or right-click the token.

### With or without a DiceCloud login

| | No login | Logged in (Settings → DiceCloud account) |
|---|---|---|
| Public characters | ✓ | ✓ |
| Private / shared characters | | ✓ |
| HP, slots, resources, uses, items, rests | Tracked in Owlbear, in this browser | Saved to DiceCloud |
| Buffs from actions (Rage and similar), ending buffs, toggles, equipping | Change them in DiceCloud | ✓ |
| Adding from libraries, removing, notes, alignment and gender | Change them in DiceCloud | ✓ |
| Changes made in DiceCloud | Appear live | Appear live |

Without a login, everything you track stays in that browser. **Refresh** (the cloud icon) pulls new stats from DiceCloud, such as after a level-up, and keeps your tracked HP and slots. If you sign in to DiceCloud with Google or Patreon, you can paste a login token instead of a password (Settings explains how). Your login stays in this browser and is only sent to DiceCloud.

If changes made in Owlbear haven't reached DiceCloud (you weren't signed in yet, or DiceCloud refused one), the sheet says so with a banner. Press **Save to DiceCloud** to send them, or **Use DiceCloud's values** to drop them.

## Good to know

- **Targets:** Owlbear tokens don't carry DiceCloud stats, so attacks and spells work like DiceCloud with no target selected. You see the attack total, the damage and the save DC, and the GM applies the damage to monsters (one click with *Apply to selected*). Anything that targets yourself is applied to your sheet, such as Second Wind healing, spending a resource, or a buff like Rage.
- **Ammunition:** pick ammunition for a weapon in DiceCloud. The extension then counts it down.
- **GM-only rolls and messages:** players don't see them in this extension. Owlbear can't send a message to one person, though, so they still reach every player's browser, where the extension hides them. Don't put real secrets in them.
- **History:** the log lives in each player's browser. When someone joins, another player's browser sends them the last 100 cards they're allowed to see. If nobody else is in the room, there's no one to send it.
- **The GM's copy of a private sheet** needs the player in the room with the extension on. To let the GM read it straight from DiceCloud instead, share the character with the GM's DiceCloud account (or make it viewable by link) and have the GM sign in.

## Development

```bash
npm install
npm test          # 159 tests: formulas, actions, triggers, effects, spells, sheet model, tracking, table log, adding and editing, DiceCloud live protocol
npm run build     # outputs dist/ (set BASE_PATH=/repo-name/ when hosting in a sub folder)
npm run dev       # open http://localhost:5173 to use the sheet outside Owlbear
```

The calculation engine re-implements DiceCloud's formula language (parse, compile, roll, reduce). It was checked against DiceCloud's own parser on about 12,000 random formulas.

## License

GPL-3.0-or-later. DiceCloud is by ThaumRystra (GPL-3.0). This extension isn't affiliated with DiceCloud or Owlbear Rodeo.
