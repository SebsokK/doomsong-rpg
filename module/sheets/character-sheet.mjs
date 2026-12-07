import { SYSTEM_PATH } from "../config.mjs";
import DoomsongActorSheet from "./base-actor-sheet.mjs";
import LifePathWizard from "../apps/life-path.mjs";
import Advancement from "../apps/advancement.mjs";
import * as catalog from "../helpers/catalog.mjs";
import * as gods from "../heresy/gods.mjs";
import * as familiars from "../heresy/familiar.mjs";
import BecomeWycce from "../heresy/wycce.mjs";
import HexCrafter from "../heresy/hex.mjs";
import { officeOf } from "../guild/guildhall.mjs";
import RoleSheet from "../apps/role-sheet.mjs";
import * as diseases from "../helpers/diseases.mjs";

/**
 * The player character sheet, modelled on the official character sheet.
 */
export default class CharacterSheet extends DoomsongActorSheet {

  static DEFAULT_OPTIONS = {
    classes: ["character"],
    position: { width: 860, height: 820 },
    actions: {
      pcAction: CharacterSheet.#onPcAction,
      setXp: CharacterSheet.#onSetXp,
      openLifePath: CharacterSheet.#onOpenLifePath,
      openAdvancement: CharacterSheet.#onOpenAdvancement,
      becomeWycce: CharacterSheet.#onBecomeWycce,
      openFamiliar: CharacterSheet.#onOpenFamiliar,
      familiarSenses: CharacterSheet.#onFamiliarSenses,
      familiarTattoo: CharacterSheet.#onFamiliarTattoo,
      unbindFamiliar: CharacterSheet.#onUnbindFamiliar,
      breakVow: CharacterSheet.#onBreakVow,
      atone: CharacterSheet.#onAtone,
      spendUse: CharacterSheet.#onSpendUse,
      craftHex: CharacterSheet.#onCraftHex,
      undoDeath: CharacterSheet.#onUndoDeath,
      openOffice: CharacterSheet.#onOpenOffice,
      treatDisease: CharacterSheet.#onTreatDisease,
      diseaseStage: CharacterSheet.#onDiseaseStage
    }
  };

  static PARTS = {
    header: { template: `${SYSTEM_PATH}/templates/sheets/character/header.hbs` },
    tabs: { template: `${SYSTEM_PATH}/templates/sheets/character/tabs.hbs` },
    combat: { template: `${SYSTEM_PATH}/templates/sheets/character/combat.hbs`, scrollable: [""] },
    gear: { template: `${SYSTEM_PATH}/templates/sheets/character/gear.hbs`, scrollable: [""] },
    traits: { template: `${SYSTEM_PATH}/templates/sheets/character/traits.hbs`, scrollable: [""] },
    biography: { template: `${SYSTEM_PATH}/templates/sheets/character/biography.hbs`, scrollable: [""] },
    notes: { template: `${SYSTEM_PATH}/templates/sheets/character/notes.hbs`, scrollable: [""] }
  };

  static TABS = {
    primary: {
      tabs: [
        { id: "combat", label: "Combat" },
        { id: "gear", label: "Gear" },
        { id: "traits", label: "Traits & Abilities" },
        { id: "biography", label: "Biography" },
        { id: "notes", label: "Notes" }
      ],
      initial: "combat"
    }
  };

  /** @override */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const actor = this.actor;
    const sys = actor.system;
    const cfg = CONFIG.DOOMSONG;
    const items = actor.items.contents.sort((a, b) => a.sort - b.sort);
    const byType = type => items.filter(i => i.type === type).map(i => this._itemContext(i));

    // Weapons, with the strikes each can make and the modifier for each
    const weapons = items.filter(i => i.type === "weapon").map(w => {
      const strikes = w.system.strikes;
      return {
        ...this._itemContext(w),
        damage: cfg.DAMAGE_TYPES[w.system.damageType]?.abbr ?? "–",
        damageLabel: cfg.DAMAGE_TYPES[w.system.damageType]?.label,
        properties: [...w.system.properties].map(p => ({
          id: p, label: cfg.WEAPON_PROPERTIES[p]?.label, hint: cfg.WEAPON_PROPERTIES[p]?.hint,
          good: ["castleForged", "twoHanded"].includes(p), bad: p === "improvised"
        })),
        ready: w.system.location === "ready",
        strikes: ["light", "standard", "heavy"].map(s => ({
          id: s,
          label: { light: "L", standard: "S", heavy: "H" }[s],
          title: { light: "Light Strike (hasty)", standard: "Standard Strike", heavy: "Heavy Strike (focused)" }[s],
          die: { light: 3, standard: 4, heavy: 5 }[s],
          allowed: strikes[s],
          mod: w.system.attackModifier(s).total
        }))
      };
    });

