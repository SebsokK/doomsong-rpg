/**
 * Doomsong for Foundry Virtual Tabletop.
 * Entry point: configuration, documents, sheets, chat cards, Doomcoin and cross-client queries.
 */
import { DOOMSONG, SYSTEM_ID, SYSTEM_PATH } from "./module/config.mjs";
import { CharacterData, NpcData, GuildData } from "./module/data/actor.mjs";
import { WeaponData, ArmourData, GearData, TraitData, AbilityData, ConditionData } from "./module/data/item.mjs";
import CheckMessageData from "./module/data/check-message.mjs";
import { CombatData, CombatantData } from "./module/data/combat.mjs";
import DoomsongActor from "./module/documents/actor.mjs";
import { DoomsongCombat, DoomsongCombatant } from "./module/documents/combat.mjs";
import CombatController, { drawActingMarker, showBanner } from "./module/combat/controller.mjs";
import ActBoard from "./module/apps/act-board.mjs";
import StatblockImporter from "./module/apps/statblock-importer.mjs";
import LifePathWizard from "./module/apps/life-path.mjs";
import SessionEnd, { FortunePrompt } from "./module/apps/session-end.mjs";
import Advancement from "./module/apps/advancement.mjs";
import { parseStatblock } from "./module/helpers/statblock-parser.mjs";
import * as actions from "./module/helpers/actions.mjs";
import DoomsongItem from "./module/documents/item.mjs";
import Doomcoin from "./module/dice/doomcoin.mjs";
import { performCheck, rollCheck } from "./module/dice/check.mjs";
import CheckDialog from "./module/apps/check-dialog.mjs";
import DefensePrompt from "./module/apps/defense-prompt.mjs";
import DoomsongPause from "./module/apps/game-pause.mjs";
import CharacterSheet from "./module/sheets/character-sheet.mjs";
import NpcSheet from "./module/sheets/npc-sheet.mjs";
import GuildSheet from "./module/sheets/guild-sheet.mjs";
import * as extensions from "./module/helpers/extensions.mjs";
import * as guilds from "./module/helpers/guilds.mjs";
import * as time from "./module/time/calendar.mjs";
import TimeBand from "./module/time/time-band.mjs";
import CalendarApp from "./module/time/calendar-app.mjs";
import DawnReview from "./module/time/dawn.mjs";
import Downtime, { DowntimePrompt } from "./module/time/downtime.mjs";
import * as heresy from "./module/heresy/gods.mjs";
import * as familiars from "./module/heresy/familiar.mjs";
import BecomeWycce from "./module/heresy/wycce.mjs";
import HexCrafter from "./module/heresy/hex.mjs";
import * as guildhall from "./module/guild/guildhall.mjs";
import RoleSheet from "./module/apps/role-sheet.mjs";
import * as diseases from "./module/helpers/diseases.mjs";
import * as trackers from "./module/campaign/trackers.mjs";
import TrackerApp from "./module/campaign/tracker-app.mjs";
import DoomsongItemSheet from "./module/sheets/item-sheet.mjs";
import { registerEnrichers, activateCheckLinks } from "./module/helpers/enrichers.mjs";
import { registerHandlebars } from "./module/helpers/handlebars.mjs";
import { registerQueries } from "./module/helpers/queries.mjs";
import { activateChatListeners } from "./module/helpers/chat.mjs";
import * as utils from "./module/helpers/utils.mjs";

/* -------------------------------------------- */
/*  Public API                                  */
/* -------------------------------------------- */

globalThis.doomsong = {
  config: DOOMSONG,
  doomcoin: new Doomcoin(),
  rollCheck,
  performCheck,
  apps: { CheckDialog, DefensePrompt, CharacterSheet, NpcSheet, GuildSheet, DoomsongItemSheet, ActBoard, StatblockImporter, LifePathWizard, SessionEnd, FortunePrompt, Advancement, TimeBand, CalendarApp, DawnReview, Downtime, DowntimePrompt, BecomeWycce, HexCrafter, RoleSheet, TrackerApp },
  parseStatblock,
  heresy,
  familiars,
  combat: new CombatController(),
  extensions,
  guilds,
  guildhall,
  diseases,
  trackers,
  time,
  actions,
  showBanner,
  utils
};

/* -------------------------------------------- */
/*  Init                                        */
/* -------------------------------------------- */

