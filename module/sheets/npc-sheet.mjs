import { SYSTEM_PATH } from "../config.mjs";
import DoomsongActorSheet from "./base-actor-sheet.mjs";

const LIST_FIELDS = ["traits", "abilities", "moves"];

/**
 * An NPC sheet laid out like the statblocks of the book, with an edit mode.
 */
export default class NpcSheet extends DoomsongActorSheet {

  static DEFAULT_OPTIONS = {
    classes: ["npc"],
    position: { width: 470, height: "auto" },
    window: {
      controls: [{ action: "toggleEdit", icon: "fa-solid fa-pen-to-square", label: "Edit statblock", ownership: "OWNER" }]
    },
    actions: {
      toggleEdit: NpcSheet.#onToggleEdit,
      addEntry: NpcSheet.#onAddEntry,
      removeEntry: NpcSheet.#onRemoveEntry,
      useMove: NpcSheet.#onUseMove,
      toggleFlag: NpcSheet.#onToggleFlag,
      importStatblock: NpcSheet.#onImportStatblock
    }
  };

  static PARTS = {
    sheet: { template: `${SYSTEM_PATH}/templates/sheets/npc/sheet.hbs`, scrollable: [".ds-npc-scroll"] }
  };

  /** Is the statblock in edit mode? */
  editMode = false;

  /** @override */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const sys = this.actor.system;
    const cfg = CONFIG.DOOMSONG;
    const enrich = html => this._enrich(html);
    // Statblock entries are short texts edited in plain textareas: show them without paragraph tags,
    // and turn line breaks back into <br> when displaying.
    const plain = t => (t ?? "").replace(/<\/p>\s*<p>/gi, "\n").replace(/<br\s*\/?>/gi, "\n").replace(/<\/?p>/gi, "").trim();
    const enrichEntry = t => enrich(plain(t).replace(/\n/g, "<br>"));

    const abilities = await Promise.all(sys.abilities.map(async (a, i) => ({ ...a, index: i, plain: plain(a.text), html: await enrichEntry(a.text) })));
    const movesByAct = sys.movesByAct;
    const whenLabel = w => doomsong.trackers?.whenLabel?.(w) ?? null;
    const acts = [];
    for ( const n of cfg.ACTS ) {
      // Actions that follow a campaign tracker: the ones that apply now come first, the others are set aside
      const moves = (await Promise.all(movesByAct[n].map(async m => ({ ...m, html: await enrichEntry(m.text), whenLabel: whenLabel(m.when) }))))
        .sort((a, b) => Number(b.active) - Number(a.active));
      // One label per group of actions sharing a condition
      const groups = [];
      for ( const m of moves ) {
        const last = groups.at(-1);
        if ( last && (last.label === m.whenLabel) && (last.active === m.active) ) last.moves.push(m);
        else groups.push({ label: m.whenLabel, active: m.active, moves: [m] });
      }
      acts.push({ n, img: cfg.ASSETS.die(n), groups, empty: !moves.length });
    }
    const extraDice = sys.extraDice.map(d => ({ count: d.count, label: whenLabel(d.when), active: doomsong.trackers?.whenMet?.(d.when) ?? true }))
      .filter(d => d.label);

    const master = doomsong.familiars.masterOf(this.actor);
    Object.assign(context, {
      master: master ? { name: master.name, tattoo: master.system.wycce.tattoo } : null,
      editMode: this.editMode && this.isEditable,
      abilities,
      acts,
      moves: sys.moves.map((m, i) => ({ ...m, index: i, plain: plain(m.text), whenLabel: whenLabel(m.when) })),
      extraDice,
      traits: sys.traits.map((t, i) => ({ ...t, index: i })),
      actOptions: cfg.ACTS.map(n => ({ value: n, label: `${n}` })),
      descriptionHTML: await enrich(sys.description),
      gear: this.actor.items.contents.sort((a, b) => a.sort - b.sort).map(i => this._itemContext(i)),
      actionDice: sys.actionDice
    });
    return context;
  }

  /** @override */
  _processFormData(event, form, formData) {
    const data = super._processFormData(event, form, formData);
    for ( const key of LIST_FIELDS ) {
      const value = data.system?.[key];
      if ( value && !Array.isArray(value) ) {
        data.system[key] = Object.keys(value).sort((a, b) => Number(a) - Number(b)).map(k => value[k]);
      }
    }
    // The form does not edit tracker conditions: keep them
    const moves = data.system?.moves;
    if ( Array.isArray(moves) ) {
      const source = this.actor._source.system.moves ?? [];
      moves.forEach((m, i) => { if ( source[i]?.when && !("when" in m) ) m.when = source[i].when; });
    }
    return data;
  }

  /* -------------------------------------------- */
  /*  Actions                                     */
  /* -------------------------------------------- */

  static #onToggleEdit() {
    this.editMode = !this.editMode;
    this.render();
  }

  static async #onAddEntry(event, target) {
    const key = target.dataset.list;
    const list = foundry.utils.deepClone(this.actor.system._source?.[key] ?? this.actor._source.system[key]);
    const defaults = {
      traits: { name: "trait", defining: false },
      abilities: { name: "Ability", text: "" },
      moves: { act: Number(target.dataset.act) || 1, name: "Action", text: "" }
    };
    list.push(defaults[key]);
    await this.actor.update({ [`system.${key}`]: list });
  }

  static async #onRemoveEntry(event, target) {
    const { list: key, index } = target.dataset;
    const list = foundry.utils.deepClone(this.actor._source.system[key]);
    list.splice(Number(index), 1);
    await this.actor.update({ [`system.${key}`]: list });
  }

  static async #onToggleFlag(event, target) {
    if ( !this.isEditable ) return;
    const field = target.dataset.field;
    await this.actor.update({ [`system.${field}`]: !this.actor.system[field] });
  }

  /** Post a move of the statblock to chat; its check links stay clickable there. */
  static async #onUseMove(event, target) {
    const index = Number(target.closest("[data-move]")?.dataset.move);
    const move = this.actor.system.moves[index];
    if ( !move ) return;
    const result = await doomsong.actions.useMove(this.actor, index);
    return doomsong.combat.spendForAct(this.actor, move.act, result);
  }

  /** Paste a statblock as text to fill this NPC. */
  static async #onImportStatblock() {
    return new doomsong.apps.StatblockImporter({ actor: this.actor }).render({ force: true });
  }
}
