const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;
const TextEditor = foundry.applications.ux.TextEditor.implementation;
import { loadCatalog, itemTooltip } from "../helpers/catalog.mjs";
import { SYSTEM_PATH } from "../config.mjs";

/**
 * Shared behaviour of the Doomsong actor sheets.
 */
export default class DoomsongActorSheet extends HandlebarsApplicationMixin(ActorSheetV2) {

  static DEFAULT_OPTIONS = {
    classes: ["doomsong", "actor-sheet"],
    form: { submitOnChange: true },
    window: { resizable: true },
    actions: {
      createItem: DoomsongActorSheet.#onCreateItem,
      editItem: DoomsongActorSheet.#onEditItem,
      deleteItem: DoomsongActorSheet.#onDeleteItem,
      useItem: DoomsongActorSheet.#onUseItem,
      toggleItem: DoomsongActorSheet.#onToggleItem,
      rollCheck: DoomsongActorSheet.#onRollCheck,
      stepResource: { handler: DoomsongActorSheet.#onStepResource, buttons: [0, 2] },
      giveDoomcoin: DoomsongActorSheet.#onGiveDoomcoin
    }
  };

  /* -------------------------------------------- */
  /*  Limited view                                */
  /* -------------------------------------------- */

  /** The sheet a user with only limited permission sees: portrait, name and the public text. */
  static LIMITED_PART = { template: `${SYSTEM_PATH}/templates/sheets/limited.hbs`, scrollable: [".ds-limited-text"] };

  /** The width and height of the limited view. */
  static LIMITED_POSITION = { width: 420, height: "auto" };

  /** Does this user see only the limited view (a wycce taken by a villain god, an NPC shown to the players)? */
  get limitedView() {
    return !game.user.isGM && !this.actor.testUserPermission(game.user, "OBSERVER");
  }

  /** The view last rendered: true for the limited one, null before the first render. */
  #renderedLimited = null;

  /** @override */
  _configureRenderParts(options) {
    if ( this.limitedView ) return { limited: foundry.utils.deepClone({ templates: [], ...DoomsongActorSheet.LIMITED_PART }) };
    return super._configureRenderParts(options);
  }

  /** @override: switching between the full and the limited views renders every part of the new one. */
  _configureRenderOptions(options) {
    super._configureRenderOptions(options);
    const limited = this.limitedView;
    if ( limited ) options.parts = ["limited"];
    else if ( this.#renderedLimited ) options.parts = Object.keys(this._configureRenderParts(options));
  }

  /** @override: the parts of the other view leave the window. */
  _replaceHTML(result, content, options) {
    const limited = this.limitedView;
    if ( (this.#renderedLimited !== null) && (this.#renderedLimited !== limited) ) content.replaceChildren();
    return super._replaceHTML(result, content, options);
  }

  /** @override */
  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);
    if ( partId === "limited" ) Object.assign(context, await this._prepareLimitedContext());
    return context;
  }

  /**
   * What the limited view shows besides the portrait and the name. Subclasses say which text is public.
   * @returns {Promise<{subtitle: string, html: string}>}
   * @protected
   */
  async _prepareLimitedContext() {
    const sys = this.actor.system;
    const text = { character: sys.biography, npc: sys.description }[this.actor.type] ?? "";
    const subtitle = this.actor.type === "guild" ? (sys.purpose ?? "") : "";
    return { limited: { subtitle, html: text ? await this._enrich(text) : "" } };
  }

  /* -------------------------------------------- */

  /** @override */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const actor = this.actor;
    await loadCatalog();   // descriptions of the compendium items, for the tooltips
    Object.assign(context, {
      actor,
      system: actor.system,
      systemFields: actor.system.schema.fields,
      cfg: CONFIG.DOOMSONG,
      isGM: game.user.isGM,
      doomed: actor.isDoomed,
      owner: actor.isOwner
    });
    return context;
  }

  /**
   * Enrich an HTML field for display.
   * @param {string} html
   */
  async _enrich(html) {
    return TextEditor.enrichHTML(html ?? "", {
      secrets: this.actor.isOwner,
      relativeTo: this.actor,
      rollData: this.actor.getRollData()
    });
  }

  /** Item row data used by every list. */
  _itemContext(item) {
    return {
      id: item.id,
      uuid: item.uuid,
      name: item.name,
      img: item.img,
      type: item.type,
      system: item.system,
      summary: item.system.summary,
      tip: itemTooltip(item)
    };
  }

  /** @override */
  async _onRender(context, options) {
    await super._onRender(context, options);
    this.element.dataset.actorUuid = this.actor.uuid;
    // The limited view has its own size; back to the full view, the sheet takes its usual size again
    const limited = this.limitedView;
    this.element.classList.toggle("limited", limited);
    if ( limited !== this.#renderedLimited ) {
      if ( limited ) this.setPosition({ ...DoomsongActorSheet.LIMITED_POSITION });
      else if ( this.#renderedLimited ) {
        const { width, height } = this.options.position;
        this.setPosition({ width, height });
      }
    }
    this.#renderedLimited = limited;
  }

  /* -------------------------------------------- */
  /*  Drag and drop                               */
  /* -------------------------------------------- */

  /**
   * @override
   * Gear dragged from another actor's sheet changes hands (to the guild's storage, back to a character…)
   * rather than being copied, when the user owns both. A guild only stores gear.
   */
  async _onDropItem(event, item) {
    if ( !this.actor.isOwner ) return null;
    const physical = ["weapon", "armour", "gear"].includes(item.type);
    if ( (this.actor.type === "guild") && !physical ) {
      ui.notifications.warn("Only gear, weapons and armour can be kept in the guild’s storage.");
      return null;
    }
    const from = item.parent;
    const handOver = physical && (from instanceof Actor) && (from !== this.actor) && from.isOwner;
    if ( !handOver ) return super._onDropItem(event, item);
    const data = item.toObject();
    delete data._id;
    if ( this.actor.type === "character" ) data.system.location = "stowed";
    const [created] = await this.actor.createEmbeddedDocuments("Item", [data]);
    if ( created ) await item.delete();
    return created ?? null;
  }

  /* -------------------------------------------- */
  /*  Actions                                     */
  /* -------------------------------------------- */

  static async #onCreateItem(event, target) {
    const { type, ...data } = target.dataset;
    const system = {};
    if ( data.location ) system.location = data.location;
    if ( data.kind ) system.kind = data.kind;
    if ( data.shield ) system.shield = true;
    if ( data.defining ) system.defining = true;
    const label = game.i18n.localize(CONFIG.Item.typeLabels[type]);
    const [item] = await this.actor.createEmbeddedDocuments("Item", [{ type, name: `New ${label}`, system }]);
    item?.sheet.render({ force: true });
  }