Hooks.once("init", () => {
  console.log(`${SYSTEM_ID} | Initialising Doomsong`);
  CONFIG.DOOMSONG = DOOMSONG;

  // Documents and data models
  CONFIG.Actor.documentClass = DoomsongActor;
  CONFIG.Item.documentClass = DoomsongItem;
  Object.assign(CONFIG.Actor.dataModels, { character: CharacterData, npc: NpcData, guild: GuildData });
  Object.assign(CONFIG.Item.dataModels, {
    weapon: WeaponData, armour: ArmourData, gear: GearData,
    trait: TraitData, ability: AbilityData, condition: ConditionData
  });
  CONFIG.ChatMessage.dataModels.check = CheckMessageData;
  CONFIG.Combat.documentClass = DoomsongCombat;
  CONFIG.Combatant.documentClass = DoomsongCombatant;
  CONFIG.Combat.dataModels.base = CombatData;
  CONFIG.Combatant.dataModels.base = CombatantData;
  CONFIG.Combat.initiative = { formula: "0", decimals: 0 };
  CONFIG.ui.pause = DoomsongPause;
  diseases.registerHooks();

  CONFIG.Actor.trackableAttributes = {
    character: { bar: ["toughness", "footing"], value: [] },
    npc: { bar: ["toughness", "footing"], value: ["protection"] },
    guild: { bar: [], value: [] }
  };

  // Token statuses
  CONFIG.statusEffects = DOOMSONG.STATUS_EFFECTS.map(s => ({ ...s }));
  CONFIG.specialStatusEffects.DEFEATED = "dead";

  // Sheets
  const { DocumentSheetConfig } = foundry.applications.apps;
  DocumentSheetConfig.registerSheet(DoomsongActor, SYSTEM_ID, CharacterSheet, {
    types: ["character"], makeDefault: true, label: "Doomsong Character Sheet"
  });
  DocumentSheetConfig.registerSheet(DoomsongActor, SYSTEM_ID, NpcSheet, {
    types: ["npc"], makeDefault: true, label: "Doomsong Statblock"
  });
  DocumentSheetConfig.registerSheet(DoomsongActor, SYSTEM_ID, GuildSheet, {
    types: ["guild"], makeDefault: true, label: "Doomsong Guild Sheet"
  });
  DocumentSheetConfig.registerSheet(DoomsongItem, SYSTEM_ID, DoomsongItemSheet, {
    makeDefault: true, label: "Doomsong Item Sheet"
  });

  // Settings
  game.settings.register(SYSTEM_ID, Doomcoin.SETTING, {
    name: "Doomcoin holder",
    scope: "world",
    config: false,
    type: String,
    default: "",
    onChange: () => Doomcoin.onHolderChange()
  });
  game.settings.register(SYSTEM_ID, "hideFoeDice", {
    name: "Hide foes' action dice",
    hint: "Players see the foes' dice face down until their act comes up.",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
    onChange: () => doomsong.combat.refresh(null)
  });
  game.settings.register(SYSTEM_ID, "autoOpenBoard", {
    name: "Open the Act Board automatically",
    hint: "Show the Act Board when a fight begins and as its phases change.",
    scope: "client",
    config: true,
    type: Boolean,
    default: true
  });
  game.settings.register(SYSTEM_ID, "lifePathBiography", {
    name: "Life Paths write the Biography",
    hint: "Each path a character follows adds a line to their Biography: what befell them and what they gained. Lines the player has edited or deleted are left alone.",
    scope: "world",
    config: true,
    type: Boolean,
    default: true
  });
  game.settings.register(SYSTEM_ID, "inkIcons", {
    name: "Ink-style icons",
    hint: "Show Foundry's painted icons in black and white, like the book's woodcuts (sheets, chat, item and compendium lists).",
    scope: "client",
    config: true,
    type: Boolean,
    default: true,
    onChange: on => document.body.classList.toggle("ds-ink-icons", on)
  });
  document.body.classList.toggle("ds-ink-icons", game.settings.get(SYSTEM_ID, "inkIcons"));

  // With no active scene Foundry hides the canvas and leaves the page empty: show the Doomsong landing page there
  // (the canvas covers it again as soon as a scene is active). The route keeps a host's URL prefix.
  const landing = foundry.utils.getRoute(`${SYSTEM_PATH}/assets/doomsongbg.webp`);
  document.body.style.setProperty("--ds-landing", `url("${landing}")`);
  document.body.classList.add("ds-landing");

  time.registerSettings();
  trackers.registerSettings();
  familiars.registerBond();

  // Text enrichment, templates, cross-client queries
  registerEnrichers();
  registerHandlebars();
  registerQueries({
    applyFlip: data => doomsong.doomcoin.applyFlip(data),
    setHolder: ({ uuid }) => doomsong.doomcoin.setHolder(uuid),
    defend: (data, options) => DefensePrompt.handle(data, options),
    modifyResource: async ({ uuid, resource, delta, min }) => {
      const actor = await foundry.utils.fromUuid(uuid);
      return actor?.modifyResource(resource, delta, { min }) ?? null;
    },
    modifyXp: async ({ uuid, delta }) => {
      const actor = await foundry.utils.fromUuid(uuid);
      return actor?.modifyXp(delta) ?? null;
    },
    fortune: (data, options) => FortunePrompt.handle(data, options),
    downtime: (data, options) => DowntimePrompt.handle(data, options),
    openAdvancement: async ({ uuid, task, dawn }) => {
      const actor = await foundry.utils.fromUuid(uuid);
      if ( actor?.isOwner ) Advancement.open(actor, { task, dawn });
      return !!actor?.isOwner;
    },
    openHex: async ({ uuid }) => {
      const actor = await foundry.utils.fromUuid(uuid);
      if ( actor?.isOwner ) HexCrafter.open(actor);
      return !!actor?.isOwner;
    },
    hideTokens: async ({ uuids, hidden }) => {
      for ( const uuid of uuids ?? [] ) await (await foundry.utils.fromUuid(uuid))?.update({ hidden: !!hidden });
      return true;
    },
    signContract: async ({ uuid, character }) => {
      const guild = await foundry.utils.fromUuid(uuid);
      const actor = await foundry.utils.fromUuid(character);
      return guild?.signContract(actor) ?? false;
    },
    applyConsequence: async ({ messageId, id }) => {
      const message = game.messages.get(messageId);
      if ( message?.type !== "check" ) return false;
      await message.system.applyConsequence(id);
      return true;
    }
  });
});

