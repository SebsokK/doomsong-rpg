import { askGM } from "../helpers/queries.mjs";
import * as catalog from "../helpers/catalog.mjs";
import * as extensions from "../helpers/extensions.mjs";

const { normName } = catalog;
const PHYSICAL = ["weapon", "armour", "gear"];

/**
 * The item data of a guild preset's stored gear.
 * @param {string|object} entry   A name, {name, base}, {uuid}, or item data.
 * @returns {Promise<object|null>}
 */
async function presetItem(entry) {
  if ( typeof entry === "string" ) entry = { name: entry };
  if ( entry.uuid ) {
    const doc = await foundry.utils.fromUuid(entry.uuid);
    return doc ? catalog.itemData(doc, entry.name ? { name: entry.name } : {}) : null;
  }
  if ( entry.type ) return entry;
  // A rolled quantity ("D6 bottles of fine wine")
  if ( typeof entry.quantity === "string" ) entry = { ...entry, quantity: (await new Roll(entry.quantity).evaluate()).total };
  const found = await catalog.findItem(PHYSICAL, entry.base ?? entry.name);
  const changes = { name: entry.name, ...(entry.quantity ? { system: { quantity: entry.quantity } } : {}) };
  if ( found && !found.generic ) return catalog.itemData(found.doc, changes);
  return foundry.utils.mergeObject({ type: "gear", name: entry.name, img: CONFIG.DOOMSONG.ITEM_ICONS?.gear }, changes);
}

/**
 * The Doomsong Actor document.
 */
export default class DoomsongActor extends Actor {

  /** Is this actor doomed (holding the Doomcoin)? */
  get isDoomed() {
    return doomsong.doomcoin.isDoomed(this);
  }

  /**
   * Change toughness or footing by a delta, respecting the rules' floors.
   * Routed through the GM when the current user does not own the actor.
   * @param {"toughness"|"footing"} resource
   * @param {number} delta
   * @param {object} [options]
   * @param {number} [options.min=0]      Lowest value this change may reach (e.g. 1 for "to a minimum of 1").
   * @returns {Promise<number|null>}      The new value.
   */
  async modifyResource(resource, delta, { min = 0 } = {}) {
    if ( !this.isOwner ) return askGM("modifyResource", { uuid: this.uuid, resource, delta, min });
    const res = this.system[resource];
    if ( !res ) return null;
    const current = this._source.system[resource].value;
    let value = current + delta;
    if ( delta < 0 ) value = Math.max(Math.min(min, current), value);
    value = Math.max(0, value);
    if ( (resource === "toughness") && (delta > 0) ) value = Math.min(value, res.max);
    if ( value === current ) return value;
    await this.update({ [`system.${resource}.value`]: value });
    return value;
  }

  /**
   * The condition items of this actor with a name.
   * @param {string} name
   * @returns {Item[]}
   */
  conditionsNamed(name) {
    const n = normName(name);
    return this.items.filter(i => (i.type === "condition") && (normName(i.name) === n));
  }

  /** Does this actor have a condition, as an item or a token status? */
  hasCondition(name) {
    return this.conditionsNamed(name).length > 0 || this.statuses.has(name.toLowerCase());
  }

  /**
   * Gain a condition, from the compendia when it is described there.
   * @param {string} name
   * @returns {Promise<boolean>}  Whether it was added (false if already there).
   */
  async addCondition(name) {
    if ( this.hasCondition(name) ) return false;
    const found = await catalog.findItem(["condition"], name);
    const data = found && !found.generic ? catalog.itemData(found.doc)
      : { type: "condition", name, img: CONFIG.DOOMSONG.ITEM_ICONS.condition };
    await this.createEmbeddedDocuments("Item", [data]);
    return true;
  }

  /**
   * Remove a condition: its items and its token status.
   * @param {string} name
   * @returns {Promise<boolean>}  Whether there was one.
   */
  async removeCondition(name) {
    const items = this.conditionsNamed(name);
    const status = this.statuses.has(name.toLowerCase());
    if ( items.length ) await this.deleteEmbeddedDocuments("Item", items.map(i => i.id));
    if ( status ) await this.toggleStatusEffect(name.toLowerCase(), { active: false });
    return !!(items.length || status);
  }

