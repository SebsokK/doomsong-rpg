import { SYSTEM_PATH } from "../config.mjs";
import * as catalog from "../helpers/catalog.mjs";
import * as gods from "./gods.mjs";
import { familiarOf, createFamiliar } from "./familiar.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));

/**
 * Becoming a wycce (Doomsong p. 166), run by the GM once a character has crafted their god's vow:
 * they gain the Avowed trait, write the vow and the heresy on their sheet, gain their familiar ability,
 * and choose the beast their familiar will be. A wycce who has no familiar yet can choose one here too.
 */
export default class BecomeWycce extends HandlebarsApplicationMixin(ApplicationV2) {
  constructor({ actor, ...options } = {}) {
    super(options);
    this.actor = actor;
    const god = gods.godOf(actor);
    this.choice = { god: gods.get(god?.id)?.id ?? null, beast: null, name: "", hex: false, takeSheet: true };
  }

  static DEFAULT_OPTIONS = {
    classes: ["doomsong", "ds-wycce"],
    tag: "form",
    window: { icon: "fa-solid fa-eye", resizable: true },
    position: { width: 860, height: 700 },
    form: { handler: BecomeWycce.#onChange, submitOnChange: true, closeOnSubmit: false },
    actions: {
      god: BecomeWycce.#onGod,
      beast: BecomeWycce.#onBeast,
      apply: BecomeWycce.#onApply
    }
  };

  static PARTS = {
    body: { template: `${SYSTEM_PATH}/templates/heresy/wycce.hbs`, scrollable: [".wy-gods", ".wy-detail"] }
  };

  /** Open the window for a character (GM). */
  static open(actor) {
    if ( !game.user.isGM ) return ui.notifications.warn("Only the GM can make a wycce.");
    if ( !gods.all().length ) return ui.notifications.warn("No Traitor God is known: a content module must provide them.");
    const id = `ds-wycce-${actor.id}`;
    const existing = foundry.applications.instances.get(id);
    if ( existing ) return existing.render({ force: true });
    return new this({ actor, id }).render({ force: true });
  }

  /** @override */
  get title() {
    return `${this.avowed ? "Choose a Familiar" : "Become a Wycce"}: ${this.actor.name}`;
  }

  /** Is the character already a wycce? Then only the familiar is left to choose. */
  get avowed() {
    return gods.isAvowed(this.actor);
  }

  get god() {
    return gods.get(this.choice.god);
  }

  /** @override */
  async _prepareContext() {
    const god = this.god;
    const avowed = this.avowed;
    const familiar = familiarOf(this.actor);
    const context = {
      actor: { name: this.actor.name, img: this.actor.img },
      avowed, locked: avowed && !!god,
      gods: gods.all().map(g => ({
        id: g.id, name: g.name, title: g.title, colour: g.colour, vow: g.vow, active: g.id === this.choice.god,
        // "The Sublime", "The Dread", "The Lamentide": the title without the name
        prefix: (g.title ?? "").replace(new RegExp(`\\s*\\b${g.name}\\b\\s*`, "i"), " ").trim(),
        villain: !!g.villain
      })),
      players: game.users.filter(u => !u.isGM && this.actor.testUserPermission(u, "OWNER")).map(u => u.name).join(", "),
      choice: this.choice,
      hexAbility: CONFIG.DOOMSONG.HERESY.hexAbility,
      hasHex: this.actor.items.some(i => (i.type === "ability") && (catalog.normName(i.name) === catalog.normName(CONFIG.DOOMSONG.HERESY.hexAbility)))
    };
    if ( !god ) return context;
    const ability = god.familiar === null ? null : (god.familiar?.ability ?? CONFIG.DOOMSONG.HERESY.familiarAbility);
    context.god = {
      ...god,
      colourLabel: { melano: "Melano (black)", albino: "Albino (white)" }[god.colour] ?? null,
      ability,
      traits: [CONFIG.DOOMSONG.ADVANCEMENT.avowed, ...(god.traits ?? [])],
      noFamiliar: god.familiar === null
    };
    if ( familiar ) context.familiar = { name: familiar.name, img: familiar.img };
    else if ( god.familiar !== null ) {
      const list = await gods.beastsFor(god);
      context.beasts = list.map(({ beast, suggested }) => ({
        id: beast.id, name: beast.name, img: beast.img, suggested, picked: beast.id === this.choice.beast,
        stats: [beast.toughness, beast.footing].every(v => v !== undefined) ? `${beast.toughness}/${beast.footing}` : ""
      }));
      context.anyBeast = !god.familiar?.only;
    }
    context.ready = !!god && (avowed ? (!familiar && !!this.choice.beast) : (god.familiar === null || !!familiar || !!this.choice.beast));
    return context;
  }

  static #onChange(event, form, formData) {
    const data = formData.object;
    this.choice.name = data.familiarName ?? this.choice.name;
    this.choice.hex = !!data.hex;
    this.choice.takeSheet = !!data.takeSheet;
  }