    const armour = items.filter(i => i.type === "armour").map(a => ({
      ...this._itemContext(a),
      protection: a.system.shield ? "+1" : a.system.protection,
      worn: a.system.location === "ready",
      properties: [...a.system.properties].map(p => ({ id: p, label: cfg.ARMOUR_PROPERTIES[p]?.label, hint: cfg.ARMOUR_PROPERTIES[p]?.hint }))
    }));

    // Gear grid: ready and stowed, every physical item
    const physical = items.filter(i => ["weapon", "armour", "gear"].includes(i.type));
    const gear = { ready: [], stowed: [] };
    for ( const i of physical ) {
      const loc = i.system.location === "ready" ? "ready" : "stowed";
      gear[loc].push({ ...this._itemContext(i), bulky: i.system.slots >= 2, qty: i.system.quantity });
    }
    const slotsUsed = loc => gear[loc].reduce((t, i) => t + (i.system.slots ?? 1), 0);
    // Pad each grid with blank cells so it has no holes, mimicking the CSS dense auto-placement
    const fillers = {};
    for ( const loc of ["ready", "stowed"] ) {
      const taken = [];
      let cells = 0;
      for ( const i of gear[loc] ) {
        const w = i.bulky ? 2 : 1;
        cells += w;
        for ( let p = 0; ; p++ ) {
          if ( (p % 3) + w > 3 ) continue;
          if ( taken[p] || ((w === 2) && taken[p + 1]) ) continue;
          taken[p] = true;
          if ( w === 2 ) taken[p + 1] = true;
          break;
        }
      }
      const rows = Math.ceil(taken.length / 3);
      fillers[loc] = Array.from({ length: (rows * 3) - cells });
    }

    const conditions = byType("condition").map(c => ({
      ...c,
      kindLabel: cfg.CONDITION_KINDS[c.system.kind]?.label,
      injury: actor.items.get(c.id)?.system.isInjury,
      disease: c.system.kind === "disease" ? diseases.rowData(actor.items.get(c.id)) : null
    }));

    const traits = byType("trait");
    const abilities = byType("ability").map(a => {
      // Abilities counted in uses (Voracity's, p. 190): their level is the uses left
      const uses = !!actor.items.get(a.id)?.getFlag(cfg.SYSTEM_ID, "uses") || /\bD6 uses\b/i.test(a.system.description ?? "");
      return {
        ...a, uses, hex: catalog.normName(a.name) === catalog.normName(cfg.HERESY.hexAbility),
        pips: uses ? [] : Array.from({ length: a.system.maxLevel ?? Math.max(a.system.level, 3) }, (_, i) => ({ filled: i < a.system.level }))
      };
    });