  /**
   * Lose max toughness to a failed [endure] (p. 102): it is remembered, to be regained later.
   * @param {number} [n=1]
   */
  async loseMaxToughness(n = 1) {
    const t = this._source.system.toughness;
    const max = Math.max(0, t.max - n);
    const lost = t.max - max;
    if ( !lost ) return;
    await this.update({
      "system.toughness.max": max,
      "system.toughness.value": Math.min(t.value, max),
      "system.endureLoss": (this._source.system.endureLoss ?? 0) + lost
    });
  }

  /**
   * Regain 1 max toughness lost to [endure] (by eating a ration or resting).
   * @returns {Promise<boolean>}  Whether any had been lost.
   */
  async regainMaxToughness() {
    const loss = this._source.system.endureLoss ?? 0;
    if ( !loss ) return false;
    await this.update({ "system.toughness.max": this._source.system.toughness.max + 1, "system.endureLoss": loss - 1 });
    return true;
  }

  /**
   * Gain or spend xp. A character holds at most 10xp: any more is wasted.
   * Routed through the GM when the current user does not own the actor.
   * @param {number} delta
   * @returns {Promise<{xp: number, wasted: number}|null>}  The new total and the xp lost to the cap.
   */
  async modifyXp(delta) {
    if ( !this.isOwner ) return askGM("modifyXp", { uuid: this.uuid, delta });
    if ( this.type !== "character" ) return null;
    const current = this._source.system.xp;
    const raw = current + delta;
    const xp = Math.clamp(raw, 0, 10);
    if ( xp !== current ) await this.update({ "system.xp": xp });
    return { xp, wasted: Math.max(0, raw - 10) };
  }

  /**
   * Sign this guild's contract (p. 77): the character joins the roster as an active member.
   * Routed through the GM when the current user does not own the guild.
   * @param {Actor} character
   * @returns {Promise<boolean>}  Whether a new signature was added.
   */
  async signContract(character) {
    if ( (this.type !== "guild") || !character ) return false;
    if ( !this.isOwner ) return askGM("signContract", { uuid: this.uuid, character: character.uuid });
    const sys = this._source.system;
    if ( sys.signatures.some(s => s.actor === character.uuid) ) return false;
    const literate = character.items.some(i => (i.type === "trait") && (normName(i.name) === normName(CONFIG.DOOMSONG.GUILD.literate)));
    const members = foundry.utils.deepClone(sys.members);
    const member = members.find(m => m.actor === character.uuid);
    if ( member ) member.status = "active";
    else members.push({ actor: character.uuid, name: character.name, role: "", traits: "", status: "active" });
    await this.update({
      "system.members": members,
      "system.signatures": [...sys.signatures, { actor: character.uuid, name: character.name, literate, time: Date.now() }]
    });
    return true;
  }

  /**
   * Fill this guild from a ready-made guild of an extension: its details, roster, contract and stored gear.
   * @param {string} key   "extensionId.presetId"
   */
  async applyGuildPreset(key) {
    if ( this.type !== "guild" ) return;
    const found = doomsong.extensions.guildPresets().find(p => p.key === key);
    if ( !found ) throw new Error(`No guild preset ${key}.`);
    const { ext, preset } = found;
    const system = foundry.utils.mergeObject({ purpose: "", hierarchy: "", members: [], supply: [], contract: extensions.defaultContract(), notes: "" },
      foundry.utils.deepClone(preset.system ?? {}));
    // The characters and actors already enrolled stay on the roster, after the guild's own recruits
    const enrolled = this._source.system.members.filter(m => m.actor && !system.members.some(p => p.actor === m.actor));
    system.members = [...system.members, ...enrolled];
    const uses = new Set(this._source.system.extensions);
    const g = ext.guild;
    if ( g.tabs.length || g.roles.length || g.facilities.length || g.offices.length ) uses.add(ext.id);
    system.extensions = [...uses];
    system.extensionData = { ...this._source.system.extensionData, ...(preset.system?.extensionData ?? {}) };
    await this.update({ name: preset.name, img: preset.img ?? this.img, system });
    const items = [];
    for ( const entry of preset.items ?? [] ) items.push(await presetItem(entry));
    // In the preset's order, after what is already stored
    const base = Math.max(0, ...this.items.map(i => i.sort));
    const data = items.filter(Boolean).map((d, i) => ({ ...d, sort: base + ((i + 1) * 100) }));
    if ( data.length ) await this.createEmbeddedDocuments("Item", data);
  }

