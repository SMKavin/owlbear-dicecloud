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
- **Everybody rolls their own saves:** whoever casts a spell only says who has to save. The GM rolls for the monsters, and each player rolls for their own character, on their own screen. The GM can change who rolls what. See [Who rolls saves](#who-rolls-saves).
- **Attacks find their target:** pick a target, and hit or miss is worked out from its Armor Class and the damage comes off by itself, with an Undo for the GM.
- **Automation, each with its own switch:** reactions, recharge, regeneration, concentration saves for monsters, auras, death saves, experience points and more. See [Automation](#automation).
- **Table log and chat, like Roll20:** everyone's rolls go to one log for the whole table, with history for players who join late. Type messages to everyone or to the GM only, and post a spell's, action's, feature's or item's description with **Share to log**. Rolls can be public, GM-only, secret checks (the GM's browser rolls them, so you never see the result) or private. With **Dice+** installed, public rolls are thrown as 3D dice.
- **Link tokens:** right-click a token and choose *Link DiceCloud character*. The token then shows HP and AC through **Stat Bubbles for D&D**. HP changes the GM makes on the token come back to your sheet, and initiative goes into the turn order. *Token picture and size* uploads a picture (or uses your DiceCloud portrait), crops it round or square, and sets how many squares it covers.
- **Character art and your token:** give your character any picture: a small round one on the sheet, and all of it when you click it. Choose its token picture and size, and **Place my token on the map**: the token follows your pointer and goes down where you click, already linked to your sheet.
- **The GM sees every sheet, players only their own:** the GM can open any player's linked token or use the **Party** screen, which lists every player's characters with HP, AC and concentration. Players can only open their own sheets. If DiceCloud won't show a private character to the GM, the player's browser sends the GM a read-only copy, encrypted for the GM.
- **GM damage tools:** on any damage or healing roll in the log, the GM can apply the amount to the selected tokens: full, half (a successful save) or double. What each of them resists, by itself or because of an effect, is worked out for you.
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
- **GM:** **Party** in the bar across the top lists every player's characters. A player's attack at a target takes its damage off by itself. For anything else, select the tokens and press **Apply to selected**, **½** or **×2** on the roll in the log.
- **Pop-out panels:** the button at the right of the bar pops the page you're on out over the map (the log, the turn order, your sheet, and the GM's pages). A sheet opened from a token, the turn order or the party list is such a panel too. Drag a panel by its title bar, and resize it from its corners or its left, right and bottom edges. Escape while dragging puts it back. It stays open while you use the map, remembers where you left it, and comes back after a reload.
- **Spells:** pick a slot when casting. Higher slots upcast automatically, and the effect goes on whoever you say (see [Effects and casting](#effects-and-casting)). A spell that uses up an item it needs (Find Familiar's component) is still cast without it: the spell shows what's missing, and the log says so with the material it needs. The same goes for ammunition. Slots, Ki and other resources still have to be there.
- **Adding things:** press **+ Add item** (Gear), **+ Add spell** (Spells, or **+ Add** on one spell list), **+ Add feature**, **+ Add action** or, in the Features tab, **+ Add effect** (a condition or buff from a DiceCloud library, kept in DiceCloud). Search, press **Add**, and it's on the character in DiceCloud and in Owlbear. *Add to* picks the container or spell list, and **Make your own** makes an item or feature with your own text. Spells from a library come unprepared: open one and tick **Prepared**.
- **Removing things:** open an item, spell, feature or action and press **Remove**. **Undo** on the message brings it back. Parts of something else, such as a weapon's attack or a class's own features, aren't removed on their own.
- **Notes:** in the Notes tab, **+ New note** writes one and **Edit** changes one (title, summary and text; Markdown works). Alignment and gender save when you leave the field or press Enter.
- **Your target:** the bar over your actions says who you're aiming at. Pick somebody there, or right-click a token on the map → **Target**. Without one, the sheet asks after the roll who it was aimed at. You hear whether it hits; the GM sees the numbers.
- **What anyone can do:** at the end of the Actions tab are Dodge, Dash, Disengage, Help, Hide, Grapple, Shove and Ready, each with what it does in a line. The button does the rest: the effect goes on, Stealth is rolled, or the other side rolls against your Athletics.
- **When a roll waits for you:** a save against somebody's spell, a check the GM asks for, a death save or a save to keep concentrating opens a small window on the map with a button to roll it. The same roll is at the top of your sheet. *Settings* can switch the window off.
- **Actions that need a number:** some features spend an amount you choose, like Lay on Hands (the *Amount* field in many DiceCloud libraries). Press **Use** and the sheet asks how much, shows what it will spend and stops you going over what's left.
- **Effects that bring choices:** when an action applies an effect with its own buttons, like Arcane Recovery's *Recover Level N Spell Slot*, those buttons appear right under the action in the Actions tab.
- **No wasted uses:** an action that would change nothing is greyed out with the reason, and isn't spent if it's clicked anyway (two quick clicks included). That covers Rage while already raging, Arcane Recovery with no levels left or no used slot to recover, and recovering a slot level that's already full. An action whose effect is on shows *Active*, and an effect is never added twice.
- **Undo a use by hand:** every effect an action applied has an *End* button (using the action again brings it back), even where the library hides DiceCloud's remove button, and an action shows circles for any hidden counter it spends, such as Arcane Recovery Levels. So a use made by mistake is undone with clicks (end the effect, click the use's circle, the level's circle, a slot's circle) instead of a long rest.
- **Ending stuck or repeated effects:** an effect that can't do anything any more (Arcane Recovery with its levels spent but not removed) says why. An effect added twice shows as one chip with ×2, its choices appear once, and *Remove extra* or *End* cleans it up.
- **Initiative:** click INIT. With your token linked, the roll goes straight into the GM's turn order; if it isn't linked yet, the sheet tells you how to link it. During a fight, a bar on the sheet shows the round and whose turn it is (click it for the whole order, or open **Turn order**). On your turn it has an **End turn** button, and it shows whether you've used your reaction. Owlbear tells you when you're next and when it's your turn.
- **Your character's picture:** click the small round picture to see all of it; the ×, Escape or a click beside it closes it.
- **Art and placing your token:** the picture button in the sheet's header chooses your character art (from your Owlbear images or a link), your token picture and its size. **Place my token on the map** then puts it where you click (Escape cancels), and **Use it on my tokens** changes the picture on the tokens you already have.
- **Rests:** use the buttons at the bottom of the Main tab. A long rest also gives back half your hit dice.
- **Bigger sheet:** the expand icon opens the sheet in a large window.
- **Link your token:** select it and use *Settings → Link the selected token*, or right-click the token.

### Effects and casting

- **Where they are:** the **Effects** box, under your hit points, lists everything that's on your character. Each has its name, the time it has left and what it does in words, green if it helps and red if it doesn't. The button beside it takes it off: **Remove**, or **Stop** for a spell you're concentrating on, or **End** for one of yours on somebody else. Every one of them has an **Undo**.
- **Adding one:** **+ Add effect** in that box opens a list of everything in the 2014 rules. Type a name, part of one, or what it does (`resist fire`, `paralyzed`); spelling mistakes are fine. Some ask for a choice: Hex an ability, Protection from Energy a kind of damage, Exhaustion a level. *Make your own* covers anything else: you say what it does to rolls, AC, speed and so on. A condition or an effect of your own can have **A save ends it**: which save, its DC, and whether it's at the start or the end of each turn. It works without a fight, without a token and without a DiceCloud login.
- **What it changes:** the numbers it changes are green or red, **ADV**, **DIS**, **FAIL** and **+1d4** mark the rolls, and the card in the log says why. Click an effect to change how long it lasts, roll the save against it, or stop counting it. The 2014 rules for combining them hold: the same thing twice counts once, and advantage and disadvantage cancel out.
- **What your DiceCloud sheet counts already** isn't counted twice: your own Rage, a Cloak of Protection you wear, a passive feature such as Aura of Protection. The effect says so.
- **Extra dice that depend on the moment** (Hex against the cursed target, a smite on this hit, Bardic Inspiration, Guidance) are offered as buttons right after the roll, and go to the same target.
- **Casting:** a spell on yourself, such as Shield or Mage Armor, goes on by itself. For the others the sheet asks who they're on. If they can save against it, nobody's save is rolled for them: see [Who rolls saves](#who-rolls-saves). Once everyone has rolled, the damage and the effect go to whoever it got, and you hear how it went. A spell on a place (Web, Moonbeam) is kept with its caster, and anyone in it can be added. If the spell deals or heals something your sheet doesn't roll itself, a button for its dice comes with the card. Features such as Rage, Patient Defense or Bardic Inspiration work the same way when you press **Use**.
- **Concentration:** one spell at a time. Casting another ends the first, for everyone it's on, and so do dropping to 0 hit points, a failed Constitution save after damage, or **Stop concentrating**.
- **Time:** in a fight, effects count down on the right turns. When it ends, whatever lasts longer than a minute stays on the character. A short rest takes an hour off what's left, a long rest eight, and the GM can let time pass for everyone.
- **On others:** players put effects on their own characters freely, whoever they're from. On anyone else they have to come from their own character.
- **To switch it off:** *Settings → Rolling* has *Count what's on my character in its rolls, AC, speed and hit points*, and *Put a spell's effect on somebody after casting it*.

### Who rolls saves

Whoever casts a spell, or breathes fire, only says who has to save.

1. **Monsters:** the GM gets a card at the top of the turn order with everyone it's about. **Roll 3 saves** rolls for the monsters, with their bonuses, Magic Resistance and what's on them. The GM can also click who saved. With the turn order closed, the card opens in a small window on the map.
2. **Characters:** each player gets a window on the map with a button to roll, and the same roll at the top of their sheet. It uses their own sheet, with advantage or disadvantage if they say so. The GM can roll for a player who isn't there.
3. **What follows:** once everyone has rolled, the damage comes off (half for those who saved, if the spell says so) and the effect goes on those who failed. The GM has an **Undo**, and can change any result first.

The GM's *Settings → Who rolls saves* changes any of this: monsters' saves by the GM, by whoever cast the spell, or at once by themselves; characters' saves by their players, by the GM, or at once; whether players see the DC; whether damage and effects go on by themselves; and whether players hear how their spell went.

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
  - **Surprise**, before the fight or in its first round, is for ambushes. It rolls Stealth for the monsters that hid, or asks the players for theirs, and compares it with the other side's passive Perception. Whoever notices nobody is marked *Surprised* until their first turn is over. You can change who that is first.
  - **Legendary and lair actions** show up between turns, with how many are left this round. A legendary creature that fails a save offers its Legendary Resistance.
  - **Reaction** on a row marks that creature's reaction as used until its next turn. A Shield spell or a stat block's reaction marks it by itself.
  - Type `7` (damage) or `+5` (healing) in a creature's HP. The current monster's stat block opens under it, with every attack, save and check one click from a roll.
  - A bar above the order reveals the hidden monsters in the fight, an encounter at a time or all at once.
  - **End the fight** (in ⋮) has **Undo**. Once every monster is down, a button for it shows over the order.
- **Effects:** **+ Effect** on a row, on a monster's sheet or in the party list opens the same list as on the sheets ([Effects and casting](#effects-and-casting)), and **Effect** under the order is for several creatures at once. Choose who it's from (whoever's turn it is, when that fits) and who it's on. **Cast it** then rolls its attack and its damage and asks for the saves ([Who rolls saves](#who-rolls-saves)); **Just put it on** skips all that. After that it takes care of itself:
  - It counts down at the start or end of the right turns, and ends when its time is up, when its caster stops concentrating or drops to 0, or when the rules say so: Sleep when the target is hurt, Invisibility when it attacks, Sanctuary when it harms somebody.
  - What's due on a turn is listed above the order: the save that ends Hold Person, Moonbeam's damage. One click rolls it and does what follows.
  - Monsters' attacks, saves, checks, AC, speed and damage count what's on them as characters' do, and rows say when attackers have advantage against someone or when it can't act.
  - An effect marked *Only I see it* (for creatures in the turn order) shows players no more than that something secret counted.
- **Conditions:** **+ Condition** on a row, or a monster's sheet. With **Condition Markers**, a condition goes on as its marker, which players see on the map, and an effect's markers (Blessed, Hexed…) stay on the tokens while it lasts. Markers added with Condition Markers' own menu show here too, and count. Taking a marker off ends the condition here as well. Concentration puts its *Concentrating* marker on the token. Revealing a monster reveals its markers.
- **Monster sheets:** right-click a monster → **Monster sheet** (it opens as a panel), or open it from the turn order or an encounter. Damage takes its type into account, so resistances, immunities and vulnerabilities apply, and temp HP goes first. Every attack rolls with a click, and so does what its actions do to people: the purple buttons (**Frightful Presence…**, **18d6 fire…**, **Prone…**) ask who it's on. Your players roll their saves, then the damage comes off (half for whoever saves) and the condition goes on whoever fails, with its duration and the save that ends it. Choose a **target** over its actions, and its attacks are compared with that creature's AC. You can also heal, set temp HP and undo. Conditions, concentration (with the save's DC when damage comes in), legendary actions and uses per day are all there.
- **The party:** the buttons at the top of **Party** and in the turn order are for everyone at once.
  - **Ask for a roll:** a skill check, save or ability check, with a DC if you like. Each player gets a button to roll it, and the results come together on your page, with whether the group made it. **Roll in secret for them** uses the bonuses from their sheets, and nobody knows you rolled.
  - **Rest:** each player takes the short or long rest with one click on their screen.
  - **Time passes:** a minute, ten minutes, an hour or eight come off every effect on the party and on the map's monsters.
  - The list shows each character's passive Perception, Insight and Investigation, and their saves.
- **HP and AC on the map:** monsters keep their HP and AC on their token in Stat Bubbles' format, marked hidden from players, so **Stat Bubbles for D&D** draws them for you, at the right size whatever the zoom. Without Stat Bubbles, the extension draws its own HP bar and AC badge, on your screen only.
- **Your rolls:** under the turn order, *Who sees your rolls* sets how much of your rolls players get: nothing, only that you rolled, the totals, the dice, or everything. The box next to it rolls any formula, and so does the roll box in the **Log** (as the DM, shared the same way). In the **Log**, click a result to change it. Players' copies change too, marked as changed, without the old number. **Secret** lists the rolls players didn't see in full.

### Automation

*Settings → Automation* has a switch for each of these. They're all on to begin with. **Choose what's done by itself**, under the turn order, opens the list too. Whatever takes off hit points or puts something on somebody has an **Undo** at the top of the turn order.

| | What it does |
|---|---|
| Attacks go to their target | Compares the attack with the target's AC and takes off the damage |
| Breath weapons are marked as used | Uses up *Recharge 5–6* and *3/Day*, and rolls to recharge at the start of the monster's turn |
| Players can end their own turn | An **End turn** button on their sheet |
| A ring on the map | Around whoever's turn it is |
| Reactions | Marks them as used until the creature's next turn |
| Legendary actions | Points out legendary actions, lair actions and Legendary Resistance at the right moment |
| Stealth | After a Stealth check, tells the GM who notices, by passive Perception |
| Auras | Asks for the save when a character starts its turn close enough, by the distance on the map (a ghast's Stench) |
| Concentration | Asks for a monster's Constitution save when it's hurt, with the DC worked out |
| Traits | Regeneration, Undead Fortitude, Relentless and Evasion |
| Down on the map | Crosses out monsters at 0 hit points |
| 0 hit points | Characters fall unconscious, damage counts as a failed death save, and healing wakes them |
| Experience points | Adds up what the fallen monsters are worth, and each character's share |

**Where things are kept:** your own monsters in your browser (IndexedDB: export them now and then if you'd hate to lose them). A monster on the map keeps its HP, conditions and notes on its token. The fight and the encounters are saved on the scene, and turn changes are also sent straight to every player. Nothing is kept in the room's metadata, which Owlbear limits to 16 KB for all extensions together.

## Good to know

- **Targets:** DiceCloud itself doesn't know who's on the map, so the dice are DiceCloud's and the target is this extension's: it compares the attack with the target's AC in the GM's browser, and takes off the damage. Anything that targets yourself is applied to your sheet, such as Second Wind healing, spending a resource, or a buff like Rage.
- **The GM's browser does the work:** saves, damage on monsters and the turn order need the GM in the room, with one tab open. Without them, attacks and spells still roll as they do in DiceCloud.
- **Ammunition:** pick ammunition for a weapon in DiceCloud. The extension then counts it down.
- **What effects leave to you:** things only people at the table can judge, such as whether a charmed creature sees its charmer or who stands within 10 feet of a paladin. They're written on the effect, and marked with a question mark where they might change a roll (*ADV?*).
- **What players can't get at:** Owlbear sends every message to every player's browser, so the extension doesn't just hide secrets on screen.
  - A roll or message for the GM is encrypted with a key that only the GM's browser has. Other players' browsers can't read it.
  - Secret checks are rolled in the GM's browser, so the result never reaches the player.
  - Of the GM's own rolls, players' browsers get only the parts the GM chose to show. That goes for monsters' saves too: the caster hears who saved, not what was rolled. A DC the GM keeps to themselves isn't sent.
  - Monster stat blocks and your own monsters stay in the GM's browser.
  - The GM's copy of a private sheet is encrypted for the GM too. Characters' HP, AC, and the slots and uses the GM's copy follows aren't: they go out as they are.
  - Hidden monsters (and their names on the spells they cast), monster HP, encounters with their notes and secret effects are kept from players' screens, not locked away. They're in the scene data every browser gets (as with any token hidden with Owlbear's own *Hide*), so a player digging in their browser's developer tools could find them. Nothing in Owlbear or in this extension shows them to players.
- **If no GM is online,** a roll for the GM stays in your browser (the card says so), and the GM gets it from your browser when they join. Secret checks need the GM in the room.
- **History:** the log lives in each player's browser. When someone joins, another player's browser sends them the last 100 cards they're allowed to see. If nobody else is in the room, there's no one to send it.
- **After an update,** reload the room in every tab that's open, players' too: a tab keeps the old version's background part until then. The extension says so at its top when it notices.
- **The GM's copy of a private sheet** needs the player in the room with the extension on. To let the GM read it straight from DiceCloud instead, share the character with the GM's DiceCloud account (or make it viewable by link) and have the GM sign in.

## Development

```bash
npm install
npm test          # 629 tests: formulas, actions, triggers, effects, every spell and every entry of the effects library, sheet model, tracking, table log, adding and editing, DiceCloud live protocol, monsters and what their actions do to people, turn order, encounters, conditions, what effects do to rolls and AC, rolls whose sheet was closed, panels, rolling from the log, roll privacy, who rolls saves, attacks on a target, and everything that is done by itself
npm run lint      # ESLint
npm run build     # outputs dist/ (set BASE_PATH=/repo-name/ when hosting in a sub folder)
npm run dev       # open http://localhost:5173 to use the sheet outside Owlbear
```

The calculation engine re-implements DiceCloud's formula language (parse, compile, roll, reduce). It was checked against DiceCloud's own parser on about 12,000 random formulas.

## License

GPL-3.0-or-later. DiceCloud is by ThaumRystra (GPL-3.0). This extension isn't affiliated with DiceCloud or Owlbear Rodeo.

The effects library states what the 2014 rules' conditions, spells, features and items do as facts (level, time, dice, saves) in the extension's own short words. For what's in the free rules it was checked against the System Reference Document 5.1 by Wizards of the Coast LLC, which is under CC BY 4.0. The full text of a spell or feature comes from your own DiceCloud sheet.

The monster data comes from books under open licences (SRD 5.1 and 5.2 and the Black Flag reference under CC BY 4.0, and Kobold Press and EN Publishing books under the OGL 1.0a), collected by [Open5e](https://open5e.com). Monster token pictures are icons by Lorc and Delapouite from [game-icons.net](https://game-icons.net) (CC BY 3.0). See [public/monsters/CREDITS.md](public/monsters/CREDITS.md) and [LICENSE-OGL.txt](public/monsters/LICENSE-OGL.txt). `scripts/build-monsters.py` rebuilds the data from Open5e's files.