  static #onGod(event, target) {
    if ( this.avowed && this.god ) return;
    this.choice.god = target.dataset.god;
    this.choice.beast = null;
    this.render();
  }

  static #onBeast(event, target) {
    this.choice.beast = target.dataset.beast;
    this.render();
  }

  /**
   * A villain god's wycce becomes an NPC (Lord Have Mercy Upon Us, p. 40): its players keep only a limited view of
   * the character and its familiar, and no longer play it.
   * @param {Actor} actor
   * @returns {Promise<string[]>}  The names of the players who gave it up.
   */
  static async takeFromPlayers(actor) {
    const players = game.users.filter(u => !u.isGM && actor.testUserPermission(u, "OWNER"));
    if ( !players.length ) return [];
    const { LIMITED } = CONST.DOCUMENT_OWNERSHIP_LEVELS;
    const ownership = Object.fromEntries(players.map(u => [u.id, LIMITED]));
    await actor.update({ ownership });
    const familiar = familiarOf(actor);
    if ( familiar ) await familiar.update({ ownership });
    for ( const u of players.filter(u => u.character === actor) ) await u.update({ character: null });
    return players.map(u => u.name);
  }

  /** Make the character a wycce of the chosen god, and create their familiar. */
  static async #onApply(event, target) {
    const god = this.god;
    if ( !god ) return;
    const actor = this.actor;
    target.disabled = true;
    const cfg = CONFIG.DOOMSONG;
    const lines = [];
    const wasAvowed = this.avowed;
    try {
      if ( !wasAvowed ) {
        // The heresy, the vow, the god's counter
        const updates = { "system.details.heresy": god.name, "system.details.vow": god.vow ?? "", "system.wycce.vowBroken": false };
        if ( god.counter ) updates["system.wycce.counter"] = god.counter.start ?? 0;
        await actor.update(updates);
        // The Avowed trait and the god's own traits, the familiar ability, perhaps Hex
        const items = [];
        const owned = (type, name) => actor.items.some(i => (i.type === type) && (catalog.normName(i.name) === catalog.normName(name)));
        for ( const name of [cfg.ADVANCEMENT.avowed, ...(god.traits ?? [])] ) {
          if ( owned("trait", name) ) continue;
          const found = await catalog.findItem(["trait"], name);
          items.push(found && !found.generic ? catalog.itemData(found.doc) : { type: "trait", name, img: cfg.ITEM_ICONS.trait });
          lines.push(`Gains the <b>${esc(name)}</b> trait.`);
        }
        const abilities = [];
        if ( god.familiar !== null ) abilities.push(god.familiar?.ability ?? cfg.HERESY.familiarAbility);
        if ( this.choice.hex ) abilities.push(cfg.HERESY.hexAbility);
        for ( const name of abilities ) {
          if ( owned("ability", name) ) continue;
          const found = await catalog.findItem(["ability"], name);
          if ( !found || found.generic ) {
            ui.notifications.warn(`The ${name} ability was not found in the compendia.`);
            continue;
          }
          items.push(catalog.itemData(found.doc, { system: { level: 1 } }));
          lines.push(`Gains the <b>${esc(name)}</b> ability.`);
        }
        if ( items.length ) await actor.createEmbeddedDocuments("Item", items);
        lines.unshift(`Vows: <em>${esc(god.vow ?? "")}</em>`);
        if ( god.counter ) lines.push(`${esc(god.counter.label)}: ${god.counter.start ?? 0} (of ${god.counter.max}).`);
      }
      // The familiar
      if ( (god.familiar !== null) && !familiarOf(actor) && this.choice.beast ) {
        const beast = (await gods.loadBeasts()).find(b => b.id === this.choice.beast);
        if ( beast ) {
          const familiar = await createFamiliar(actor, beast, { name: this.choice.name, colour: god.colour });
          lines.push(`Their familiar: <b>${esc(familiar.name)}</b>, ${(() => { const named = beast.name.toLowerCase(); const w = `${god.colour && !named.includes(god.colour) ? `${god.colour} ` : ""}${named}`; return `${/^[aeiou]/.test(w) ? "an" : "a"} ${esc(w)}`; })()}.`);
        }
      }
    } catch (err) {
      target.disabled = false;
      throw err;
    }
    // Told to the players before a villain god takes the character from them
    const whisper = game.users.filter(u => u.isGM || actor.testUserPermission(u, "OWNER")).map(u => u.id);
    if ( god.villain && !wasAvowed && this.choice.takeSheet ) {
      const names = await BecomeWycce.takeFromPlayers(actor);
      if ( names.length ) lines.push(`${esc(names.join(", "))} ${names.length === 1 ? "gives" : "give"} the character sheet to the GM: <b>${esc(actor.name)}</b> is now an NPC.`);
    }
    await ChatMessage.create({
      whisper, speaker: { alias: god.title },
      content: `<div class="doomsong ds-xp-card ds-wycce-card"><header><i class="fa-solid fa-eye"></i>`
        + `<span class="blackletter">${esc(actor.name)}</span><small>${esc(wasAvowed ? "A familiar" : `Wycce of ${god.title}`)}</small></header>`
        + `<ul>${lines.map(l => `<li>${l}</li>`).join("")}</ul></div>`
    });
    await this.close();
  }
}