  /**
   * Open the check dialog for this actor.
   * @param {string} [kind="standard"]
   * @param {object} [options]
   */
  rollCheck(kind = "standard", options = {}) {
    return doomsong.rollCheck({ ...options, actor: this, kind });
  }

  /* -------------------------------------------- */

  /** @inheritDoc */
  async _preCreate(data, options, user) {
    if ( (await super._preCreate(data, options, user)) === false ) return false;
    const updates = {};
    // A guild is the party's shared record: every player may keep it, as the book suggests (p. 14)
    if ( this.type === "guild" ) {
      if ( data.ownership?.default === undefined ) updates["ownership.default"] = CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER;
      updates.prototypeToken = { actorLink: true, disposition: CONST.TOKEN_DISPOSITIONS.FRIENDLY, displayBars: CONST.TOKEN_DISPLAY_MODES.NONE };
      if ( !data.img ) updates.img = CONFIG.DOOMSONG.ASSETS.crest;
      if ( !data.system?.contract ) updates["system.contract"] = extensions.defaultContract();
      this.updateSource(updates);
      return;
    }
    // Characters and familiars are friends, one of a kind, and see for themselves
    if ( (this.type === "character") || data.system?.master ) {
      updates.prototypeToken = { actorLink: true, disposition: CONST.TOKEN_DISPOSITIONS.FRIENDLY, sight: { enabled: true } };
    }
    else updates.prototypeToken = { disposition: CONST.TOKEN_DISPOSITIONS.HOSTILE };
    updates.prototypeToken.displayBars = CONST.TOKEN_DISPLAY_MODES.OWNER_HOVER;
    updates.prototypeToken.bar1 = { attribute: "toughness" };
    updates.prototypeToken.bar2 = { attribute: "footing" };
    this.updateSource(updates);
  }

  /** @inheritDoc */
  async _preUpdate(changes, options, user) {
    if ( (await super._preUpdate(changes, options, user)) === false ) return false;
    // Remember toughness lost, for the familiar bond (several actors may share one update's options)
    const next = foundry.utils.getProperty(changes, "system.toughness.value");
    const before = this._source.system.toughness?.value ?? 0;
    let loss = (next === undefined) ? 0 : before - next;
    // Toughness that only follows a lower maximum (a disease, [endure]) is not lost: the bond ignores it
    const max = foundry.utils.getProperty(changes, "system.toughness.max");
    if ( (loss > 0) && (max !== undefined) && (max < (this._source.system.toughness?.max ?? 0)) ) {
      loss -= Math.min(loss, Math.max(0, before - max));
    }
    if ( loss > 0 ) options.dsToughnessLoss = { ...(options.dsToughnessLoss ?? {}), [this.id]: loss };
  }

  /** @inheritDoc */
  _onUpdate(changed, options, userId) {
    super._onUpdate(changed, options, userId);
    const loss = options.dsToughnessLoss?.[this.id];
    if ( loss && !options.dsBond ) doomsong.familiars.onToughnessLost(this, loss, userId);
    if ( userId !== game.user.id ) return;
    const sys = changed.system ?? {};
    if ( sys.footing?.value !== undefined ) this.#syncStatus("prone", this.system.footing.value <= 0);
    if ( sys.toughness?.value !== undefined ) this.#syncStatus("unconscious", this.system.toughness.value <= 0);
  }

  /** Keep the prone and unconscious token statuses in step with footing and toughness. */
  async #syncStatus(id, active) {
    if ( this.statuses.has(id) === active ) return;
    await this.toggleStatusEffect(id, { active });
  }
}
