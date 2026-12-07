# Doomsong extensions

The system ships rules, not book content. Everything a book adds — the core book's life paths, a campaign's
ready-made guild, its facilities and guild roles — comes from a **module** that registers an **extension**.

## Registering

In your module's script, during `init` (or at any time before `ready`):

```js
Hooks.once("init", () => {
  doomsong.extensions.register({
    id: "my-campaign",              // lower case, digits, dashes; stable: guilds store it
    title: "My Campaign",
    abbr: "MC",                     // optional: the badge on the guild sheet
    module: "my-campaign-module",   // the module that provides it
    lifePaths: "modules/my-campaign-module/data/lifepaths.json",
    calendar: "modules/my-campaign-module/data/calendar.json",
    heresy: "modules/my-campaign-module/data/heresy.json",
    trackers: "modules/my-campaign-module/data/trackers.json",
    guild: {
      presets: [ /* ready-made guilds */ ],
      roles: [ /* roster roles */ ],
      tabs: [ /* guild sheet tabs */ ]
    }
  });
});
```

Every key but `id` and `title` is optional. Registering the same `id` again replaces the extension.
The registry is `doomsong.extensions`: `get(id)`, `all()`, `guildPresets()`, `forGuilds()`, `lifePathSources()`.
A `doomsong.registerExtension` hook is called with each extension registered.

Your module's compendia need `"system": "doomsong-rpg"` in `module.json`: the system then finds their items
and roll tables by name (life paths, advancement, guild presets).

## Life paths

`lifePaths` is the URL of a JSON file `{ start, paths: [...] }` (the format is documented at the top of
`module/apps/life-path.mjs`). The files of every extension are merged **by path id**, in registration order:
an expansion adds paths, or replaces one by reusing its id. The starting path comes from the first file that
names one. The `{sign}` effect signs the contract of the character's guild.

A campaign book can also lengthen another file's paths without copying them: `extend` appends to their `paths`,
`grants` or `notes` lists. A path's `book` names the book of its `page` (Doomsong by default).

```json
{
  "extend": [{ "path": "join-the-guild", "paths": [["my-start", "Your place in the campaign."]] }],
  "paths": [{ "id": "my-start", "name": "Start Your Adventure", "book": "My Campaign", "page": 18, "final": true }]
}
```

A gear quantity may be rolled: `{gear:Dry Rations*d6|D6 rations}` rolls in the chat when clicked.

## Calendar