  static #onEditItem(event, target) {
    const id = target.closest("[data-item-id]")?.dataset.itemId;
    this.actor.items.get(id)?.sheet.render({ force: true });
  }

  static async #onDeleteItem(event, target) {
    const id = target.closest("[data-item-id]")?.dataset.itemId;
    const item = this.actor.items.get(id);
    if ( !item ) return;
    if ( event.shiftKey ) return item.delete();
    return item.deleteDialog();
  }

  static #onUseItem(event, target) {
    const id = target.closest("[data-item-id]")?.dataset.itemId;
    const item = this.actor.items.get(id);
    return item?.use({ strike: target.dataset.strike });
  }

  /** Toggle a boolean or cycle a choice on an embedded item: data-field, optional data-values="a,b". */
  static async #onToggleItem(event, target) {
    const id = target.closest("[data-item-id]")?.dataset.itemId;
    const item = this.actor.items.get(id);
    if ( !item ) return;
    const field = target.dataset.field;
    const current = foundry.utils.getProperty(item, field);
    let value;
    if ( target.dataset.values ) {
      const values = target.dataset.values.split(",");
      value = values[(values.indexOf(String(current)) + 1) % values.length];
    }
    else value = !current;
    await item.update({ [field]: value });
  }

  static #onRollCheck(event, target) {
    const { kind, mode, difficulty, modifier } = target.dataset;
    return this.actor.rollCheck(kind ?? "standard", {
      mode,
      difficulty: difficulty !== undefined ? Number(difficulty) : undefined,
      fixedModifier: modifier !== undefined ? Number(modifier) : undefined
    });
  }

  /** Left click +1, right click −1 on a resource value. */
  static async #onStepResource(event, target) {
    if ( !this.isEditable ) return;
    const { resource, part = "value" } = target.dataset;
    const delta = event.button === 2 ? -1 : 1;
    const path = `system.${resource}.${part}`;
    const current = foundry.utils.getProperty(this.actor._source, path) ?? 0;
    await this.actor.update({ [path]: Math.max(0, current + delta) });
  }

  static async #onGiveDoomcoin() {
    if ( !game.user.isGM ) return;
    const uuid = this.actor.isDoomed ? "" : this.actor.uuid;
    await doomsong.doomcoin.setHolder(uuid);
  }
}
