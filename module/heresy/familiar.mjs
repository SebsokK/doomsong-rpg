/**
 * Familiars (Doomsong p. 167): an animal companion that holds its wycce's soul. Each is a world actor
 * (an NPC from a beast statblock) bound to its wycce: the character's `system.wycce.familiar` names the
 * familiar, the familiar's `system.master` names the character.
 *
 * The bond: if either loses toughness or dies, so does the other. While the familiar is a tattoo on its
 * wycce's skin (Familiar level 3) it is safe from harm, so toughness no longer passes between them.
 */
import { askGM } from "../helpers/queries.mjs";

const esc = s => foundry.utils.escapeHTML(String(s ?? ""));

/** The familiar of a wycce. */
export function familiarOf(actor) {
  const id = (actor?.type === "character") ? actor.system.wycce?.familiar : null;
  return id ? game.actors.get(id) ?? null : null;
}

/** The wycce of a familiar. */
export function masterOf(actor) {
  const id = (actor?.type === "npc") ? actor.system.master : null;
  return id ? game.actors.get(id) ?? null : null;
}

/** The other half of a bond, when both sides name each other. */
export function partnerOf(actor) {
  const partner = familiarOf(actor) ?? masterOf(actor);
  if ( !partner ) return null;
  const back = familiarOf(partner) ?? masterOf(partner);
  return back?.id === actor.id ? partner : null;
}

/** Is the familiar of this bond a tattoo, safe from harm? */
function tattooed(actor) {
  const wycce = actor.type === "character" ? actor : masterOf(actor);
  return !!wycce?.system.wycce?.tattoo;
}

/**
 * Does this client carry the bond for a change made by a user? The user who made it, if they may change
 * the other half too; else the active GM.
 */
function carries(partner, userId) {
  const origin = game.users.get(userId);
  if ( origin && partner.testUserPermission(origin, "OWNER") ) return origin.isSelf;
  return game.user.isActiveGM;
}

/** Tell the wycce's players and the GM what the bond did. */
async function notify(actor, html) {
  const wycce = actor.type === "character" ? actor : masterOf(actor);
  const whisper = game.users.filter(u => u.isGM || (wycce && wycce.testUserPermission(u, "OWNER"))).map(u => u.id);
  return ChatMessage.create({
    content: `<div class="doomsong ds-bond-card"><i class="fa-solid fa-link" inert></i><p>${html}</p></div>`,
    whisper, speaker: { alias: "Familiar" }
  });
}

/**
 * An actor lost toughness: its partner loses as much.
 * @param {Actor} actor
 * @param {number} loss
 * @param {string} userId   Who made the change.
 */
export async function onToughnessLost(actor, loss, userId) {
  const partner = partnerOf(actor);
  if ( !partner || (loss <= 0) || tattooed(actor) || !carries(partner, userId) ) return;
  const current = partner._source.system.toughness.value;
  const value = Math.max(0, current - loss);
  if ( value !== current ) await partner.update({ "system.toughness.value": value }, { dsBond: true });
  await notify(actor, `<b>${esc(actor.name)}</b> loses ${loss} toughness: so does <b>${esc(partner.name)}</b>${value === 0 ? ", who falls senseless" : ""}.`);
}

/**
 * An actor died: so does its partner.
 * @param {Actor} actor
 * @param {string} userId
 */
export async function onDeath(actor, userId) {
  const partner = partnerOf(actor);
  if ( !partner || partner.statuses.has("dead") || !carries(partner, userId) ) return;
  await partner.toggleStatusEffect("dead", { active: true, overlay: true });
  await notify(actor, `<b>${esc(actor.name)}</b> dies, and <b>${esc(partner.name)}</b> with ${actor.type === "character" ? "them" : "it"}.`);
}

/** Watch for deaths. Toughness is watched by the Actor document (see DoomsongActor#_onUpdate). */
export function registerBond() {
  Hooks.on("createActiveEffect", (effect, options, userId) => {
    const actor = effect.parent;
    if ( (actor instanceof Actor) && effect.statuses.has("dead") ) onDeath(actor, userId);
  });
}

/* -------------------------------------------- */
/*  Making and keeping a familiar               */
/* -------------------------------------------- */

/** The world folder of familiars, made if needed (GM). */
async function familiarFolder() {
  const name = CONFIG.DOOMSONG.HERESY.familiarFolder;
  return game.folders.find(f => (f.type === "Actor") && (f.name === name))
    ?? Folder.implementation.create({ name, type: "Actor", color: "#3a2a2a" });
}

/**
 * Create a wycce's familiar from a beast of the compendia and bind it (GM).
 * @param {Actor} wycce
 * @param {object} beast           An entry of gods.loadBeasts().
 * @param {object} [options]
 * @param {string} [options.name]
 * @param {"melano"|"albino"|null} [options.colour]
 * @returns {Promise<Actor>}
 */
export async function createFamiliar(wycce, beast, { name, colour } = {}) {
  const doc = await beast.pack.getDocument(beast.id);
  const data = doc.toObject();
  delete data._id;
  delete data.sort;
  const colourLabel = { melano: "Melano", albino: "Albino" }[colour] ?? null;
  data.name = name?.trim() || `${wycce.name}’s ${beast.name}`;
  data.folder = (await familiarFolder())?.id ?? null;
  data._stats = { compendiumSource: doc.uuid };
  // The familiar answers to whoever plays its wycce
  data.ownership = foundry.utils.deepClone(wycce._source.ownership);
  data.system.master = wycce.id;
  if ( colourLabel ) data.system.traits = [{ name: colourLabel, defining: false }, ...(data.system.traits ?? [])];
  data.system.description = `<p><em>${colourLabel ? `${colourLabel} familiar` : "Familiar"} of ${esc(wycce.name)}.</em></p>${data.system.description ?? ""}`;
  data.prototypeToken = foundry.utils.mergeObject(data.prototypeToken ?? {}, { name: data.name, actorLink: true });
  const familiar = await Actor.implementation.create(data);
  await wycce.update({ "system.wycce.familiar": familiar.id, "system.wycce.tattoo": false });
  return familiar;
}

/**
 * The familiar sinks into its wycce's skin as a tattoo, or comes out again. Its tokens hide while it is a tattoo.
 * @param {Actor} wycce
 * @param {boolean} on
 */
export async function setTattoo(wycce, on) {
  const familiar = familiarOf(wycce);
  if ( !familiar ) return;
  await wycce.update({ "system.wycce.tattoo": on });
  const tokens = familiar.getActiveTokens(false, true).filter(t => t.hidden !== on);
  if ( tokens.length ) {
    if ( game.user.isGM ) await Promise.all(tokens.map(t => t.update({ hidden: on })));
    else await askGM("hideTokens", { uuids: tokens.map(t => t.uuid), hidden: on });
  }
  await notify(wycce, on ? `<b>${esc(familiar.name)}</b> sinks into <b>${esc(wycce.name)}’s</b> skin: a tattoo appears, and it is safe from harm.`
    : `<b>${esc(familiar.name)}</b> comes out of <b>${esc(wycce.name)}’s</b> skin.`);
}

/** See through the familiar's senses: take control of its token and look where it is. */
export function useSenses(wycce) {
  const familiar = familiarOf(wycce);
  const token = familiar?.getActiveTokens(true)?.[0];
  if ( !token ) return ui.notifications.info(`${familiar?.name ?? "The familiar"} is not on this scene.`);
  token.control({ releaseOthers: true });
  return canvas.animatePan({ x: token.center.x, y: token.center.y });
}