    // Action block
    const actions = cfg.ACTS.map(n => ({
      n,
      img: cfg.ASSETS.die(n),
      actions: cfg.PC_ACTIONS[n].map(a => ({ ...a, text: a.text.replace(/\[([^\]]+)\]/g, "<span class=\"ds-kw\">$1</span>") }))
    }));

    Object.assign(context, {
      tabs: this._prepareTabs("primary"),
      weapons, armour, gear, fillers, conditions, traits, abilities, actions,
      slots: { ready: slotsUsed("ready"), stowed: slotsUsed("stowed") },
      xp: Array.from({ length: 10 }, (_, i) => ({ n: i + 1, filled: i < sys.xp })),
      pips: {
        toughness: Array.from({ length: sys.toughness.max }, (_, i) => i < sys.toughness.value),
        footing: Array.from({ length: Math.max(sys.footing.max, sys.footing.value) }, (_, i) => i < sys.footing.value)
      },
      protection: sys.protection,
      armourName: sys.armour?.name,
      prone: sys.prone,
      unconscious: sys.unconscious,
      footingOver: sys.footing.value > sys.footing.max,
      biographyHTML: await this._enrich(sys.biography),
      notesHTML: await this._enrich(sys.notes),
      holder: doomsong.doomcoin.holder?.name,
      lifePaths: LifePathWizard.available && actor.isOwner,
      isOwner: actor.isOwner,
      heresy: this.#heresyContext(),
      office: (() => { const o = officeOf(actor); return o ? { name: o.office.name, icon: o.office.icon ?? "fa-solid fa-user-tie", guild: o.guild.name } : null; })(),
      death: actor.statuses.has("dead") ? {
        skull: cfg.ASSETS.skull, canUndo: game.user.isGM,
        familiar: familiars.familiarOf(actor)?.statuses.has("dead") ? familiars.familiarOf(actor).name : null
      } : null
    });
    return context;
  }

  /** The heresy box: the god, the vow, the familiar. Shown to the GM, and to players once there is a heresy. */
  #heresyContext() {
    const actor = this.actor;
    const w = actor.system.wycce;
    const god = gods.godOf(actor);
    const avowed = gods.isAvowed(actor);
    const isGM = game.user.isGM;
    // Nothing to show to players before heresy, nor to the GM while no module provides Traitor Gods
    if ( !god && !avowed && !w.vowBroken && (!isGM || !gods.all().length) ) return null;
    const known = gods.get(god?.id);
    const familiar = familiars.familiarOf(actor);
    const familiarAbility = actor.items.find(i => (i.type === "ability") && /\bfamiliar$/i.test(i.name));
    const counter = known?.counter ? {
      label: known.counter.label, value: w.counter, max: known.counter.max, text: known.counter.text,
      pct: Math.clamp(Math.round((w.counter / known.counter.max) * 100), 0, 100), danger: w.counter >= known.counter.max
    } : null;
    const f = familiar?.system;
    return {
      god: god ? { name: god.name, title: god.title ?? god.name,
        prefix: (god.title ?? "").replace(new RegExp(`\\s*\\b${god.name}\\b\\s*`, "i"), " ").trim() } : null,
      avowed, vowBroken: w.vowBroken, isGM,
      vow: actor.system.details.vow,
      counter,
      marks: (known?.marks ?? []).map(m => ({ key: m.key, label: m.label, value: w.marks?.[m.key] ?? "" })),
      dawn: w.dawn ? (known?.dawn?.label ?? "An empowerment awaits the dawn") : null,
      noFamiliar: known?.familiar === null,
      familiar: familiar ? {
        id: familiar.id, name: familiar.name, img: familiar.img, tattoo: w.tattoo,
        canTattoo: (familiarAbility?.system.level ?? 0) >= CONFIG.DOOMSONG.HERESY.tattooLevel,
        dead: familiar.statuses.has("dead"),
        toughness: Array.from({ length: f.toughness.max }, (_, i) => i < f.toughness.value),
        footing: f.footing.value, footingMax: f.footing.max,
        traits: f.traits.map(t => t.name).join(", ")
      } : null,
      missing: !!w.familiar && !familiar,
      canBecome: isGM && !avowed && !w.vowBroken && !!gods.all().length,
      canChooseFamiliar: isGM && avowed && !familiar && (known?.familiar !== null)
    };
  }

  /** @override */
  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);
    if ( context.tabs?.[partId] ) context.tab = context.tabs[partId];
    return context;
  }

  /* -------------------------------------------- */
  /*  Actions                                     */
  /* -------------------------------------------- */

  /** Click on an action of the action block. */
  static async #onPcAction(event, target) {
    const id = target.dataset.id;
    const action = doomsong.actions.findPcAction(id);
    if ( !action ) return;
    const result = await doomsong.actions.usePcAction(this.actor, id);
    // In a fight, the die set on this act pays for it
    return doomsong.combat.spendForAct(this.actor, action.act, result, id);
  }

  static #onOpenLifePath() {
    return LifePathWizard.open(this.actor);
  }

  static #onOpenAdvancement() {
    return Advancement.open(this.actor);
  }

  /** Undo a death (GM): the character, and the familiar that died with them, live again. */
  static async #onUndoDeath() {
    if ( !game.user.isGM ) return;
    const familiar = familiars.familiarOf(this.actor);
    const both = familiar?.statuses.has("dead");
    const esc = foundry.utils.escapeHTML;
    const ok = await foundry.applications.api.DialogV2.confirm({
      window: { title: "Undo a Death" }, classes: ["doomsong"],
      content: `<p>Bring <b>${esc(this.actor.name)}</b>${both ? ` and <b>${esc(familiar.name)}</b>` : ""} back from the dead? Use this to correct a mistake.</p>`
    });
    if ( !ok ) return;
    await this.actor.toggleStatusEffect("dead", { active: false });
    if ( both ) await familiar.toggleStatusEffect("dead", { active: false });
  }

  static #onOpenOffice() {
    const o = officeOf(this.actor);
    if ( o ) RoleSheet.open(o.guild, o.office.id);
  }

  /** Roll on a disease's treatment table (what research finds, Lord Have Mercy Upon Us p. 42). */
  static #onTreatDisease(event, target) {
    const item = this.actor.items.get(target.closest("[data-item-id]")?.dataset.itemId);
    if ( item ) return diseases.treat(item);
  }

  /** The GM moves a disease a stage up (worsens, with that stage's effects) or down (eases; below 1, cured). */
  static #onDiseaseStage(event, target) {
    const item = this.actor.items.get(target.closest("[data-item-id]")?.dataset.itemId);
    if ( !item || !game.user.isGM ) return;
    if ( Number(target.dataset.delta) > 0 ) return diseases.worsen(item);
    return diseases.setStage(item, item.system.disease.stage - 1);
  }

  static #onCraftHex() {
    return HexCrafter.open(this.actor);
  }

  static #onBecomeWycce() {
    return BecomeWycce.open(this.actor);
  }

  static #onOpenFamiliar() {
    return familiars.familiarOf(this.actor)?.sheet.render({ force: true });
  }

  static #onFamiliarSenses() {
    return familiars.useSenses(this.actor);
  }

  static #onFamiliarTattoo() {
    return familiars.setTattoo(this.actor, !this.actor.system.wycce.tattoo);
  }

  /** Forget a familiar whose actor is gone (GM). */
  static async #onUnbindFamiliar() {
    if ( !game.user.isGM ) return;
    await this.actor.update({ "system.wycce.familiar": "", "system.wycce.tattoo": false });
  }

  /** The wycce broke their vow (p. 166): they lose the Avowed trait until they atone. */
  static async #onBreakVow() {
    if ( !game.user.isGM ) return;
    const ok = await foundry.applications.api.DialogV2.confirm({
      window: { title: "Vow Broken" }, classes: ["doomsong"],
      content: `<p>${foundry.utils.escapeHTML(this.actor.name)} broke their vow: they lose the Avowed trait and cannot empower their occult abilities until they atone.</p>`
    });
    if ( !ok ) return;
    const avowed = catalog.normName(CONFIG.DOOMSONG.ADVANCEMENT.avowed);
    const ids = this.actor.items.filter(i => (i.type === "trait") && (catalog.normName(i.name) === avowed)).map(i => i.id);
    if ( ids.length ) await this.actor.deleteEmbeddedDocuments("Item", ids);
    await this.actor.update({ "system.wycce.vowBroken": true });
  }

  /** The wycce atoned: they are Avowed again. */
  static async #onAtone() {
    if ( !game.user.isGM ) return;
    const name = CONFIG.DOOMSONG.ADVANCEMENT.avowed;
    if ( !gods.isAvowed(this.actor) ) {
      const found = await catalog.findItem(["trait"], name);
      await this.actor.createEmbeddedDocuments("Item", [found && !found.generic ? catalog.itemData(found.doc)
        : { type: "trait", name, img: CONFIG.DOOMSONG.ITEM_ICONS.trait }]);
    }
    await this.actor.update({ "system.wycce.vowBroken": false });
  }

  /** Use an ability that has a number of uses (Voracity's, p. 190): one less; at 0 it is gone. */
  static async #onSpendUse(event, target) {
    const item = this.actor.items.get(target.closest("[data-item-id]")?.dataset.itemId);
    if ( !item ) return;
    const left = item.system.level - 1;
    if ( left > 0 ) await item.update({ "system.level": left });
    else await item.delete();
    const esc = foundry.utils.escapeHTML;
    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor: this.actor }),
      content: `<div class="doomsong ds-bond-card"><i class="fa-solid fa-hand-sparkles" inert></i><p><b>${esc(this.actor.name)}</b> uses <b>${esc(item.name)}</b>: ${left > 0 ? `${left} ${left === 1 ? "use" : "uses"} left` : "it is spent"}.</p></div>`
    });
  }

  static async #onSetXp(event, target) {
    const n = Number(target.dataset.n);
    const xp = this.actor.system.xp === n ? n - 1 : n;
    await this.actor.update({ "system.xp": xp });
  }
}
