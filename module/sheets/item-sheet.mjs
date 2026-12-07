import { SYSTEM_PATH } from "../config.mjs";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ItemSheetV2 } = foundry.applications.sheets;
const TextEditor = foundry.applications.ux.TextEditor.implementation;

/**
 * One sheet for every Doomsong item type.
 */
export default class DoomsongItemSheet extends HandlebarsApplicationMixin(ItemSheetV2) {

  static DEFAULT_OPTIONS = {
    classes: ["doomsong", "item-sheet"],
    position: { width: 520, height: 600 },
    window: { resizable: true },
    form: { submitOnChange: true },
    actions: {
      toggleProperty: DoomsongItemSheet.#onToggleProperty
    }
  };

  static PARTS = {
    sheet: { template: `${SYSTEM_PATH}/templates/sheets/item/sheet.hbs`, scrollable: [".ds-item-body"] }
  };

  /** @override */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const item = this.item;
    const sys = item.system;
    const cfg = CONFIG.DOOMSONG;
    const props = { weapon: cfg.WEAPON_PROPERTIES, armour: cfg.ARMOUR_PROPERTIES }[item.type];
    Object.assign(context, {
      item,
      system: sys,
      systemFields: sys.schema.fields,
      cfg,
      typeLabel: game.i18n.localize(CONFIG.Item.typeLabels[item.type]),
      isType: Object.fromEntries(Object.keys(cfg.ITEM_ICONS).map(t => [t, t === item.type])),
      physical: ["weapon", "armour", "gear"].includes(item.type),
      properties: props ? Object.entries(props).map(([id, p]) => ({ id, label: p.label, hint: p.hint, active: sys.properties.has(id) })) : null,
      damageTypes: Object.entries(cfg.DAMAGE_TYPES).map(([value, d]) => ({ value, label: d.label })),
      locations: Object.entries(cfg.GEAR_LOCATIONS).map(([value, l]) => ({ value, label: l.label })),
      conditionKinds: Object.entries(cfg.CONDITION_KINDS).map(([value, k]) => ({ value, label: k.label })),
      bonusOptions: [-1, 0, 1, 2].map(v => ({ value: v, label: { "-1": "Hindering (−1)", 0: "Incidental (+0)", 1: "Helpful (+1)", 2: "Perfect (+2)" }[v] })),
      descriptionHTML: await TextEditor.enrichHTML(sys.description, { secrets: item.isOwner, relativeTo: item }),
      summary: sys.summary,
      diseaseStages: (item.type === "condition") && (sys.kind === "disease")
        ? sys.disease.stages.map((s, i) => ({ n: i + 1, text: s.text, current: (i + 1) === sys.disease.stage })) : [],
      strikes: item.type === "weapon" ? ["light", "standard", "heavy"].map(s => ({
        label: { light: "Light", standard: "Standard", heavy: "Heavy" }[s],
        allowed: sys.strikes[s],
        mod: sys.attackModifier(s).total
      })) : null
    });
    return context;
  }

  static async #onToggleProperty(event, target) {
    if ( !this.isEditable ) return;
    const prop = target.dataset.prop;
    const set = new Set(this.item.system.properties);
    if ( set.has(prop) ) set.delete(prop);
    else {
      set.add(prop);
      // Heavy and light weapons/armour are mutually exclusive
      if ( prop === "heavy" ) set.delete("light");
      if ( prop === "light" ) set.delete("heavy");
    }
    await this.item.update({ "system.properties": [...set] });
  }
}
