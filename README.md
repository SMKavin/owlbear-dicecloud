# DiceCloud Sheets for Owlbear Rodeo

An Owlbear Rodeo extension that brings your [DiceCloud](https://dicecloud.com) (v2) character into the room. You can roll and play straight from the sheet:

- **The whole sheet:** ability scores, saves, skills, proficiencies, actions, spells, inventory, features, notes, buffs and toggles. DiceCloud computes the numbers, so they match your sheet.
- **Roll anything:** checks, saves, initiative, death saves, hit dice, attacks, damage and spells. Actions run the same way DiceCloud runs them:
  - attack rolls, crits that double the damage dice, and saving throw DCs
  - spells cast with a chosen slot, upcasting included (`slotLevel` formulas work), or as rituals
  - roll variables, branches (hit, miss, choices), triggers and ammunition
  - spending resources and uses
- **Track your play:** HP and temp HP (temp HP is used up first, like in DiceCloud), spell slots, resources such as Ki or Superiority Dice, uses, item quantities, short and long rests, and death saves.
- **Share rolls with the table:** everyone gets a roll log and notifications. Rolls can be public, GM-only or private. With **Dice+** installed, rolls are thrown as 3D dice.
- **Link tokens:** right-click a token and choose *Link DiceCloud character*. The token then shows HP and AC through **Stat Bubbles for D&D**. HP changes the GM makes on the token come back to your sheet, initiative goes into the **Initiative Tracker**, and anyone can open the sheet from the token.
- **Optional DiceCloud login:** opens private characters and saves every change back to DiceCloud. It also turns on live updates both ways: edit the sheet in DiceCloud and Owlbear updates within a second.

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
- **Spells:** pick a slot when casting. Higher slots upcast automatically.
- **Rests:** use the buttons at the bottom of the Main tab. A long rest also gives back half your hit dice.
- **Bigger sheet:** the expand icon opens the sheet in a large window.
- **Link your token:** select it and use *Settings → Link the selected token*, or right-click the token.

### With or without a DiceCloud login

| | No login | Logged in (Settings → DiceCloud account) |
|---|---|---|
| Public characters | ✓ | ✓ |
| Private / shared characters | | ✓ |
| HP, slots, resources, uses, items, rests | Tracked in Owlbear, in this browser | Saved to DiceCloud |
| Toggles, equipping, attunement, ending buffs | Change them in DiceCloud | ✓ |
| Changes made in DiceCloud | Appear live | Appear live |

Without a login, everything you track stays in that browser. **Refresh** (the cloud icon) pulls new stats from DiceCloud, such as after a level-up, and keeps your tracked HP and slots. If you sign in to DiceCloud with Google or Patreon, you can paste a login token instead of a password (Settings explains how). Your login stays in this browser and is only sent to DiceCloud.

## Good to know

- **Targets:** Owlbear tokens don't carry DiceCloud stats, so attacks and spells work like DiceCloud with no target selected. You see the attack total, the damage and the save DC, and the GM applies the damage to monsters. Anything that targets yourself is applied to your sheet, such as Second Wind healing or spending a resource.
- **Ammunition:** pick ammunition for a weapon in DiceCloud. The extension then counts it down.
- **GM-only rolls:** they're hidden from players in this extension, but like any Owlbear broadcast they're technically sent to everyone's browser.
- **Late joiners:** the roll log lives in each player's browser, so someone who joins late won't see earlier rolls.

## Development

```bash
npm install
npm test          # 57 tests: formulas, actions, spells, sheet model, tracking, DiceCloud live protocol
npm run build     # outputs dist/ (set BASE_PATH=/repo-name/ when hosting in a sub folder)
npm run dev       # open http://localhost:5173 to use the sheet outside Owlbear
```

The calculation engine re-implements DiceCloud's formula language (parse, compile, roll, reduce). It was checked against DiceCloud's own parser on about 12,000 random formulas.

## License

GPL-3.0-or-later. DiceCloud is by ThaumRystra (GPL-3.0). This extension isn't affiliated with DiceCloud or Owlbear Rodeo.