/* -------------------------------------------- */
/*  Ready                                       */
/* -------------------------------------------- */

/** Painyme's calendar, once every extension has registered. */
Hooks.once("setup", () => time.configureCoreCalendar());

Hooks.once("ready", async () => {
  await time.loadContent();
  await heresy.loadGods();
  await trackers.loadTrackers();
  time.configureCoreCalendar();
  await time.initWorldTime();
  TimeBand.refresh();
  activateCheckLinks();
  activateChatListeners();
  const combat = game.combats.viewed;
  if ( combat?.started && game.settings.get(SYSTEM_ID, "autoOpenBoard") ) doomsong.combat.open();
});

/** Show the doomed status on the coin holder's tokens, and who acts in the current act. */
Hooks.on("refreshToken", token => {
  utils.drawDoomedMarker(token);
  drawActingMarker(token);
});

/** The band and the calendar follow the date; the GM resolves each new dawn. */
const onTimeChanged = foundry.utils.debounce(() => {
  if ( !game.ready ) return;
  TimeBand.refresh();
  foundry.applications.instances.get("ds-calendar")?.render();
  if ( game.user.isActiveGM && time.now().dawnPending ) doomsong.apps.DawnReview?.open();
}, 100);
Hooks.on("updateWorldTime", onTimeChanged);
Hooks.on("doomsong.timeChanged", onTimeChanged);

/** Doomsong has no turns: nobody is the core "current combatant", so no core turn marker is drawn. */
Hooks.on("combatStart", (combat, updateData) => { updateData.turn = null; });

/** A button on the combat tracker to open the Act Board. */
Hooks.on("renderCombatTracker", (app, html) => {
  const header = html.querySelector(".combat-tracker-header");
  if ( !header || header.querySelector(".ds-open-board") ) return;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "ds-open-board";
  button.innerHTML = "<i class=\"fa-solid fa-dice-six\"></i> Act Board";
  button.addEventListener("click", () => doomsong.combat.open());
  header.append(button);
});

/** Buttons on the Actors tab: create an NPC from a pasted statblock, end the session. */
Hooks.on("renderActorDirectory", (app, html) => {
  const actions = html.querySelector(".header-actions");
  if ( !actions ) return;
  const add = (cls, icon, label, onClick) => {
    if ( actions.querySelector(`.${cls}`) ) return;
    const button = document.createElement("button");
    button.type = "button";
    button.className = cls;
    button.innerHTML = `<i class="fa-solid ${icon}" inert></i> <span>${label}</span>`;
    button.addEventListener("click", onClick);
    actions.append(button);
  };
  if ( game.user.can("ACTOR_CREATE") ) add("ds-import-statblock", "fa-paste", "Import Statblock", () => new StatblockImporter().render({ force: true }));
  if ( game.user.isGM ) add("ds-session-end", "fa-hourglass-end", "End of Session", () => SessionEnd.open());
});

/** Keep the board on the viewed combat when the scene or the encounter changes. */
Hooks.on("canvasReady", () => doomsong.combat.refresh(null));
/** A wycce's sheet shows their familiar: redraw it when the familiar changes. */
const refreshMaster = actor => {
  const master = familiars.masterOf(actor);
  if ( master?.sheet?.rendered ) master.sheet.render();
};
Hooks.on("createActiveEffect", effect => { if ( effect.parent instanceof Actor ) refreshMaster(effect.parent); });
Hooks.on("deleteActiveEffect", effect => { if ( effect.parent instanceof Actor ) refreshMaster(effect.parent); });
Hooks.on("updateActor", (actor, changed) => {
  refreshMaster(actor);
  if ( game.combats.viewed?.combatants.some(c => c.actor === actor) ) doomsong.combat.refresh(null);
  // A dying character who regains toughness escapes their Guts timer
  if ( foundry.utils.hasProperty(changed, "system.toughness.value") ) {
    for ( const combat of game.combats ) if ( combat.started && combat.system.timers.length ) combat.checkGutsTimers(actor);
  }
});

export { SYSTEM_PATH };
