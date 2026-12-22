![Doomsong on Foundry v14](docs/DSreadme.webp)

![The Doomsong system in play: character sheet, guild sheet, NPC statblock and the Calendar of Painyme](docs/doomsongscreencap.webp)

# Doomsong for Foundry VTT

> [!IMPORTANT]
> **This system was made with AI.** Its code, templates, styles and documentation were written by
> **Claude** (Anthropic's AI model), directed, tested and reviewed by a human Game Master. If you would rather not
> use AI-made software, please choose another Doomsong system for Foundry VTT.

An unofficial game system for playing **Doomsong**, the grim dark-ages roleplaying game, in Foundry Virtual Tabletop.
It is not affiliated with or endorsed by the game's publisher. You need the Doomsong books to play. This system
contains the rules engine only: short rule summaries and page references, but no book chapters, tables or art.

- **Foundry VTT:** v14 (verified 14.360).
- **Language:** English.
- **Install:** in Foundry's *Install System* window, paste this manifest URL:
  `https://github.com/SebsokK/doomsong-rpg/releases/latest/download/system.json`

## Features

### Checks and the Doomcoin
- A check dialog with helpful and perfect traits, hindrances, difficulty and the book's example effect tables.
- Chat cards that show the dice kept and lost, the result and the effects to apply.
- Special checks (death, fear, corruption, retreat, struggle and more) as clickable links in any text.
- The Doomcoin:
  - who is doomed, shown on every sheet and the Act Board;
  - flips, reflips and flips forced by the GM, all in the chat card;
  - an optional 3D coin with Dice So Nice.
- Defense prompts: when an NPC attacks, the defending player chooses their response on their own screen.

### Sheets
- **Characters:** toughness and footing shield, action block, weapons, gear, traits, abilities with levels,
  conditions, injuries, diseases, experience, biography.
- **NPCs:** book-style statblocks with action blocks, moves per act, attack links and abilities.
- **Guilds:**
  - roster with ranks, storage grid and steady supply;
  - a contract that characters sign;
  - notes and ready-made guilds.
- A **limited view** (portrait, name and description) for players who may only glimpse a sheet.
- **Ink-style icons:** Foundry's painted icons shown in black and white, like the book's woodcuts. This is a client
  setting.
- **Landing page:** a Doomsong woodcut title page in place of Foundry's empty screen when no scene is active.

### Combat
- The **Act Board**:
  - the act-by-act round, with each side's action dice;
  - dice readied for a trigger;
  - moves offered per act;
  - foes' dice hidden until their act comes up.
- "In X rounds" timers, resolved at the end of each round.
- Broken and Guts buttons in the chat.

### Time and downtime
- A calendar band at the top of the screen and a full calendar window, on Foundry's core calendar.
- The **dawn review**: the GM checks a summary, then applies it:
  - mending countdowns and dying characters;
  - endure checks for food and sleep, weather, diseases and familiars.
- **Downtime:** each player picks a task on their own screen. Useful tasks are automated: rest, healing,
  advancement, guild facilities and more.
- Travel days and scheduled calendar events.

### Advancement
- End of Session experience and Fortune's Blessing prompts.
- The **Advancement window**:
  - improve an ability, combat training and discoveries;
  - empowerment, learning from another and self-reflection;
  - tables rolled and results applied for you, including Mastery.

### Heresy
- Traitor Gods, the "Become a Wycce" wizard and vows.
- Familiars as linked NPCs, with their bond, tattoo and whispered senses.
- Hexes, and secret empowerment cards shown only to the GM and the player.

### Character creation and tools
- A **Life Path** wizard that walks through character creation step by step, and writes each path followed into
  the character's Biography (what befell them, what they gained) without touching the lines the player has edited.
- A **statblock importer**: paste a statblock from a PDF, check the preview, get an NPC.
- **Campaign tools:**
  - Guildhall construction sites and facilities, and Guild Roles with their tasks;
  - campaign trackers;
  - disease stages that progress at dawn.

### For module makers
- An **extension API** (`doomsong.extensions.register`) that adds life paths, calendar weeks, gods, guild presets,
  facilities, roles, trackers and advancement tables without touching the system. See [EXTENSIONS.md](EXTENSIONS.md).

## Book content

Life paths, abilities, bestiary, tables, calendar weeks, gods, guild presets and so on are **not** included. A module
provides them through the extension API. Without such a module the system still works: you create your own items,
NPCs and tables, and the features that need book data say so.

## Optional modules

- **Dice So Nice** with **Doomsong Dice for Dice-so-Nice** (`doomsong-dice`): 3D d6 themes and the 3D Doomcoin.
  The pause screen also uses its coin textures when it is active.

## Settings

| Setting | Scope | Default | What it does |
|---|---|---|---|
| Hide foes' action dice | World | On | Players see the foes' dice face down until their act. |
| Open the Act Board automatically | Client | On | Shows the Act Board when a fight begins and as its phases change. |
| Ink-style icons | Client | On | Shows Foundry's painted icons in black and white, like the book's woodcuts. |

The calendar, campaign trackers and other campaign features have more settings of their own.

## Credits

See [CREDITS.md](CREDITS.md).

## License

The code is under the [MIT License](LICENSE). The images and fonts keep their own terms: see [CREDITS.md](CREDITS.md).
