import { SYSTEM_PATH } from "../config.mjs";
import { parseStatblock } from "../helpers/statblock-parser.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const ROMAN = ["", "I", "II", "III", "IV", "V", "VI"];

/**
 * Paste a statblock from the books, check the preview, and create (or fill) an NPC.
 * The text cannot tell which act each action belongs to, nor which trait is defining:
 * the preview lets the GM fix both in a click.
 */
export default class StatblockImporter extends HandlebarsApplicationMixin(ApplicationV2) {
  constructor({ actor = null, folder = null, ...options } = {}) {
    super(options);
    this.actor = actor;
    this.folder = folder;
  }

  static DEFAULT_OPTIONS = {
    classes: ["doomsong", "statblock-importer"],
    tag: "form",
    window: { title: "Import a Statblock", icon: "fa-solid fa-paste", resizable: true },
    position: { width: 940, height: 680 },
    form: { handler: StatblockImporter.#onSubmit, submitOnChange: false, closeOnSubmit: false },
    actions: {
      setKind: StatblockImporter.#onSetKind,
      toggleTrait: StatblockImporter.#onToggleTrait,
      toggleFlag: StatblockImporter.#onToggleFlag,
      removeEntry: StatblockImporter.#onRemoveEntry,
      create: StatblockImporter.#onCreate
    }
  };

  static PARTS = {
    paste: { template: `${SYSTEM_PATH}/templates/apps/statblock-paste.hbs` },
    preview: { template: `${SYSTEM_PATH}/templates/apps/statblock-preview.hbs`, scrollable: [".sb-entries"] }
  };

  /** @override */
  get title() {
    return this.actor ? `Import a Statblock into ${this.actor.name}` : "Import a Statblock";
  }

  /** The pasted text. */
  text = "";

  /** The statblock being prepared, as parsed then corrected. */
  data = null;

  /** Has the GM edited the preview? A new paste then asks before replacing it. */
  #edited = false;

  /** @override */
  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);
    if ( partId === "paste" ) context.text = this.text;
    if ( partId === "preview" ) {
      const d = this.data;
      context.ready = !!d && !!d.name;
      context.data = d;
      context.updating = !!this.actor;
      context.acts = [1, 2, 3, 4, 5, 6];
      if ( d ) {
        context.entries = d.entries.map((e, i) => ({
          ...e, index: i,
          isAbility: e.kind === "ability",
          kinds: [{ id: "ability", label: "A", tooltip: "Ability" },
            ...[1, 2, 3, 4, 5, 6].map(n => ({ id: n, img: CONFIG.DOOMSONG.ASSETS.die(n), tooltip: `Act ${ROMAN[n]}` }))]
            .map(k => ({ ...k, on: k.id === e.kind })),
          checks: (e.text.match(/\[[^\]]+\]/g) ?? []).length
        }));
        const counts = Object.fromEntries([1, 2, 3, 4, 5, 6].map(n => [n, d.entries.filter(e => e.kind === n).length]));
        context.actStrip = [1, 2, 3, 4, 5, 6].map(n => ({
          n, img: CONFIG.DOOMSONG.ASSETS.die(n), count: counts[n], empty: !counts[n], double: counts[n] > 1
        }));
        context.traitText = d.traits.map(t => t.name).join(", ");
        // The act-count warning goes once the GM has checked the acts; empty acts are always pointed out
        const warnings = d.warnings.filter(w => !this.#edited || !/for 6 acts/.test(w));
        const empty = [1, 2, 3, 4, 5, 6].filter(n => !counts[n]);
        if ( empty.length && empty.length < 6 ) warnings.push(`No action in act ${empty.map(n => ROMAN[n]).join(", ")}.`);
        context.warnings = warnings;
      }
    }
    return context;
  }

  /** @override */
  _onRender(context, options) {
    super._onRender(context, options);
    const area = this.element.querySelector("textarea[name=statblock]");
    if ( area && !area.dataset.bound ) {
      area.dataset.bound = "1";
      const reparse = foundry.utils.debounce(() => this.#parse(area.value), 250);
      area.addEventListener("input", reparse);
      if ( !this.text ) area.focus();
    }
    // Preview fields write straight into the data, without re-rendering
    for ( const input of this.element.querySelectorAll(".sb-preview [data-field]") ) {
      input.addEventListener("change", event => this.#onFieldChange(event));
    }
    // Entry texts grow with their content
    const fit = ta => { ta.style.height = "auto"; ta.style.height = `${ta.scrollHeight + 2}px`; };
    for ( const ta of this.element.querySelectorAll(".sb-entry-text") ) {
      fit(ta);
      ta.addEventListener("input", () => fit(ta));
    }
  }

  /** Parse the pasted text into a fresh preview. */
  async #parse(text) {
    this.text = text;
    if ( this.#edited && this.data ) {
      const ok = await foundry.applications.api.DialogV2.confirm({
        window: { title: "Replace the preview?" }, classes: ["doomsong"],
        content: "<p>The pasted text changed. Read it again and lose your corrections to the preview?</p>",
        rejectClose: false
      });
      if ( !ok ) return;
    }
    this.data = text.trim() ? parseStatblock(text) : null;
    if ( this.data ) {
      this.data.major = false;
      this.data.protection = 0;
    }
    this.#edited = false;
    this.render({ parts: ["preview"] });
  }

  #onFieldChange(event) {
    const input = event.currentTarget;
    const d = this.data;
    if ( !d ) return;
    const field = input.dataset.field;
    const index = Number(input.dataset.index);
    this.#edited = true;
    switch ( field ) {
      case "name": d.name = input.value.trim(); break;
      case "toughness": case "footing": case "protection":
        d[field] = Math.max(0, Number(input.value) || 0); break;
      case "traits": {
        const defining = new Set(d.traits.filter(t => t.defining).map(t => t.name));
        d.traits = input.value.split(/[,;•·]/).map(s => s.trim().toLowerCase()).filter(Boolean)
          .map(name => ({ name, defining: defining.has(name) }));
        d.large = d.large || d.traits.some(t => t.name === "large");
        return this.render({ parts: ["preview"] });
      }
      case "entryName": d.entries[index].name = input.value.trim(); break;
      case "entryText": d.entries[index].text = input.value.trim(); break;
    }
  }

  /* -------------------------------------------- */
  /*  Actions                                     */
  /* -------------------------------------------- */

  static #onSetKind(event, target) {
    const entry = this.data?.entries[Number(target.closest("[data-index]").dataset.index)];
    if ( !entry ) return;
    const kind = target.dataset.kind;
    entry.kind = kind === "ability" ? "ability" : Number(kind);
    this.#edited = true;
    this.render({ parts: ["preview"] });
  }

  static #onToggleTrait(event, target) {
    const trait = this.data?.traits[Number(target.dataset.index)];
    if ( !trait ) return;
    trait.defining = !trait.defining;
    this.#edited = true;
    this.render({ parts: ["preview"] });
  }

  static #onToggleFlag(event, target) {
    if ( !this.data ) return;
    const flag = target.dataset.flag;
    this.data[flag] = !this.data[flag];
    this.#edited = true;
    this.render({ parts: ["preview"] });
  }

  static #onRemoveEntry(event, target) {
    const index = Number(target.closest("[data-index]").dataset.index);
    this.data?.entries.splice(index, 1);
    this.#edited = true;
    this.render({ parts: ["preview"] });
  }

  static async #onSubmit() {}

  /** Create the NPC (or fill the actor this importer was opened from). */
  static async #onCreate() {
    const d = this.data;
    if ( !d?.name ) return ui.notifications.warn("Paste a statblock first.");
    const system = {
      toughness: { value: d.toughness ?? 1, max: d.toughness ?? 1 },
      footing: { value: d.footing ?? 0, max: d.footing ?? 0 },
      protection: d.protection ?? 0,
      major: !!d.major,
      large: !!d.large,
      traits: d.traits.map(t => ({ name: t.name, defining: t.defining })),
      abilities: d.entries.filter(e => e.kind === "ability").map(e => ({ name: e.name, text: e.text })),
      moves: d.entries.filter(e => e.kind !== "ability").map(e => ({ act: e.kind, name: e.name, text: e.text }))
        .sort((a, b) => a.act - b.act)
    };
    let actor = this.actor;
    if ( actor ) {
      const ok = await foundry.applications.api.DialogV2.confirm({
        window: { title: "Replace the statblock?" }, classes: ["doomsong"],
        content: `<p>Replace the statblock of <b>${foundry.utils.escapeHTML(actor.name)}</b> (name, stats, traits, abilities and actions)? Its portrait, items and notes are kept.</p>`,
        rejectClose: false
      });
      if ( !ok ) return;
      // Field by field, so the description and notes stay
      const update = { name: d.name };
      for ( const [key, value] of Object.entries(system) ) update[`system.${key}`] = value;
      await actor.update(update);
    }
    else {
      actor = await Actor.implementation.create({ name: d.name, type: "npc", folder: this.folder, system });
      if ( !actor ) return;
    }
    ui.notifications.info(`${actor.name} is ready.`);
    await this.close();
    actor.sheet.render({ force: true });
  }
}
