import { SYSTEM_ID, SYSTEM_PATH } from "../config.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));

/**
 * The link that makes a creature resist a hex: a [corruption] check that carries the hex, so a failure
 * offers to apply the Hexed condition. Rolled by the selected token's actor (or the user's character).
 * @param {{effect: string, difficulty: number, crafterName?: string, item?: string}} hex
 */
export function touchLink(hex) {
  const attr = s => esc(s ?? "").replace(/"/g, "&quot;");
  return `<a class="ds-check ds-check-corruption" data-check="corruption" data-difficulty="${hex.difficulty}" `
    + `data-hex-effect="${attr(hex.effect)}" data-hex-crafter="${attr(hex.crafterName)}" data-hex-item="${attr(hex.item)}" `
    + `data-tooltip="Whoever touches it rolls (select their token)"><i class="fa-solid fa-biohazard" inert></i>corruption, difficulty ${hex.difficulty}</a>`;
}

/**
 * Crafting a hex (Doomsong p. 166), during downtime: choose a curse-like effect and weave it into an item.
 * A creature that touches it must resist [corruption, difficulty 5] or gain the Hexed condition for D6 days;
 * the difficulty rises by 2 for each thing that strengthens the hex.
 */
export default class HexCrafter extends HandlebarsApplicationMixin(ApplicationV2) {
  constructor({ actor, ...options } = {}) {
    super(options);
    this.actor = actor;
    this.choice = { itemId: "", newName: "", effect: "", boosts: {} };
  }

  static DEFAULT_OPTIONS = {
    classes: ["doomsong", "ds-hex"],
    tag: "form",
    window: { icon: "fa-solid fa-hand-sparkles", resizable: false },
    position: { width: 520, height: "auto" },
    form: { handler: HexCrafter.#onChange, submitOnChange: true, closeOnSubmit: false },
    actions: { weave: HexCrafter.#onWeave }
  };

  static PARTS = {
    body: { template: `${SYSTEM_PATH}/templates/heresy/hex.hbs` }
  };

  /** Open the window for a wycce with the Hex ability. */
  static open(actor) {
    if ( !actor?.isOwner ) return;
    const id = `ds-hex-${actor.id}`;
    const existing = foundry.applications.instances.get(id);
    if ( existing ) return existing.render({ force: true });
    return new this({ actor, id }).render({ force: true });
  }

  /** @override */
  get title() {
    return `Craft a Hex: ${this.actor.name}`;
  }

  get difficulty() {
    const cfg = CONFIG.DOOMSONG.HERESY;
    return cfg.hexDifficulty + (2 * Object.keys(cfg.hexBoosts).filter(k => this.choice.boosts[k]).length);
  }

  /** @override */
  async _prepareContext() {
    const cfg = CONFIG.DOOMSONG.HERESY;
    const items = this.actor.items.filter(i => ["weapon", "armour", "gear"].includes(i.type))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(i => ({ id: i.id, name: i.name, sel: i.id === this.choice.itemId, hexed: !!i.getFlag(SYSTEM_ID, "hex") }));
    return {
      choice: this.choice,
      items,
      newItem: !this.choice.itemId,
      heresy: this.actor.system.details.heresy,
      boosts: Object.entries(cfg.hexBoosts).map(([key, label]) => ({ key, label, checked: !!this.choice.boosts[key] })),
      base: cfg.hexDifficulty,
      difficulty: this.difficulty
    };
  }

  static #onChange(event, form, formData) {
    const data = foundry.utils.expandObject(formData.object);
    const rerender = (data.itemId ?? "") !== this.choice.itemId || JSON.stringify(data.boosts ?? {}) !== JSON.stringify(this.choice.boosts);
    this.choice.itemId = data.itemId ?? "";
    this.choice.newName = data.newName ?? "";
    this.choice.effect = data.effect ?? "";
    this.choice.boosts = Object.fromEntries(Object.entries(data.boosts ?? {}).filter(([, v]) => v));
    // Text is kept without redrawing, so a click on the button right after typing is not lost
    if ( rerender ) this.render();
  }

  /** Weave the hex into the item, and tell the GM and the crafter how it is resisted. */
  static async #onWeave(event, target) {
    const s = this.choice;
    const form = this.element;
    s.effect = form.querySelector("[name=effect]")?.value ?? s.effect;
    s.newName = form.querySelector("[name=newName]")?.value ?? s.newName;
    if ( !s.effect.trim() ) return ui.notifications.warn("Describe the hex’s effect.");
    const actor = this.actor;
    let item = actor.items.get(s.itemId);
    if ( !item && !s.newName.trim() ) return ui.notifications.warn("Name the item the hex is woven into.");
    target.disabled = true;
    const hex = { effect: s.effect.trim(), difficulty: this.difficulty, crafter: actor.uuid, crafterName: actor.name };
    if ( item ) await item.setFlag(SYSTEM_ID, "hex", hex);
    else {
      [item] = await actor.createEmbeddedDocuments("Item", [{
        type: "gear", name: s.newName.trim(), img: "icons/magic/control/voodoo-doll-pain-damage-purple.webp",
        flags: { [SYSTEM_ID]: { hex } }
      }]);
    }
    const whisper = game.users.filter(u => u.isGM || actor.testUserPermission(u, "OWNER")).map(u => u.id);
    const boosts = Object.entries(CONFIG.DOOMSONG.HERESY.hexBoosts).filter(([k]) => s.boosts[k]).map(([, label]) => label);
    await ChatMessage.create({
      whisper, speaker: ChatMessage.getSpeaker({ actor }),
      content: `<div class="doomsong ds-xp-card ds-hex-card"><header><i class="fa-solid fa-hand-sparkles"></i>`
        + `<span class="blackletter">Hex</span><small>woven by ${esc(actor.name)}</small></header>`
        + `<p><b>${esc(item.name)}</b>: <em>${esc(hex.effect)}</em></p>`
        + (boosts.length ? `<p class="hint">Strengthened: ${boosts.map(esc).join("; ")}.</p>` : "")
        + `<p>A creature that touches it must resist ${touchLink({ ...hex, item: item.name })} or be Hexed for D6 days.</p></div>`
    });
    await this.close();
  }
}
