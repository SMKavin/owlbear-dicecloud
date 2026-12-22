# DiceCloud Sheets for Owlbear Rodeo

An Owlbear Rodeo extension that brings your [DiceCloud](https://dicecloud.com) (v2) character into the room. You can roll and play straight from the sheet:

- **The whole sheet:** ability scores, saves, skills, proficiencies, actions, spells, inventory, features, notes, buffs and toggles. DiceCloud computes the numbers, so they match your sheet.
- **Roll anything:** checks, saves, initiative, death saves, hit dice, attacks, damage and spells. Actions run the same way DiceCloud runs them:
  - attack rolls, crits that double the damage dice, and saving throw DCs
  - spells cast with a chosen slot, upcasting included (`slotLevel` formulas work), or as rituals
  - roll variables, branches (hit, miss, choices), triggers and ammunition
  - spending resources and uses
- **Track your play:** HP and temp HP (temp HP is used up first, like in DiceCloud), spell slots, resources such as Ki or Superiority Dice, uses, item quantities, short and long rests, death saves (using your character's own DiceCloud death-save counters when it has them) and concentration (the sheet asks for the Constitution save when you take damage).
- **Every effect of the 2014 rules, and it counts:** all 15 conditions (exhaustion level by level), 522 spells, class features, potions, magic items, poisons, cover and other situations. Search one, say who it's on, and the sheet changes with it: attacks, damage, checks, saves, AC, speed, resistances, hit points and ability scores. Casting a spell puts its effect where it belongs. It works the same on your sheet, in the turn order and on monsters. See [Effects and casting](#effects-and-casting).
- **Table log and chat, like Roll20:** everyone's rolls go to one log for the whole table, with history for players who join late. Type messages to everyone or to the GM only, and post a spell's, action's, feature's or item's description with **Share to log**. Rolls can be public, GM-only, secret checks (the GM's browser rolls them, so you never see the result) or private. With **Dice+** installed, public rolls are thrown as 3D dice.
- **Link tokens:** right-click a token and choose *Link DiceCloud character*. The token then shows HP and AC through **Stat Bubbles for D&D**. HP changes the GM makes on the token come back to your sheet, and initiative goes into the turn order. *Token picture and size* uploads a picture (or uses your DiceCloud portrait), crops it round or square, and sets how many squares it covers.
- **Character art and your token:** give your character any picture: a small round one on the sheet, and all of it when you click it. Choose its token picture and size, and **Place my token on the map**: the token follows your pointer and goes down where you click, already linked to your sheet.
- **The GM sees every sheet, players only their own:** the GM can open any player's linked token or use the **Party** screen, which lists every player's characters with HP, AC and concentration. Players can only open their own sheets. If DiceCloud won't show a private character to the GM, the player's browser sends the GM a read-only copy, encrypted for the GM.
- **GM damage tools:** on any damage or healing roll in the log, the GM can apply the amount to the selected tokens: full, half (a successful save) or double. What each of them resists, by itself or because of an effect, counts by itself.
- **DiceCloud login to save changes:** opens private characters and saves every change back to DiceCloud: HP, temp HP, uses, slots, resources, items and rests, as well as buffs such as Rage starting and ending. It also turns on live updates both ways: edit the sheet in DiceCloud and Owlbear updates within a second.
- **DM tools for running fights:** a library of 3,146 monsters and your own, encounters set up on the map ahead of time (hidden until you reveal them), a turn order the whole table sees, effects that follow their saves, durations and concentration, pop-out panels you can move and resize over the map, and rolls that players see only as much of as you choose. Works with **Stat Bubbles**, **Condition Markers** and **Map Location Keys**. See [Running the game](#4-running-the-game-dm-tools).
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
3. Optional companions from the [extension store](https://extensions.owlbear.rodeo):
   - **Stat Bubbles for D&D**: HP and AC on tokens, characters' and (for the GM only) monsters'.
   - **Condition Markers**: conditions and effects as small pictures on tokens, which everyone sees on the map.
   - **Map Location Keys**: notes on places on the map, which encounters can be linked to.
   - **Dice+**: 3D dice.

   Owlbear's own **Initiative Tracker** isn't needed: this extension has its own turn order. If it's in the room as well, tokens have two entries in their menu: its own *Add to Initiative*, and this extension's *Add to turn order*. Both add the token here (*Settings → DM tools* can switch the first one off), but only the second shows what it did. To send rolls to it too, turn on *Settings → Also send initiative rolls to Owlbear's Initiative Tracker extension*.

Every player who wants their own sheet just opens the extension from the toolbar. The GM enables it once for the room.

## 3. Use it

- **Import:** paste your DiceCloud character link (`https://dicecloud.com/character/…`). Without a login, the character must be shared as *Anyone with the link can view* (DiceCloud → Sharing).
- **Roll:** click any number or button. **Shift-click** rolls with advantage and **Ctrl-click** (Cmd or Alt) with disadvantage. On touch screens, use the **NRM / ADV / DIS** toggle in the header for the next roll. The people icon cycles who sees your rolls: everyone, the GM, secret checks (checks and saves are rolled by the GM's browser and you only see that you rolled; other rolls go to the GM), or only you. The die icon rolls a typed formula. Formulas use DiceCloud syntax, so `1d20 + strength.modifier` or `4d6kh3` work.
- **HP:** click the HP box to take damage, heal, set temp HP or set HP. When you drop to 0, death saves appear.
- **Rolls finish even if you close the sheet:** 3D dice take a few seconds, and the roll lands in the log with those dice whatever you close meanwhile. The one exception is a roll that's asking you to choose something: closing it then drops the roll, and says so.
- **Table log:** **Log** in the bar across the top shows everyone's rolls and messages. Roll from its roll box: type a formula like `1d20+5` and press Enter, or click a die. With your character open, rolls use DiceCloud formulas, so your character's values work (`1d20 + dexterity.modifier`); with none open, they're plain dice under your name. The choice beside the dice says who sees them, the same choice as on your sheet. Typing `/r 2d6+3` in the message box rolls too, like Roll20. Press Enter to send a message, Shift+Enter for a new line. Choose *To the GM only* for a private message. Clear the log from there; the GM can clear it for everyone.
- **Share a description:** open a spell, action, feature or item and press **Share to log**.
- **Healing yourself:** if you were the target of your own healing roll (Lay on Hands, Cure Wounds), press **Heal me** on it in the log.
- **GM:** **Party** in the bar across the top lists every player's characters. To deal a player's damage to monsters, select the tokens and press **Apply to selected**, **½** or **×2** on the roll in the log.
- **Pop-out panels:** the button at the right of the bar pops the page you're on out over the map (the log, the turn order, your sheet, and the GM's pages). A sheet opened from a token, the turn order or the party list is such a panel too. Drag a panel by its title bar, and resize it from its corners or its left, right and bottom edges. Escape while dragging puts it back. It stays open while you use the map, remembers where you left it, and comes back after a reload.
- **Spells:** pick a slot when casting. Higher slots upcast automatically, and the effect goes on whoever you say (see [Effects and casting](#effects-and-casting)). A spell that uses up an item it needs (Find Familiar's component) is still cast without it: the spell shows what's missing, and the log says so with the material it needs. The same goes for ammunition. Slots, Ki and other resources still have to be there.
- **Adding things:** press **+ Add item** (Gear), **+ Add spell** (Spells, or **+ Add** on one spell list), **+ Add feature**, **+ Add action** or, in the Features tab, **+ Add effect** (a condition or buff from a DiceCloud library, kept in DiceCloud). Search, press **Add**, and it's on the character in DiceCloud and in Owlbear. *Add to* picks the container or spell list, and **Make your own** makes an item or feature with your own text. Spells from a library come unprepared: open one and tick **Prepared**.
- **Removing things:** open an item, spell, feature or action and press **Remove**. **Undo** on the message brings it back. Parts of something else, such as a weapon's attack or a class's own features, aren't removed on their own.
- **Notes:** in the Notes tab, **+ New note** writes one and **Edit** changes one (title, summary and text; Markdown works). Alignment and gender save when you leave the field or press Enter.
- **Actions that need a number:** some features spend an amount you choose, like Lay on Hands (the *Amount* field in many DiceCloud libraries). Press **Use** and the sheet asks how much, shows what it will spend and stops you going over what's left.
- **Effects that bring choices:** when an action applies an effect with its own buttons, like Arcane Recovery's *Recover Level N Spell Slot*, those buttons appear right under the action in the Actions tab.
- **No wasted uses:** an action that would change nothing is greyed out with the reason, and isn't spent if it's clicked anyway (two quick clicks included). That covers Rage while already raging, Arcane Recovery with no levels left or no used slot to recover, and recovering a slot level that's already full. An action whose effect is on shows *Active*, and an effect is never added twice.
- **Undo a use by hand:** every effect an action applied has an *End* button (using the action again brings it back), even where the library hides DiceCloud's remove button, and an action shows circles for any hidden counter it spends, such as Arcane Recovery Levels. So a use made by mistake is undone with clicks (end the effect, click the use's circle, the level's circle, a slot's circle) instead of a long rest.
- **Ending stuck or repeated effects:** an effect that can't do anything any more (Arcane Recovery with its levels spent but not removed) says why. An effect added twice shows as one chip with ×2, its choices appear once, and *Remove extra* or *End* cleans it up.
- **Initiative:** click INIT. With your token linked, the roll goes straight into the GM's turn order; if it isn't linked yet, the sheet tells you how to link it. During a fight, a bar over the sheet shows the round and whose turn it is (click it for the whole order, or open **Turn order**), and Owlbear tells you when it's your turn.
- **Your character's picture:** click the small round picture to see all of it; the ×, Escape or a click beside it closes it.
- **Art and placing your token:** the picture button in the sheet's header chooses your character art (from your Owlbear images or a link), your token picture and its size. **Place my token on the map** then puts it where you click (Escape cancels), and **Use it on my tokens** changes the picture on the tokens you already have.
- **Rests:** use the buttons at the bottom of the Main tab. A long rest also gives back half your hit dice.
- **Bigger sheet:** the expand icon opens the sheet in a large window.
- **Link your token:** select it and use *Settings → Link the selected token*, or right-click the token.

### Effects and casting

- **Adding one:** **+ Effect** under your hit points opens a list of everything in the 2014 rules. Type a name, part of one, or what it does (`resist fire`, `paralyzed`); spelling mistakes are fine. Some ask for a choice: Hex an ability, Protection from Energy a kind of damage, Exhaustion a level. *Make your own* covers anything else: you say what it does to rolls, AC, speed and so on. A condition or an effect of your own can have **A save ends it**: which save, its DC, and whether it's at the start or the end of each turn. It works without a fight, without a token and without a DiceCloud login.
- **What it does:** each effect is a chip under your hit points with the time it has left. The numbers it changes are green or red, **ADV**, **DIS**, **FAIL** and **+1d4** mark the rolls, and the card in the log says why. Click a chip to read what it does, change how long it lasts, roll the save against it, end it, or stop counting it. The 2014 rules for combining them hold: the same thing twice counts once, and advantage and disadvantage cancel out.
- **What your DiceCloud sheet counts already** isn't counted twice: your own Rage, a Cloak of Protection you wear, a passive feature such as Aura of Protection. Its chip has a dashed edge.
- **Extra dice that depend on the moment** (Hex against the cursed target, a smite on this hit, Bardic Inspiration, Guidance) are offered as buttons right after the roll.
- **Casting:** a spell on yourself, such as Shield or Mage Armor, goes on by itself. For the others the sheet asks who they're on. If the target gets a save, the GM's turn order asks for it: **Roll the saves**, or click who saved. A spell on a place (Web, Moonbeam) is kept with its caster, and anyone in it can be added. If the spell deals or heals something your sheet doesn't roll itself, a button for its dice comes with the card. Features such as Rage, Patient Defense or Bardic Inspiration work the same way when you press **Use**.
- **Concentration:** one spell at a time. Casting another ends the first, for everyone it's on, and so do dropping to 0 hit points, a failed Constitution save after damage, or **Stop concentrating**.
- **Time:** in a fight, effects count down on the right turns. When it ends, whatever lasts longer than a minute stays on the character. A short rest takes an hour off what's left, a long rest eight, and the rest you end with a click.
- **On others:** players put effects on their own characters freely, whoever they're from. On anyone else they have to come from their own character.
- **To switch it off:** *Settings → Rolling* has *Count what's on my character in its rolls, AC, speed and hit points*, and *Put a spell's effect on somebody after casting it*.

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

## 4. Running the game (DM tools)

As the GM, the bar across the top of the extension has **Turn order**, **Encounters**, **Monsters**, **Party** and **Log** next to your **Sheet**. The button at its right pops the page you're on out as a panel over the map. *Settings → DM tools* has the options below.

- **Monsters:** search 3,146 stat blocks by name, and filter by CR, type, size and book. **Add to map** puts as many as you want on the map, each with its own HP and number (Goblin 1, Goblin 2). They go on **hidden**, so only you see them, and *in* can put them straight into an encounter, a new one if you like. Right-click any token for **Make a monster** to give it a stat block. **Duplicate monster**, or Owlbear's own copy, makes one with its own HP, conditions and place in the turn order.
- **Your own monsters:** **+ New monster** opens a form, or a JSON editor if you prefer. **Copy and change** starts from any monster in the library. **Import** checks a JSON file and lists any problems before adding anything. It shows a template too. **Export** saves yours, for a backup or for another browser. Your monsters work like the library's ones.
- **Encounters:** set up a map ahead of time. Put its monsters on it hidden, select them, and press **Make an encounter** (or right-click them → **Encounter…**). An encounter next to a Map Location Key is named after it and shows its notes; you can link one by hand too. When the party meets them, press **Add to fight** (their initiative is rolled) and **Reveal**. Each card shows how it stands (hidden, partly revealed, revealed, in the fight, defeated), its monsters with their HP, and XP and difficulty for your party (2014 rules, levels from the players' sheets). Monsters on the map that aren't in an encounter are listed underneath.
- **The turn order, for everyone:** players see the round, whose turn it is, who's next, conditions and effects, characters' HP and AC, and how hurt monsters look (unhurt, hurt, bloodied, down). They don't see monster HP or stats, hidden monsters, or effects marked *Only I see it*. While a hidden monster acts, players see the round with nobody's turn marked. Changes reach players straight away.
  - **Add** the selected tokens, the **Party**, an **Encounter**, or **Other** (lair actions, a trap, a timer). Or right-click a token → **Add to turn order**, which opens the turn order and points out the new row. For a token in it, the same entry says **Remove from turn order**.
  - Click a character's name to open their sheet. **Remove from the turn order** (in ⋮) has **Undo**, and *Take out the monsters that are down* clears the fallen in one go.
  - Players roll initiative on their sheets and it lands here; monsters roll when they join. For characters still without one, **Roll it** rolls with their sheet's bonus. Click a number to change it, and use *Move up* or *Move down* in someone's ⋮ menu to move them. **Start fight**, then **Next turn** (or the N key) and back (B). Monsters at 0 HP, and anyone set to skip, are passed over.
  - Type `7` (damage) or `+5` (healing) in a creature's HP. The current monster's stat block opens under it, with every attack, save and check one click from a roll.
  - A bar above the order reveals the hidden monsters in the fight, an encounter at a time or all at once.
  - **End the fight** (in ⋮) has **Undo**.
- **Effects:** **+ Effect** on a row, on a monster's sheet or in the party list opens the same list as on the sheets ([Effects and casting](#effects-and-casting)), and **Effect** under the order is for several creatures at once. Choose who it's from (whoever's turn it is, when that fits) and who it's on. For a spell you can also roll its attack, the targets' saves and its damage there, all in one go. Then it takes care of itself:
  - It counts down at the start or end of the right turns, and ends when its time is up, when its caster stops concentrating or drops to 0, or when the rules say so: Sleep when the target is hurt, Invisibility when it attacks, Sanctuary when it harms somebody.
  - What's due on a turn is listed above the order: the save that ends Hold Person, Moonbeam's damage. One click rolls it and does what follows.
  - Monsters' attacks, saves, checks, AC, speed and damage count what's on them as characters' do, and rows say when attackers have advantage against someone or when it can't act.
  - An effect marked *Only I see it* shows players no more than that something secret counted.
- **Conditions:** **+ Condition** on a row, or a monster's sheet. With **Condition Markers**, a condition goes on as its marker, which players see on the map, and an effect's markers (Blessed, Hexed…) stay on the tokens while it lasts. Markers added with Condition Markers' own menu show here too, and count. Taking a marker off ends the condition here as well. Concentration puts its *Concentrating* marker on the token. Revealing a monster reveals its markers.
- **Monster sheets:** right-click a monster → **Monster sheet** (it opens as a panel), or open it from the turn order or an encounter. Damage takes its type into account, so resistances, immunities and vulnerabilities apply, and temp HP goes first. Every attack rolls with a click, and so does what its actions do to people: the purple buttons (**Frightful Presence…**, **18d6 fire…**, **Prone…**) ask who it's on, roll their saves, take the damage off (half for whoever saves), and put the condition on whoever fails, with its duration and the save that ends it. You can also heal, set temp HP and undo. Conditions, concentration (with the save's DC when damage comes in), legendary actions and uses per day are all there.
- **HP and AC on the map:** monsters keep their HP and AC on their token in Stat Bubbles' format, marked hidden from players, so **Stat Bubbles for D&D** draws them for you, at the right size whatever the zoom. Without Stat Bubbles, the extension draws its own HP bar and AC badge, on your screen only.
- **Your rolls:** under the turn order, *Who sees your rolls* sets how much of your rolls players get: nothing, only that you rolled, the totals, the dice, or everything. The box next to it rolls any formula, and so does the roll box in the **Log** (as the DM, shared the same way). In the **Log**, click a result to change it. Players' copies change too, marked as changed, without the old number. **Secret** lists the rolls players didn't see in full.

**Where things are kept:** your own monsters in your browser (IndexedDB: export them now and then if you'd hate to lose them). A monster on the map keeps its HP, conditions and notes on its token. The fight and the encounters are saved on the scene, and turn changes are also sent straight to every player. Nothing is kept in the room's metadata, which Owlbear limits to 16 KB for all extensions together.

## Good to know

- **Targets:** Owlbear tokens don't carry DiceCloud stats, so attacks and spells work like DiceCloud with no target selected. You see the attack total, the damage and the save DC, and the GM applies the damage to monsters (one click with *Apply to selected*). Who a spell's effect is on is asked after the roll. Anything that targets yourself is applied to your sheet, such as Second Wind healing, spending a resource, or a buff like Rage.
- **Ammunition:** pick ammunition for a weapon in DiceCloud. The extension then counts it down.
- **What effects leave to you:** things only people at the table can judge, such as whether a charmed creature sees its charmer or who stands within 10 feet of a paladin. They're written on the effect, and marked with a question mark where they might change a roll (*ADV?*).
- **What players can't get at:** Owlbear sends every message to every player's browser, so the extension doesn't just hide secrets on screen.
  - A roll or message for the GM is encrypted with a key that only the GM's browser has. Other players' browsers can't read it.
  - Secret checks are rolled in the GM's browser, so the result never reaches the player.
  - Of the GM's own rolls, players' browsers get only the parts the GM chose to show.
  - Monster stat blocks and your own monsters stay in the GM's browser.
  - The GM's copy of a private sheet is encrypted for the GM too. Characters' HP, AC, and the slots and uses the GM's copy follows aren't: they go out as they are.
  - Hidden monsters, monster HP, encounters with their notes and secret effects are kept from players' screens, not locked away. They're in the scene data every browser gets (as with any token hidden with Owlbear's own *Hide*), so a player digging in their browser's developer tools could find them. Nothing in Owlbear or in this extension shows them to players.
- **If no GM is online,** a roll for the GM stays in your browser (the card says so), and the GM gets it from your browser when they join. Secret checks need the GM in the room.
- **History:** the log lives in each player's browser. When someone joins, another player's browser sends them the last 100 cards they're allowed to see. If nobody else is in the room, there's no one to send it.
- **After an update,** reload the room in every tab that's open, players' too: a tab keeps the old version's background part until then. The extension says so at its top when it notices.
- **The GM's copy of a private sheet** needs the player in the room with the extension on. To let the GM read it straight from DiceCloud instead, share the character with the GM's DiceCloud account (or make it viewable by link) and have the GM sign in.

## Development

```bash
npm install
npm test          # 502 tests: formulas, actions, triggers, effects, every spell and every entry of the effects library, sheet model, tracking, table log, adding and editing, DiceCloud live protocol, monsters and what their actions do to people, turn order, encounters, conditions, what effects do to rolls and AC, rolls whose sheet was closed, panels, rolling from the log, roll privacy
npm run lint      # ESLint
npm run build     # outputs dist/ (set BASE_PATH=/repo-name/ when hosting in a sub folder)
npm run dev       # open http://localhost:5173 to use the sheet outside Owlbear
```

The calculation engine re-implements DiceCloud's formula language (parse, compile, roll, reduce). It was checked against DiceCloud's own parser on about 12,000 random formulas.

## License

GPL-3.0-or-later. DiceCloud is by ThaumRystra (GPL-3.0). This extension isn't affiliated with DiceCloud or Owlbear Rodeo.

The effects library states what the 2014 rules' conditions, spells, features and items do as facts (level, time, dice, saves) in the extension's own short words. For what's in the free rules it was checked against the System Reference Document 5.1 by Wizards of the Coast LLC, which is under CC BY 4.0. The full text of a spell or feature comes from your own DiceCloud sheet.

The monster data comes from books under open licences (SRD 5.1 and 5.2 and the Black Flag reference under CC BY 4.0, and Kobold Press and EN Publishing books under the OGL 1.0a), collected by [Open5e](https://open5e.com). Monster token pictures are icons by Lorc and Delapouite from [game-icons.net](https://game-icons.net) (CC BY 3.0). See [public/monsters/CREDITS.md](public/monsters/CREDITS.md) and [LICENSE-OGL.txt](public/monsters/LICENSE-OGL.txt). `scripts/build-monsters.py` rebuilds the data from Open5e's files.
