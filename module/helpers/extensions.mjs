/**
 * The registry of Doomsong extensions: content modules (the core book's content, campaign books,
 * expansions) that plug their data and features into the system. The system itself ships no book
 * content; everything a book adds comes through here. See EXTENSIONS.md for the full format.
 *
 * A module registers itself in its `init` hook (or at any time before `ready`):
 *
 * ```js
 * Hooks.once("init", () => doomsong.extensions.register({
 *   id: "my-campaign",                  // unique, stable: guilds store it
 *   title: "My Campaign",
 *   module: "my-campaign-module",       // the module that provides it
 *   lifePaths: "modules/…/lifepaths.json",
 *   guild: { presets: [...], roles: [...], tabs: [...] }
 * }));
 * ```
 */

/**
 * @typedef {object} GuildTab
 * @property {string} id                 Unique within the extension.
 * @property {string} label
 * @property {string} [icon]             A Font Awesome class, e.g. "fa-solid fa-hammer".
 * @property {string} template           A Handlebars template: the content of the tab (the system wraps it).
 * @property {(sheet: object, context: object) => object|Promise<object>} [context]   Extra template data.
 * @property {Record<string, Function>} [actions]   Click handlers for data-action, called with the sheet as `this`.
 */

/**
 * @typedef {object} GuildPreset
 * @property {string} id
 * @property {string} name
 * @property {string} [img]
 * @property {string} [description]      One line shown when choosing it.
 * @property {object} [system]           Guild data: purpose, hierarchy, notes, contract, members, supply, extensionData.
 * @property {Array<string|object>} [items]   Stored gear: a name (looked up in the compendia), `{name, base}` (a
 *                                       renamed compendium item), `{uuid}`, or full item data.
 */

/**
 * @typedef {object} DoomsongExtension
 * @property {string} id
 * @property {string} title
 * @property {string} [module]           The providing module's id.
 * @property {string} [abbr]             Short name, for badges.
 * @property {string} [lifePaths]        URL of a JSON file of life paths, merged with the others by path id.
 * @property {string} [calendar]         URL of a JSON file of week content (see time/calendar.mjs).
 * @property {string} [heresy]           URL of a JSON file of Traitor Gods, merged by god id (see heresy/gods.mjs).
 * @property {string} [trackers]         URL of a JSON file of campaign trackers, merged by id (see campaign/trackers.mjs).
 * @property {object} [guild]
 * @property {GuildPreset[]} [guild.presets]
 * @property {string[]} [guild.roles]    Role names suggested on the roster.
 * @property {GuildTab[]} [guild.tabs]   Tabs added to the sheet of a guild that uses this extension.
 * @property {object[]} [guild.facilities]   Facilities built at the Guildhall (see guild/guildhall.mjs).
 * @property {object[]} [guild.sites]    Construction sites around the Guildhall.
 * @property {object} [guild.construction]   `{formula}`: how many weeks a facility takes (default 1d6).
 * @property {object[]} [guild.offices]  Guild Roles: positions with abilities and tasks (see guild/guildhall.mjs).
 * @property {string} [guild.contract]   HTML of the contract written into every new guild (the back of a blank Guild Sheet).
 * @property {object} [advancement]     More choices for downtime advancement (see apps/advancement.mjs).
 * @property {string[]} [advancement.combatTables]   Names of combat training tables, offered with the core ones.
 * @property {Record<string, object>} [advancement.discoveries]   Kinds of discovery, keyed by id, shaped like
 *   `CONFIG.DOOMSONG.ADVANCEMENT.discoveries`: `{table, label, traits, other?, need?, reagent?, subject?}`.
 */

const registry = new Map();

/**
 * Register an extension. Registering the same id again replaces it.
 * @param {DoomsongExtension} extension
 * @returns {DoomsongExtension}
 */
export function register(extension) {
  if ( !extension?.id || !extension.title ) throw new Error("A Doomsong extension needs an id and a title.");
  if ( !/^[a-z0-9-]+$/.test(extension.id) ) throw new Error(`Doomsong extension id "${extension.id}": use lower case letters, digits and dashes.`);
  if ( game.ready ) console.warn(`doomsong | Extension "${extension.id}" registered after ready: open sheets may need a reload.`);
  const ext = { ...extension, guild: { presets: [], roles: [], tabs: [], facilities: [], sites: [], offices: [], ...(extension.guild ?? {}) } };
  registry.set(ext.id, Object.freeze(ext));
  Hooks.callAll("doomsong.registerExtension", ext);
  return ext;
}

/** @returns {DoomsongExtension|undefined} */
export function get(id) {
  return registry.get(id);
}

/** Every registered extension, in registration order. */
export function all() {
  return [...registry.values()];
}

/** The extensions that add features to the guilds that use them (tabs, roles), as opposed to ready-made guilds only. */
export function forGuilds() {
  return all().filter(e => e.guild.roles.length || e.guild.tabs.length || e.guild.facilities.length || e.guild.offices.length);
}

/** Every ready-made guild, with its extension. */
export function guildPresets() {
  return all().flatMap(ext => ext.guild.presets.map(preset => ({ ext, preset, key: `${ext.id}.${preset.id}` })));
}

/** The contract a new guild starts with: that of the last extension to provide one, or none. */
export function defaultContract() {
  return all().findLast(e => e.guild.contract)?.guild.contract ?? "";
}

/** The combat training tables: the core ones, then those of the extensions. */
export function combatTables() {
  const names = [...CONFIG.DOOMSONG.ADVANCEMENT.combatTables, ...all().flatMap(e => e.advancement?.combatTables ?? [])];
  return [...new Set(names)];
}

/** The kinds of discovery: the core ones, then those of the extensions (by id: an extension may replace one). */
export function discoveries() {
  return Object.assign({}, CONFIG.DOOMSONG.ADVANCEMENT.discoveries, ...all().map(e => e.advancement?.discoveries ?? {}));
}

/** The URLs of every life path file, in registration order. */
export function lifePathSources() {
  return all().map(e => e.lifePaths).filter(Boolean);
}
