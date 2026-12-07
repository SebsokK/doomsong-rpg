import { SYSTEM_ID } from "../config.mjs";

/**
 * Cross-client requests, built on core User#query.
 * Actions that need GM rights (world settings, other users' messages and actors) go through the active GM.
 */
export const QUERY = {
  applyFlip: `${SYSTEM_ID}.applyFlip`,
  setHolder: `${SYSTEM_ID}.setHolder`,
  applyConsequence: `${SYSTEM_ID}.applyConsequence`,
  defend: `${SYSTEM_ID}.defend`,
  modifyResource: `${SYSTEM_ID}.modifyResource`,
  modifyXp: `${SYSTEM_ID}.modifyXp`,
  fortune: `${SYSTEM_ID}.fortune`,
  signContract: `${SYSTEM_ID}.signContract`,
  downtime: `${SYSTEM_ID}.downtime`,
  openAdvancement: `${SYSTEM_ID}.openAdvancement`,
  openHex: `${SYSTEM_ID}.openHex`,
  hideTokens: `${SYSTEM_ID}.hideTokens`
};

/**
 * Register query handlers. Handlers receive (data, {timeout}) and may return any JSON-serializable value.
 * @param {Record<string, Function>} handlers   Handlers keyed by QUERY key.
 */
export function registerQueries(handlers) {
  for ( const [key, fn] of Object.entries(handlers) ) CONFIG.queries[QUERY[key]] = fn;
}

/**
 * Run a query on the active GM, or locally when the current user is that GM.
 * @param {keyof QUERY} key
 * @param {object} data
 * @param {object} [options]
 * @param {number} [options.timeout=30000]
 * @returns {Promise<*>}
 */
export async function askGM(key, data, { timeout = 30000 } = {}) {
  const name = QUERY[key];
  if ( game.user.isActiveGM ) return CONFIG.queries[name](data, { timeout });
  const gm = game.users.activeGM;
  if ( !gm ) {
    ui.notifications.warn("A Gamemaster must be connected to do this.");
    return null;
  }
  return gm.query(name, data, { timeout });
}

/**
 * Run a query on a specific user, or locally when it is the current user.
 * @param {User} user
 * @param {keyof QUERY} key
 * @param {object} data
 * @param {object} [options]
 * @returns {Promise<*>}
 */
export async function askUser(user, key, data, { timeout = 60000 } = {}) {
  const name = QUERY[key];
  if ( user.isSelf ) return CONFIG.queries[name](data, { timeout });
  return user.query(name, data, { timeout });
}

/**
 * The best active user to answer for an actor: a non-GM active owner first, else the active GM.
 * @param {Actor} actor
 * @returns {User|null}
 */
export function responsibleUser(actor) {
  if ( !actor ) return game.users.activeGM;
  const owners = game.users.filter(u => u.active && !u.isGM && actor.testUserPermission(u, "OWNER"));
  const assigned = owners.find(u => u.character?.id === actor.id);
  return assigned ?? owners[0] ?? game.users.activeGM;
}