Time runs on Painyme's calendar: 80 days in 16 weeks of 5 days, 4 seasons, from daylight to nighttime to the
next dawn (the date is Foundry's world time). Without content the weeks are only numbered. `calendar` is the
URL of a JSON file describing them:

```json
{
  "dayNames": ["First day", "Second day", "Third day", "Fourth day", "Fifth day"],
  "weeks": [
    {
      "label": "1st Week of Spring",
      "house": "Fortune", "rising": "ascending",
      "sign": "Chance", "signText": "What the sign does this week.",
      "keywords": "Ploughing, planting…",
      "prayer": "The week's prayer.",
      "weather": [{ "name": "Storms", "text": "…" }],
      "days": [
        { "name": "First day", "holiday": false,
          "day": [{ "title": "An event", "text": "…" }],
          "night": [{ "title": "The moon", "text": "…" }] }
      ]
    }
  ]
}
```

A file may also list `recurring` events, which come back every week, by weekday and phase (a travelling market,
a weekly mass). With `gm: true`, only the GM sees them; they show in the calendar's days and on the date band.
A later file replaces an event of the same `id`.

```json
"recurring": [{
  "id": "market", "label": "The Market", "icon": "fa-solid fa-caravan", "gm": true, "text": "Tooltip.",
  "days": [{ "daylight": "Where it stands by day", "nighttime": "Where it camps by night" }, "… one per weekday"]
}]
```

`weeks` is indexed from the first week of spring; `weather` is rolled with a die of its length at dawn. The
files of every extension are merged **by week index**, keys of later files replacing earlier ones, so an
expansion can fill in only the weeks it changes (use `null` for the others). `doomsong.time` reads the date
(`now()`, `dateAt(time)`, `weekContent(week)`) and the GM moves it (`advancePhase()`, `setDate()`).
The `updateWorldTime` hook receives `{ doomsong: { reason } }` in its options (`"downtime"`, `"travel"`…).

**Scheduled events** fall on one day: `doomsong.time.schedule({ id, day, title, text, icon, gm })` (the GM;
`day` is an absolute day, `now().absDay` + n), `unschedule(id)`, `scheduled()`, `eventsOn(day)`. Scheduling an
`id` again moves the event. They show on their day in the calendar (and on the year's triangles), on the date
band that day, and in the dawn review when they fall: public ones in the dawn summary, `gm: true` ones whispered
to the GM. Campaign trackers use them for their completion.

Downtime tasks are `CONFIG.DOOMSONG.DOWNTIME_TASKS`: a module may add one during `init`
(`{ label, icon, hint, detail, requires }`, where `requires` is `{ ability }` or `{ trait }` by name); tasks
without an `effect` the system knows are noted in the summary.

## Heresy

The system knows no Traitor God. `heresy` is the URL of a JSON file describing them; the files of every
extension are merged **by god id** (a campaign can add a god, or change one):

```json
{
  "journal": "The Traitor Gods",
  "beastFolder": "Beasts & Familiars",
  "gods": [
    {
      "id": "chance", "name": "Chance", "title": "The Sublime Chance", "colour": "melano",
      "vow": "Do not allow harm to befall a laceworker.",
      "familiar": { "ability": "Laceworker Familiar", "beasts": ["Laceworker Hatchling"], "only": true },
      "traits": [],
      "marks": [{ "key": "quarry", "label": "Quarry" }],
      "counter": { "label": "Rot", "start": 1, "max": 50, "text": "What happens at the end." },
      "levelUp": true,
      "empower": [
        { "id": "coin", "label": "Flip the Doomcoin", "icon": "fa-solid fa-coins", "hint": "…",
          "coin": { "crest": "Chance: Crest", "skull": "Chance: Skull" } }
      ],
      "dawn": { "label": "Each dawn, roll on the Wheel", "must": true, "levelUp": false, "tables": ["Toil: The Wheel"] }
    }
  ]
}
```

- `name` is looked for under ‘Heresy’ on the character sheet; `title` is also the compendium folder of the god's
  occult abilities and the page of the journal.
- `familiar`: `null` for no familiar; `ability` (default `Familiar`); `beasts` suggested (or the only ones with
  `only`). Beasts are the NPCs of `beastFolder` in the compendia; a beast with the trait `creature of <god>` is
  kept for that god's wycces.
- `levelUp: false` when the god does not let wycces simply level up an ability for xp.
- `empower` options (each costs the empower xp unless `free`): `table`, `tables` (choose one), `coin`, `gain`
  (any ability of the god), `levelUp`, `feed: { condition, gain }`, `check: { kind, base, perAbility }`,
  `counter` (added to the god's counter), `mark` (written first), `dawn` (resolved at the next dawn).
- `dawn`: what happens at dawn for the god's wycces (`must`: every dawn; otherwise only after a `dawn` option).
- `journal`: a journal of the god's own ("Read their page"), instead of the file's `journal`. A campaign's file
  should name its journal per god, not at the top level (the top-level one replaces the core book's).
- `familiar.note`: a line shown when choosing the familiar ("albino moth familiars the size of a human head").
- `villain`: a warning shown when making a wycce of this god. The GM may take the character from its players
  (they keep a limited view of it and its familiar): the god's wycces become NPCs (Pestilence).
- `diseaseLevelUp: true`: a character afflicted with a disease (see [Diseases](#diseases)) may level up the
  god's occult abilities they have, through Empower, without the Avowed trait.
- `empowerNote`: a line under the Empower choices.
- The list of gods shows the `title` without the `name` as the god's rank ("The Sublime", "The Dread",
  "The Lamentide").

`doomsong.heresy` reads them (`all()`, `get(id)`, `godOf(actor)`, `isAvowed(actor)`, `abilitiesOf(god)`,
`beastsFor(god)`); `doomsong.familiars` binds familiars (`familiarOf`, `masterOf`, `createFamiliar`,
`setTattoo`). A character's bond is in `system.wycce` (`familiar`, `tattoo`, `counter`, `vowBroken`, `dawn`,
`marks`); a familiar names its wycce in `system.master`.

## Guilds

### Ready-made guilds (`guild.presets`)

Offered on an empty guild sheet, and in its Notes tab.

```js
{
  id: "gravediggers",
  name: "The Gravediggers’ Guild",
  img: "modules/my-campaign-module/assets/guild.webp",
  description: "One line shown when choosing it.",
  system: {
    purpose: "…", hierarchy: "…",
    members: [{ name: "Allardyce", role: "Guildmaster", traits: "Menalty, Literate, Leader", status: "active" }],
    supply: ["Guild badges", "Gravediggers’ spades"],
    contract: "<p>…</p>",           // the back of the Guild Sheet
    notes: "<p>…</p>",
    offices: { guildmaster: { npc: "Allardyce" } },   // Guild Roles already held (see below)
    extensionData: { "my-campaign": { /* your own starting data */ } }
  },
  items: [
    "Average Coinpurse",                              // a compendium item, by name
    { name: "Ancient Boar Spear", base: "Shortspear" }, // a compendium item, renamed
    { name: "Bottle of Fine Wine", quantity: 6 },      // not in the compendia: plain gear
    { name: "Alchemical Reagents", quantity: "1d6" },  // a quantity rolled when the preset is applied
    { uuid: "Compendium.my-campaign-module.items.Item.abc" },
    { type: "gear", name: "…", system: { … } }        // full item data
  ]
}
```

Applying a preset replaces the guild's name, details, roster, contract and notes, adds the items to its storage,
and marks the guild as using the extension if the extension has roles, tabs, facilities or Guild Roles.

### Default contract (`guild.contract`)

HTML written into the Contract tab of every new guild (the back of a blank Guild Sheet). If several extensions
provide one, the last registered wins (`doomsong.extensions.defaultContract()`). A preset's own `contract`
replaces it, without asking first if the guild still has the default one.

### The Guildhall (`guild.sites`, `guild.facilities`, `formula`)

A guild that uses the extension gains a **Guildhall** tab. The GM starts a construction: a facility on a free
site, `formula` weeks (`"1d6"` by default) modified by the site. It is finished at the dawn of its last day
(the Dawn window offers it), or at once from the tab. The guild records `system.facilities` (`{id, site, day}`)
and `system.construction`.

```js
sites: [{
  id: "ruined-barn", name: "Ruined Barn",
  text: "What the players know.",
  time: { factor: 0.5 },                // or { weeks: 1 }: added weeks
  notes: "Told only to the GM, when building begins.",
  events: [                             // told only to the GM, at the dawn they fall on
    { when: "start", text: "…" },       // when building begins
    { when: "during", text: "…" },      // halfway through
    { when: "end", offset: -3, text: "…" },      // days from the end
    { when: "afterEnd", offset: 5, text: "…" }   // days after the facility stands
  ]
}],
facilities: [{
  id: "chapel", name: "Chapel", icon: "fa-solid fa-church", text: "What it is and does.",
  office: "chaplain",                   // the Guild Role it unlocks (shown on the tab)
  // Downtime tasks offered to members once it stands: gain a trait for xp (other tasks: `effect`, `requires`)
  downtime: [{ id: "trait", label: "Gain Righteous in the Chapel (4xp)", hint: "…", trait: "Righteous", xp: 4 }],
  // While the party spends downtime "At the Guildhall": a line in the tooltip, and what the system applies
  guildhall: { label: "remove a psychological condition", removeCondition: "psychological" }
}]
```

### Guild Roles (`guild.offices`)

A **Roles** tab lists them; each opens a Role Sheet. One character holds a role at a time, and a character one
role at most; the GM gives it to a character or to an NPC by name. The holder gains the role's abilities at the
levels earlier holders reached (the guild keeps them in `system.offices.<id>`); these abilities are flagged
`noDowntime` and cannot be improved by the Advancement window. A character sheet shows its role as a badge.

```js
offices: [{
  id: "cellarer", name: "Cellarer", icon: "fa-solid fa-wine-bottle",
  facility: "undercroft", trait: "Mathematical",   // what it needs (the GM may overrule)
  requires: "Other conditions, in words",
  start: ["Guild Seal"],                           // abilities every holder has
  text: "Shown to all.", notes: "Shown to the GM only.",
  tasks: [                                         // outcomes stay hidden from players until completed
    { id: "beast", label: "Secure a beast of burden", gain: "Procure" },     // gain or level up
    { id: "bird", label: "Capture a bird", gain: ["Watch Raven", "Messenger Pigeon"] },  // the GM picks
    { id: "fear", label: "Earn fear", levelUp: "Guild Authority" },  // also levelDown, xp: 1
    { id: "trade", label: "Secure trade", list: "trade", outcome: "Text shown once completed." },
    { id: "sermon", label: "Hold a sermon", options: [                        // the GM picks one outcome
      { label: "Level up Holy Messenger", levelUp: "Holy Messenger" },
      { label: "A reward", reward: [{ name: "Sanctuary", text: "a lean coinpurse" }] }
    ] },
    { id: "max", label: "Reach level 4", once: true, outcome: "…" }
  ],
  lists: [{ key: "trade", label: "Trade Goods", hint: "…", initial: ["…"],
    options: [{ name: "Chilmark Bottom", text: "D6 jars of leeches" }] }]
}]
```

Completing a task (GM) counts it and applies its outcome; the card goes to the GM and the holder's players only.
`doomsong.guildhall` exposes the engine (`defs`, `startConstruction`, `assignOffice`, `completeTask`…).

### Roster roles (`guild.roles`)

Role names suggested on the roster of a guild that uses the extension, after the core roles
(`CONFIG.DOOMSONG.GUILD.roles`).

### Sheet tabs (`guild.tabs`)

A guild lists the extensions it uses in `system.extensions` (the "Campaign Books" toggles of its Notes tab, or a
preset). For each, the sheet adds the extension's tabs, before Notes. A tab's data lives in
`system.extensionData[extensionId]`, which is free-form: the guild keeps it even while the module is disabled.

```js
tabs: [{
  id: "facilities",
  label: "Guildhall",
  icon: "fa-solid fa-hammer",
  template: "modules/my-campaign-module/templates/facilities.hbs",
  // Optional: extra data for the template (may be async). `this` is not bound: use the sheet argument.
  context: (sheet, context) => ({ facilities: buildFacilities(sheet.actor, context.ext.data) }),
  // Optional: click handlers for data-action, called with the sheet as `this`
  actions: {
    buildFacility(event, target) { /* this.actor.update(…) */ }
  }
}]
```

The template is only the tab's content: the system wraps it in the tab's `<section>`. It receives the sheet's
context plus `ext`:

| Key | Value |
| --- | --- |
| `ext.id`, `ext.title` | The extension |
| `ext.data` | `system.extensionData[ext.id]` (or `{}`) |
| `ext.path` | `"system.extensionData.<id>"`, to name form fields |
| `actor`, `system`, `editable`, `owner`, `isGM` | As in every sheet |

Form fields save themselves when named under `ext.path`:

```hbs
<input type="checkbox" name="{{ext.path}}.facilities.tavern" {{checked ext.data.facilities.tavern}} {{disabled (not editable)}}>
```

Action names are shared by every tab of every extension: prefix them (`myCampaignBuild`).

## Advancement (`advancement`)

More choices for downtime advancement (Doomsong p. 115): combat training tables, and kinds of discovery.

```js
advancement: {
  combatTables: ["Rider Combat Training", "Sharpshooter Combat Training"],
  discoveries: {
    tinker: {
      table: "Tinker Discovery",              // the roll table, found by name in the compendia
      label: "Tinker",
      traits: ["Blacksmith", "Philosopher"],  // one of them is needed…
      other: "Another fitting trait",         // …or, optional: a box the player ticks instead
      need: "Access to a forge or workshop",  // optional: a box the player ticks to confirm it
      reagent: "Alchemical Reagents",         // optional: a gear item spent (one of its quantity)
      subject: true                           // optional: a willing test subject, who loses 1 toughness
    }
  }
}
```

The combat training tables join the core ones (`CONFIG.DOOMSONG.ADVANCEMENT.combatTables`), and the discoveries
join the core ones by id (an extension may replace one). A table that no compendium holds is not offered.
Their rows follow the core tables: a row whose text links an ability (`@UUID[…]`) grants it; a row that links
none (the **Mastery** row), or an ability the character already has, lets them resolve any row instead (and, for
combat training, gain +1 max footing).
`doomsong.extensions.combatTables()` and `discoveries()` return the merged lists.

## Diseases

Diseases need no registration: they are **condition items of kind `disease`** in a compendium, and the system
runs them (`module/helpers/diseases.mjs`, `doomsong.diseases`). Their stages live in `system.disease`:

```json
{
  "name": "Hare Pox", "type": "condition",
  "system": {
    "kind": "disease",
    "description": "<p>…</p>",
    "disease": {
      "stage": 1, "nextCheck": null, "resist": 5, "interval": "1d6",
      "treatment": "Hare Pox: Treatment",
      "onDeath": "Any human that dies while infected will rise as a husk.",
      "stages": [
        { "text": "The eyes of the afflicted itch.", "reach": [], "dawn": [] },
        { "text": "…they gain the Half-blind trait.", "reach": [{ "trait": "Half-blind" }] },
        { "text": "Each dawn, the afflicted gains the Uneasy condition.", "dawn": [{ "condition": "Uneasy" }] }
      ]
    }
  }
}
```

- **Catching it.** Write the check with an arrow: `[corruption, difficulty 6 → Hare Pox]`. The link reads
  "corruption, difficulty 6"; a failed check (critical failure or under) offers **Catch Hare Pox** on its card.
  The disease starts at Stage 1, with its first check in `interval` days (rolled). The arrow works for any
  condition: `[fear, difficulty 7 → Morose]` offers the condition Morose.
- **Progression.** The days count down at each dawn. When the check is due, the dawn summary posts
  `[corruption, difficulty <resist>]` for the afflicted, and the countdown is rolled again. A failure offers
  **worsens to Stage N** on its card. At its last stage a disease no longer worsens or asks for checks.
- **Stage effects.** `reach`: when the stage is reached (the first stage on catching it). `dawn`: at each dawn
  at that stage (listed in the GM's dawn review, which can untick them). Effects:

  | Effect | What happens |
  |---|---|
  | `{ "condition": "Uneasy" }` | Gains the condition (from the compendia if described there). |
  | `{ "trait": "Half-blind" }` | Gains the trait. |
  | `{ "maxToughness": -1 }` | Loses (or gains) maximum toughness for good. |
  | `{ "roll": "1d6", "text": "loses {n} teeth" }` | Rolls and tells the result. |
  | `{ "check": "[death, difficulty 6]", "text": "once a day, must resist" }` | Posts a check for the afflicted; `"others": true` for one made by those nearby (it can carry an arrow). |
  | `{ "coin": { "crest": [effects], "skull": [effects] } }` | Flips the Doomcoin. |
  | `{ "death": true, "text": "dies of terror" }` | Dies. |
  | `{ "cure": true }` | The disease ends. |
  | `{ "text": "…" }` | A reminder. |

- **Treatment.** `treatment` names a roll table of the compendia; the mortar button on the character sheet rolls
  it (what research finds). The GM eases or worsens a disease with the − and + by its stage pips (below Stage 1,
  cured).
- **Death.** When the afflicted dies, the GM is whispered each disease's `onDeath`.
- **API.** `doomsong.diseases.contract(actor, name)`, `worsen(item)`, `setStage(item, n)`, `cure(item)`,
  `treat(item)`, `diseasesOf(actor)`.

## Campaign trackers

`trackers` is the URL of a JSON file `{ trackers: [...] }`: things a campaign asks the GM to follow across the
whole campaign (seven totems to find and cleanse, relics to gather). Files are merged by tracker `id`, a later
file replacing the fields it gives. Each tracker gets a button on the GM's date band and opens a window listing
its entries, with what each one is, where, how it ends, who touched it first and what ending it brings.

```json
{
  "id": "plague-totems", "title": "The Plague Totems", "icon": "fa-solid fa-place-of-worship",
  "book": "My Campaign", "page": 330, "entryLabel": "Totem", "intro": "Shown folded at the top.",
  "labels": { "location": "Location", "ritual": "Cleansing", "prophecy": "Prophecy", "prophecyHint": "…", "consequences": "Once cleansed" },
  "states": [
    { "id": "shrine", "label": "On its shrine", "icon": "fa-solid fa-place-of-worship" },
    { "id": "taken", "label": "Taken", "icon": "fa-solid fa-hand-holding", "holder": true },
    { "id": "cleansed", "label": "Cleansed", "icon": "fa-solid fa-sun", "done": true }
  ],
  "first": { "label": "First to touch it", "text": "Explains the ability an entry grants." },
  "consequences": [{ "id": "wrath", "label": "Retribution", "icon": "fa-solid fa-fire", "hint": "Tooltip." }],
  "notes": ["Footer line: {done}, {left} and {total} are filled in."],
  "complete": { "formula": "1d6", "unit": "weeks", "title": "The End", "icon": "fa-solid fa-hurricane", "text": "…", "gm": true },
  "entries": [{
    "id": "meal", "name": "The Last Meal", "img": "icons/…webp", "text": "What it looks like.",
    "location": "Where it is.", "ritual": "How it ends.", "ability": "Plague Bearer", "prophecy": "A vision.",
    "consequences": { "wrath": { "name": "A Pitiful Pair", "text": "What happens." } }
  }]
}
```

- **States.** An entry starts in the first state. The GM moves it from the window. A state with `holder: true`
  lets the GM name the character who carries the entry; a state with `done: true` ends it.
- **First touch.** An entry's `ability` (an ability of the compendia, by name) goes, at level 1, to the character
  the GM names as the first to touch it; the GM and that character's players are told.
- **Consequences.** Listed for the GM in the window; when an entry reaches a `done` state, they are whispered to
  the GM. Texts are HTML; check references become links.
- **Completion.** When every entry is done, `complete.formula` is rolled in `unit` (`days` or `weeks`) and the
  event is scheduled on the calendar (see Scheduled events), told to the GM. An entry leaving its `done` state
  takes the event off the calendar.
- **Statblocks that follow a tracker.** An NPC action may carry `when: { tracker, entry, done }`: it applies
  while that entry is in a `done` state (`done: true`) or while it is not (`done: false`). The statblock lists the
  actions that apply first and sets the others aside (faded, with the condition shown); the Act Board only offers
  the ones that apply. `extraDice: [{ count, when }]` adds action dice while a condition holds. An unknown tracker
  or entry counts as met, so a statblock never loses an action when the book that defines the tracker is off.
  ```json
  { "act": 1, "name": "Bloodied Quarterstaff", "text": "…", "when": { "tracker": "plague-totems", "entry": "blood", "done": true } }
  ```
  Statblocks and the Act Board re-render when a tracker changes.
- **API.** `doomsong.trackers`: `all()`, `get(id)`, `stateOf(tracker)`, `progress(tracker)`,
  `setState(tracker, entryId, stateId)`, `touch(tracker, entryId, actor)`, `setHolder(tracker, entryId, uuid)`,
  `reset(tracker)`, `whenMet(when)`, `whenLabel(when)`; `doomsong.apps.TrackerApp.open(id)`. The state is the
  world setting `campaignTrackers`.

## Other hooks into the system

- `CONFIG.DOOMSONG` is open: an extension may add advancement tables (`ADVANCEMENT.combatTables`), roster roles
  for every guild (`GUILD.roles`), and so on, during `init`.
- `doomsong.guilds`: `guilds()`, `guildsOf(actor)`, `chooseGuild(actor)`, `sign(actor, guild)`.
- A guild actor: `actor.signContract(character)`, `actor.applyGuildPreset("extensionId.presetId")`,
  `actor.system.activeCharacters`, `actor.system.memberActors()`.
