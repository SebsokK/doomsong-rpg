import { SYSTEM_ID, SYSTEM_PATH } from "../config.mjs";
import * as catalog from "../helpers/catalog.mjs";
import * as gods from "../heresy/gods.mjs";
import { enrichChecks } from "../helpers/enrichers.mjs";
import { rationsOf } from "../time/downtime.mjs";
import { diseasesOf } from "../helpers/diseases.mjs";
import * as extensions from "../helpers/extensions.mjs";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));
const LINK = /@UUID\[([^\]]+)\]\{([^}]+)\}/g;

/**
 * Advancement during downtime (Doomsong p. 115): spend xp to improve an ability, train, make a discovery,
 * empower occult abilities, learn from another character, or reflect on what changed you.
 * The rules' tables come from the compendia (looked up by name, see CONFIG.DOOMSONG.ADVANCEMENT).
 */
export default class Advancement extends HandlebarsApplicationMixin(ApplicationV2) {
  constructor({ actor, ...options } = {}) {
    super(options);
    this.actor = actor;
  }

  static DEFAULT_OPTIONS = {
    classes: ["doomsong", "advancement"],
    window: { icon: "fa-solid fa-feather-pointed", resizable: true },
    position: { width: 820, height: 780 },
    actions: {
      task: Advancement.#onTask,
      improve: Advancement.#onImprove,
      rollTraining: Advancement.#onRollTraining,
      rollDiscovery: Advancement.#onRollDiscovery,
      setback: Advancement.#onSetback,
      accept: Advancement.#onAccept,
      chooseTable: Advancement.#onChooseTable,
      pick: Advancement.#onPick,
      gain: Advancement.#onGain,
      footing: Advancement.#onFooting,
      levelOccult: Advancement.#onLevelOccult,
      empowerTable: Advancement.#onEmpowerTable,
      empowerOption: Advancement.#onEmpowerOption,
      checkOutcome: Advancement.#onCheckOutcome,
      empowerPick: Advancement.#onEmpowerPick,
      empowerEffect: Advancement.#onEmpowerEffect,
      openGod: Advancement.#onOpenGod,
      learn: Advancement.#onLearn,
      reflectGain: Advancement.#onReflectGain,
      reflectRemove: Advancement.#onReflectRemove,
      again: Advancement.#onAgain
    }
  };

  static PARTS = {
    body: { template: `${SYSTEM_PATH}/templates/apps/advancement.hbs`, scrollable: [".adv-main"] }
  };

  /** The tasks, in the book's order. */
  static TASKS = [
    { id: "improve", label: "Improve Ability", icon: "fa-arrow-up-right-dots", cost: "3xp" },
    { id: "training", label: "Combat Training", icon: "fa-swords", cost: "3–6xp" },
    { id: "discovery", label: "Discovery", icon: "fa-flask", cost: "6xp" },
    { id: "empower", label: "Empower", icon: "fa-eye", cost: "3xp" },
    { id: "learn", label: "Learn from Another", icon: "fa-chalkboard-user", cost: "6xp" },
    { id: "reflect", label: "Self Reflection", icon: "fa-moon", cost: "6xp" }
  ];

  /** Progress through a task, kept per character while the client runs, so closing the window loses nothing. */
  static #progress = new Map();

  /**
   * Open the window for a character.
   * @param {Actor} actor
   * @param {object} [options]
   * @param {string} [options.task]     Start on this task.
   * @param {boolean} [options.dawn]    Empower at dawn, as some gods do (free).
   */
  static async open(actor, { task, dawn = false } = {}) {
    if ( task || dawn ) {
      const progress = { task: dawn ? "empower" : task, flow: dawn ? { dawn: true } : {} };
      const current = Advancement.#progress.get(actor.id);
      if ( !current?.flow.paid || (current.flow.stage === "done") ) Advancement.#progress.set(actor.id, progress);
    }
    const id = `advancement-${actor.id}`;
    const existing = foundry.applications.instances.get(id);
    if ( existing ) return existing.render({ force: true });
    return new this({ actor, id }).render({ force: true });
  }

  /** @override */
  get title() {
    return `Advancement: ${this.actor.name}`;
  }

  /** The current task and its progress. */
  get progress() {
    let p = Advancement.#progress.get(this.actor.id);
    if ( !p ) Advancement.#progress.set(this.actor.id, p = { task: "improve", flow: {} });
    return p;
  }

  get flow() {
    return this.progress.flow;
  }

  get cfg() {
    return CONFIG.DOOMSONG.ADVANCEMENT;
  }

  get xp() {
    return this.actor.system.xp;
  }

  /* -------------------------------------------- */
  /*  Helpers                                     */
  /* -------------------------------------------- */

  /** Does the character have an item of this type and name? */
  #owned(type, name) {
    const n = catalog.normName(name);
    return this.actor.items.find(i => (i.type === type) && (catalog.normName(i.name) === n)) ?? null;
  }

  /** Does the character have one of these traits? */
  #hasTrait(names) {
    return names.find(n => this.#owned("trait", n)) ?? null;
  }

  /**
   * Is an ability occult? Its source says so, or it comes from (or is named like an entry of) an occult compendium.
   * The catalog must be loaded for the last test.
   */
  static isOccult(item) {
    if ( /^occult/i.test(item.system.source ?? "") || /\.occult\./.test(item._stats?.compendiumSource ?? "") ) return true;
    const found = catalog.lookup(["ability"], item.name);
    return !!found && !found.generic && /(^|\.)occult$/.test(found.entry.pack.collection);
  }

  /** Abilities gained only through a Guild Role or the adventure, never levelled up during downtime (lh:34). */
  static noDowntime(item) {
    return !!(item.getFlag?.("doomsong-rpg", "noDowntime") || item.getFlag?.("doomsong-rpg", "office"));
  }

  /** The traitor god written under Heresy, if any (see heresy/gods.mjs). */
  get god() {
    return gods.godOf(this.actor);
  }

  /** The current empower option of the character's god. */
  get option() {
    return (gods.get(this.god?.id)?.empower ?? []).find(o => o.id === this.flow.option) ?? null;
  }

  /** Spend xp, refusing when there is not enough. */
  async #spend(cost) {
    if ( this.xp < cost ) {
      ui.notifications.warn(`${this.actor.name} needs ${cost}xp for this (they have ${this.xp}).`);
      return false;
    }
    await this.actor.modifyXp(-cost);
    return true;
  }

  /** Roll d6s, showing them in the chat. */
  async #roll(count, title, subtitle) {
    const roll = await new Roll(`${count}d6`).evaluate();
    const values = roll.dice[0].results.map(r => r.result);
    const flavor = `<div class="ds-lp-card"><header><span class="sc">${esc(title)}</span>`
      + `${subtitle ? `<em>${esc(subtitle)}</em>` : ""}</header>`
      + `${count > 1 ? `<p>Rolled ${values.join(" and ")}: choose one.</p>` : ""}</div>`;
    // A secret roll keeps its whisper list in the "gm" mode (ChatMessage.applyMode)
    const whisper = this.#secretTo(title);
    await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor: this.actor }), flavor, whisper },
      whisper.length ? { messageMode: "gm" } : {});
    return values;
  }

  /** Tell the table what the character did. */
  async #announce(task, lines) {
    const content = `<div class="doomsong ds-xp-card"><header><i class="fa-solid fa-feather-pointed"></i>`
      + `<span class="blackletter">${esc(this.actor.name)}</span><small>${esc(task)}</small></header>`
      + `<ul>${lines.map(l => `<li>${l}</li>`).join("")}</ul><footer>${this.xp}/10xp left</footer></div>`;
    return ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor: this.actor }), content, whisper: this.#secretTo(task) });
  }

  /** Heresy is a secret: what empowering shows in the chat is told only to the GM and the character's players. */
  #secretTo(task) {
    if ( !["Empower", "Uses"].includes(task) ) return [];
    return game.users.filter(u => u.isGM || this.actor.testUserPermission(u, "OWNER")).map(u => u.id);
  }

  /** Finish the current task. */
  async #done(task, lines) {
    await this.#announce(task, lines);
    this.flow.stage = "done";
    this.flow.summary = lines;
    return this.render();
  }

  /**
   * The rows of a compendium roll table, with the abilities and conditions their texts link to.
   * @param {RollTable} table
   */
  async #rows(table) {
    await catalog.loadCatalog();
    const entries = await catalog.loadCatalog();
    const byUuid = new Map(entries.map(e => [e.uuid, e]));
    const results = table.results.contents.sort((a, b) => a.range[0] - b.range[0]);
    return Promise.all(results.map(async (r, index) => {
      const description = r.description ?? r.text ?? "";
      const links = [...description.matchAll(LINK)].map(m => byUuid.get(m[1])).filter(Boolean);
      const ability = links.find(e => e.type === "ability") ?? null;
      return {
        index, id: r.id, name: r.name,
        range: r.range[0] === r.range[1] ? `${r.range[0]}` : `${r.range[0]}–${r.range[1]}`,
        min: r.range[0], max: r.range[1],
        html: await foundry.applications.ux.TextEditor.implementation.enrichHTML(description, { relativeTo: table }),
        ability, conditions: links.filter(e => e.type === "condition"),
        owned: ability ? !!this.#owned("ability", ability.name) : false
      };
    }));
  }

  /** The row of a table a value falls in. */
  static #rowOf(rows, value) {
    return rows.findIndex(r => (value >= r.min) && (value <= r.max));
  }

  /**
   * Gain a compendium item, as a level 1 ability, or level up the one the character has.
   * An ability gained as "D6 uses" (Voracity's, p. 190) gets a D6 roll as its level, or keeps the higher count.
   */
  async #gainEntry(entry, { levelUp = false, uses = false } = {}) {
    const owned = this.#owned(entry.type, entry.name);
    if ( uses && (entry.type === "ability") ) {
      const [count] = await this.#roll(1, "Uses", entry.name);
      if ( owned ) {
        const level = Math.max(owned.system.level, count);
        await owned.update({ "system.level": level, [`flags.${SYSTEM_ID}.uses`]: true });
        return `Rolled ${count} uses of <b>${esc(entry.name)}</b>: ${level > count ? `keeps ${level}` : `now ${level}`}`;
      }
      const doc = await entry.pack.getDocument(entry.id);
      await this.actor.createEmbeddedDocuments("Item", [catalog.itemData(doc, { system: { level: count, maxLevel: null }, flags: { [SYSTEM_ID]: { uses: true } } })]);
      return `Gained <b>${esc(entry.name)}</b> with ${count} ${count === 1 ? "use" : "uses"}`;
    }
    if ( owned ) {
      if ( !levelUp || (entry.type !== "ability") ) return `${esc(entry.name)}: already known`;
      const max = owned.system.maxLevel;
      if ( max && (owned.system.level >= max) ) return `${esc(entry.name)} is already at its highest level`;
      await owned.update({ "system.level": owned.system.level + 1 });
      return `Levelled up <b>${esc(entry.name)}</b> to level ${owned.system.level}${this.#deathLine(owned)}`;
    }
    const doc = await entry.pack.getDocument(entry.id);
    const changes = entry.type === "ability" ? { system: { level: 1 } } : {};
    await this.actor.createEmbeddedDocuments("Item", [catalog.itemData(doc, changes)]);
    return `Gained <b>${esc(entry.name)}</b>`;
  }

  /** A warning when an occult ability reaches a level that kills (an Aspect's last level, p. 166). */
  #deathLine(item) {
    const text = (item.system.description ?? "").replace(/<[^>]+>/g, " ");
    const level = item.system.level;
    const at = new RegExp(`Level ${level}\\.[^]*?(?=Level ${level + 1}\\.|$)`, "i").exec(text)?.[0] ?? "";
    return /\byou are dead\b/i.test(at) ? `. <b class="adv-dead">${esc(this.actor.name)} is dead.</b>` : "";
  }

  /* -------------------------------------------- */
  /*  Rendering                                   */
  /* -------------------------------------------- */

  /** @override */
  async _prepareContext() {
    await catalog.loadCatalog();
    const actor = this.actor;
    const { task, flow } = this.progress;
    const cfg = this.cfg;
    const avowed = !!this.#owned("trait", cfg.avowed);
    // Without the Avowed trait, a disease may still let a character level up a god's abilities (Pestilence)
    const plague = avowed ? null : await this.#plagueAbilities();
    const context = {
      actor: { name: actor.name, img: actor.img, goal: actor.system.details.goal },
      xp: this.xp,
      pips: Array.from({ length: 10 }, (_, i) => ({ filled: i < this.xp })),
      task, flow, costs: cfg.costs,
      tasks: Advancement.TASKS.map(t => ({
        ...t, active: t.id === task,
        locked: (t.id === "empower") && !avowed && !plague,
        hint: (t.id === "empower") && !avowed ? (plague ? `Afflicted: level up ${plague.god}’s abilities` : "Requires the Avowed trait") : null
      })),
      done: flow.stage === "done"
    };
    switch ( task ) {
      case "improve": Object.assign(context, this.#improveContext()); break;
      case "training": Object.assign(context, await this.#trainingContext()); break;
      case "discovery": Object.assign(context, await this.#discoveryContext()); break;
      case "empower": Object.assign(context, await this.#empowerContext(avowed), { plague }); break;
      case "learn": Object.assign(context, this.#learnContext()); break;
      case "reflect": Object.assign(context, await this.#reflectContext()); break;
    }
    return context;
  }

  #improveContext() {
    const cost = this.cfg.costs.improve;
    const abilities = this.actor.items.filter(i => (i.type === "ability") && !Advancement.isOccult(i) && !Advancement.noDowntime(i))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(i => {
        const max = i.system.maxLevel;
        const atMax = !!max && (i.system.level >= max);
        return {
          id: i.id, name: i.name, img: i.img, level: i.system.level, next: i.system.level + 1, max,
          pips: Array.from({ length: max ?? Math.max(i.system.level + 1, 3) }, (_, n) => ({ filled: n < i.system.level })),
          atMax, canImprove: !atMax && (this.xp >= cost)
        };
      });
    return { abilities, cost };
  }

  async #trainingContext() {
    const flow = this.flow;
    flow.stage ??= "start";
    const cfg = this.cfg;
    const training = await catalog.findTable(cfg.trainingTable);
    if ( !training ) return { missing: cfg.trainingTable };
    const rows = await this.#rows(training);
    rows.forEach(r => { r.rolled = r.index === flow.row; });
    const context = { trainingRows: rows, partner: !!flow.partner };
    if ( flow.stage === "setback" ) context.setbacks = rows[flow.row]?.conditions ?? [];
    if ( flow.stage === "choose" ) {
      context.cost = flow.cost;
      context.affordable = this.xp >= flow.cost;
      context.tables = (await Promise.all(extensions.combatTables().map(async name => ({ name, found: !!(await catalog.findTable(name)) }))))
        .filter(t => t.found);
    }
    if ( flow.stage === "result" ) Object.assign(context, await this.#resultContext({ footing: true }));
    return context;
  }

  async #discoveryContext() {
    const flow = this.flow;
    flow.stage ??= "start";
    const cfg = this.cfg;
    const table = await catalog.findTable(cfg.discoveryTable);
    if ( !table ) return { missing: cfg.discoveryTable };
    const rows = await this.#rows(table);
    rows.forEach(r => { r.rolled = r.index === flow.row; });
    const context = { discoveryRows: rows };
    if ( flow.stage === "setback" ) context.setbacks = rows[flow.row]?.conditions ?? [];
    if ( flow.stage === "choose" ) {
      const cost = cfg.costs.discovery;
      const reagentOf = name => this.actor.items.find(i => (i.type === "gear") && (catalog.normName(i.name) === catalog.normName(name)));
      const others = game.actors.filter(a => (a !== this.actor) && a.visible && ["character", "npc"].includes(a.type))
        .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : (a.type === "character" ? -1 : 1)));
      context.cost = cost;
      context.affordable = this.xp >= cost;
      context.epiphany = !!flow.epiphany;
      context.discoveries = Object.entries(extensions.discoveries()).map(([id, d]) => {
        const reagent = d.reagent ? reagentOf(d.reagent) : null;
        const trait = this.#hasTrait(d.traits);
        const needs = [];
        needs.push({ label: d.traits.join(" or ") + " trait", met: !!trait || (d.other && flow[`${id}Other`]),
          other: d.other ? { key: `${id}Other`, label: d.other, checked: !!flow[`${id}Other`] } : null });
        if ( d.need ) needs.push({ label: d.need, confirm: { key: `${id}Need`, checked: !!flow[`${id}Need`] }, met: !!flow[`${id}Need`] });
        if ( d.reagent ) needs.push({ label: `Spend one ${d.reagent}`, met: !!reagent && (reagent.system.quantity > 0), detail: reagent ? `${reagent.system.quantity} carried` : "none carried" });
        if ( d.subject ) needs.push({ label: "A willing test subject, who loses 1 toughness", met: !!flow.subject, subject: true });
        const ready = flow.epiphany || needs.every(n => n.met);
        return { id, label: d.label, table: d.table, needs, ready: ready && context.affordable };
      });
      context.subjects = [{ id: "", name: "—" }, ...others.map(a => ({ id: a.uuid, name: a.name, selected: a.uuid === flow.subject })),
        { id: "other", name: "Someone else", selected: flow.subject === "other" }];
    }
    if ( flow.stage === "result" ) Object.assign(context, await this.#resultContext({ footing: false }));
    return context;
  }

  /** The table rolled for training or discovery, and what its result offers. */
  async #resultContext({ footing }) {
    const flow = this.flow;
    const table = await catalog.findTable(flow.table);
    const rows = await this.#rows(table);
    const rolledRows = flow.rolls.map(v => Advancement.#rowOf(rows, v));
    for ( const r of rows ) {
      r.rolled = rolledRows.includes(r.index);
      r.picked = r.index === flow.pick;
      r.pickable = flow.mastery || flow.free || r.rolled;
    }
    const picked = rows[flow.pick];
    const context = { table: flow.table, resultRows: rows, rolls: flow.rolls, picked: !!picked };
    if ( picked ) {
      // A new ability, or Mastery: any ability on the table (or +1 max footing for combat training)
      if ( picked.ability && !picked.owned ) context.offer = [{ entry: picked.ability.uuid, name: picked.ability.name }];
      else {
        context.mastery = true;
        context.masteryReason = picked.ability ? `${this.actor.name} already has ${picked.ability.name}: resolve the Mastery result.` : null;
        context.offer = rows.filter(r => r.ability && !r.owned).map(r => ({ entry: r.ability.uuid, name: r.ability.name }));
        if ( footing ) {
          const max = this.actor.system.footing.max;
          context.footing = { can: max < this.cfg.maxFooting, max, next: max + 1, limit: this.cfg.maxFooting };
        }
      }
    }
    return context;
  }

  /**
   * The occult abilities a disease lets a character level up without the Avowed trait: those they have of a god
   * whose data says `diseaseLevelUp` (Pestilence, Lord Have Mercy Upon Us p. 40), while they are afflicted.
   * @returns {Promise<{god: string, abilities: object[]}|null>}
   */
  async #plagueAbilities() {
    if ( !diseasesOf(this.actor).length ) return null;
    const occult = this.#occultAbilities();
    for ( const god of gods.all().filter(g => g.diseaseLevelUp) ) {
      const names = new Set((await gods.abilitiesOf(god)).map(e => e.norm));
      const abilities = occult.filter(o => names.has(catalog.normName(o.name)));
      if ( abilities.length ) return { god: god.title ?? god.name, abilities };
    }
    return null;
  }

  /** The occult abilities the character has. */
  #occultAbilities() {
    return this.actor.items.filter(i => (i.type === "ability") && Advancement.isOccult(i))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(i => {
        const max = i.system.maxLevel;
        return { id: i.id, name: i.name, img: i.img, level: i.system.level, max, atMax: !!max && (i.system.level >= max) };
      });
  }

  /**
   * Empower (p. 115): each Traitor God has their own way (see heresy/gods.mjs). Stages:
   * start (level up, or one of the god's options), check (a communion to resolve), result (a table's row,
   * and the gains it or the option allows), done.
   */
  async #empowerContext(avowed) {
    const flow = this.flow;
    flow.stage ??= "start";
    const cfg = this.cfg;
    const god = this.god;
    const known = gods.get(god?.id);
    const dawn = flow.dawn ? (known?.dawn ?? {}) : null;
    const cost = dawn ? 0 : cfg.costs.empower;
    const occult = this.#occultAbilities();
    const context = {
      avowed, god: god?.name ?? null, godTitle: god?.title ?? god?.name, heresy: this.actor.system.details.heresy,
      occult, cost, affordable: this.xp >= cost, dawn: dawn ? { label: dawn.label ?? "Dawn", must: !!dawn.must } : null,
      note: known?.empowerNote ?? null,
      vowBroken: this.actor.system.wycce.vowBroken
    };

    if ( flow.stage === "start" ) {
      context.levelUp = dawn ? !!dawn.levelUp : (known ? known.levelUp !== false : true);
      context.levelUpHint = dawn ? null : known?.levelUpHint ?? null;
      if ( dawn ) context.empowerTables = dawn.tables ?? [];
      else if ( known ) context.options = await Promise.all((known.empower ?? []).map(o => this.#optionContext(o, occult)));
      else {
        // A god no extension describes: their empowerment tables, by name
        const tables = god ? (await catalog.loadTables())
          .filter(t => (t.folder === cfg.empowerFolder) && new RegExp(`^${god.name}\\b`, "i").test(t.name)) : [];
        context.empowerTables = tables.map(t => t.name);
        context.unknown = true;
      }
    }

    if ( flow.stage === "check" ) {
      context.checkStage = { label: this.option?.label ?? "Check", difficulty: flow.difficulty, kind: CONFIG.DOOMSONG.CHECKS[flow.check]?.label ?? flow.check };
    }

    if ( flow.stage === "result" ) {
      if ( flow.table ) {
        const table = await catalog.findTable(flow.table);
        const rows = await this.#rows(table);
        const row = rows[flow.pick];
        context.empowerResult = row;
        context.table = flow.table;
        if ( row ) context.effects = this.#rowEffects(row, flow.table);
        if ( row?.ability && !flow.offerTaken ) {
          // "Spend 2xp to level up your Kincraft ability, if able": only a level, at a price
          const cost = Number(row.html.replace(/<[^>]+>/g, " ").match(/\bspend (\d+)\s*xp to level up\b/i)?.[1] ?? 0);
          if ( cost && !row.owned ) context.offerNote = `${this.actor.name} does not have ${row.ability.name}: nothing to level up.`;
          else context.offer = [{ entry: row.ability.uuid, name: row.ability.name, owned: row.owned, cost,
            uses: /\bD6 uses\b/i.test(row.ability.description) }];
        }
      }
      if ( flow.picks > 0 ) {
        const owned = new Set(occult.map(o => catalog.normName(o.name)));
        context.picks = {
          count: flow.picks,
          gain: flow.canGain ? (await gods.abilitiesOf(known ?? god)).filter(e => !owned.has(e.norm))
            .map(e => ({ entry: e.uuid, name: e.name, img: e.img, uses: /\bD6 uses\b/i.test(e.description) })) : [],
          level: flow.canLevel ? occult.filter(o => !o.atMax) : []
        };
      }
      context.lines = flow.lines ?? [];
    }
    return context;
  }

  /** One of the god's ways to empower, for the template. */
  async #optionContext(o, occult) {
    const cost = o.free ? 0 : this.cfg.costs.empower;
    const out = { ...o, hintHTML: enrichChecks(esc(o.hint ?? "")), cost, affordable: this.xp >= cost, ready: true };
    if ( o.feed ) {
      const hungry = game.actors.filter(a => (a !== this.actor) && a.visible && ["character", "npc"].includes(a.type) && a.hasCondition(o.feed.condition))
        .sort((a, b) => a.name.localeCompare(b.name));
      const rations = rationsOf(this.actor);
      out.feedTargets = hungry.map(a => ({ uuid: a.uuid, name: a.name, sel: a.uuid === this.flow.feedTarget }));
      out.ration = rations[0] ?? null;
      out.ready = !!rations.length && hungry.some(a => a.uuid === this.flow.feedTarget);
      out.why = !rations.length ? "You carry no ration." : (!hungry.length ? `Nobody is ${o.feed.condition}.` : null);
    }
    if ( o.mark ) {
      const label = (gods.get(this.god?.id)?.marks ?? []).find(m => m.key === o.mark)?.label ?? o.mark;
      out.markLabel = label;
      out.markValue = this.flow.markValue ?? "";
      out.ready = !!this.flow.markValue?.trim();
    }
    if ( o.check ) out.difficulty = (o.check.base ?? 0) + ((o.check.perAbility ?? 0) * occult.length);
    if ( o.tables?.length ) out.tableButtons = o.tables;
    out.ready &&= out.affordable;
    return out;
  }

  #learnContext() {
    const flow = this.flow;
    const cfg = this.cfg;
    const teachers = game.actors.filter(a => (a.type === "character") && (a !== this.actor) && a.visible)
      .sort((a, b) => a.name.localeCompare(b.name));
    const teacher = teachers.find(a => a.id === flow.teacher) ?? null;
    const context = {
      teachers: teachers.map(a => ({ id: a.id, name: a.name, img: a.img, xp: a.system.xp, selected: a === teacher })),
      teacher: teacher ? { name: teacher.name, xp: teacher.system.xp, canTeach: teacher.system.xp >= cfg.costs.teach } : null,
      cost: cfg.costs.learn, teachCost: cfg.costs.teach, affordable: this.xp >= cfg.costs.learn
    };
    if ( teacher ) {
      context.lessons = teacher.items.filter(i => ((i.type === "ability") && !Advancement.isOccult(i) && !Advancement.noDowntime(i)) || (i.type === "trait"))
        .filter(i => !this.#owned(i.type, i.name))
        .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : (a.type === "ability" ? -1 : 1)))
        .map(i => ({ id: i.id, name: i.name, img: i.img, type: i.type, kind: i.type === "ability" ? "Ability" : "Trait" }));
    }
    return context;
  }

  async #reflectContext() {
    const entries = await catalog.loadCatalog();
    const cost = this.cfg.costs.reflect;
    return {
      cost, affordable: this.xp >= cost,
      ownTraits: this.actor.items.filter(i => i.type === "trait").sort((a, b) => a.name.localeCompare(b.name))
        .map(i => ({ id: i.id, name: i.name, img: i.img, defining: i.system.defining })),
      traitNames: [...new Set(entries.filter(e => e.type === "trait").map(e => e.name))].sort()
    };
  }

  /** @override */
  _onRender(context, options) {
    super._onRender(context, options);
    // Plain inputs that only change the task's progress
    for ( const input of this.element.querySelectorAll("[data-flow]") ) {
      input.addEventListener("change", () => {
        this.flow[input.dataset.flow] = input.type === "checkbox" ? input.checked : input.value;
        this.render();
      });
    }
    // Re-render when the character changes (xp spent elsewhere, items gained)
    if ( !this.#hook ) {
      this.#hook = Hooks.on("updateActor", actor => { if ( actor === this.actor ) this.render(); });
      this.#itemHooks = ["createItem", "updateItem", "deleteItem"].map(h => [h, Hooks.on(h, item => {
        if ( item.parent === this.actor ) this.render();
      })]);
    }
  }

  #hook = null;
  #itemHooks = [];

  /** @override */
  _onClose(options) {
    super._onClose(options);
    if ( this.#hook ) Hooks.off("updateActor", this.#hook);
    for ( const [h, id] of this.#itemHooks ) Hooks.off(h, id);
    this.#hook = null;
    this.#itemHooks = [];
  }

  /* -------------------------------------------- */
  /*  Actions                                     */
  /* -------------------------------------------- */

  static #onTask(event, target) {
    const task = target.dataset.task;
    if ( task === this.progress.task ) return;
    const flow = this.flow;
    if ( flow.paid && (flow.stage !== "done") ) {
      ui.notifications.warn("Finish the task you paid for first.");
      return;
    }
    this.progress.task = task;
    this.progress.flow = {};
    this.render();
  }

  static #onAgain() {
    this.progress.flow = {};
    this.render();
  }

  /** Improve Ability: +1 level for 3xp. */
  static async #onImprove(event, target) {
    const item = this.actor.items.get(target.dataset.id);
    if ( !item ) return;
    const cost = this.cfg.costs.improve;
    const max = item.system.maxLevel;
    if ( max && (item.system.level >= max) ) return;
    if ( !(await this.#spend(cost)) ) return;
    await item.update({ "system.level": item.system.level + 1 });
    return this.#done("Improve Ability", [`Improved <b>${esc(item.name)}</b> to level ${item.system.level} (−${cost}xp)`]);
  }

  /** Combat Training: roll on the Training table. */
  static async #onRollTraining() {
    const table = await catalog.findTable(this.cfg.trainingTable);
    const rows = await this.#rows(table);
    const [value] = await this.#roll(1, "Combat Training", "Training table");
    const row = Advancement.#rowOf(rows, value);
    Object.assign(this.flow, { row, value });
    // 1-2 a setback, 3-5 training, 6 a fluke (cheaper)
    if ( rows[row]?.conditions.length ) this.flow.stage = "setback";
    else {
      this.flow.stage = "choose";
      this.flow.cost = value >= 6 ? this.cfg.costs.fluke : this.cfg.costs.training;
    }
    this.render();
  }

  /** Discovery: roll on the Discovery table. */
  static async #onRollDiscovery() {
    const table = await catalog.findTable(this.cfg.discoveryTable);
    const rows = await this.#rows(table);
    const [value] = await this.#roll(1, "Discovery", "Discovery table");
    const row = Advancement.#rowOf(rows, value);
    Object.assign(this.flow, { row, value, epiphany: value >= 6 });
    this.flow.stage = rows[row]?.conditions.length ? "setback" : "choose";
    this.render();
  }

  /** A setback: take a condition to roll again. */
  static async #onSetback(event, target) {
    const entry = (await catalog.loadCatalog()).find(e => e.uuid === target.dataset.entry);
    if ( entry ) {
      const doc = await entry.pack.getDocument(entry.id);
      await this.actor.createEmbeddedDocuments("Item", [catalog.itemData(doc)]);
      await this.#announce(this.progress.task === "training" ? "Combat Training" : "Discovery",
        [`Took the <b>${esc(entry.name)}</b> condition to roll again`]);
    }
    return this.progress.task === "training" ? Advancement.#onRollTraining.call(this) : Advancement.#onRollDiscovery.call(this);
  }

  /** Give up after a setback, or decline to pay. */
  static async #onAccept() {
    const task = this.progress.task;
    if ( task === "empower" ) {
      const lines = [...(this.flow.lines ?? [])];
      if ( !this.flow.applied?.length ) lines.push("The rest is resolved by hand");
      return this.#done("Empower", lines);
    }
    return this.#done(task === "training" ? "Combat Training" : "Discovery", ["Learnt nothing this time"]);
  }

  /** Pay and roll on a combat training or discovery table. */
  static async #onChooseTable(event, target) {
    const flow = this.flow;
    const name = target.dataset.table;
    const task = this.progress.task;
    const lines = [];
    if ( task === "discovery" ) {
      const [id, d] = Object.entries(extensions.discoveries()).find(([, v]) => v.table === name) ?? [];
      if ( !d ) return;
      if ( !(await this.#spend(this.cfg.costs.discovery)) ) return;
      flow.paid = true;
      lines.push(`Spent ${this.cfg.costs.discovery}xp on ${esc(name)}`);
      // The resources of the discovery (an epiphany ignores them)
      if ( !flow.epiphany ) {
        if ( d.reagent ) {
          const reagent = this.actor.items.find(i => (i.type === "gear") && (catalog.normName(i.name) === catalog.normName(d.reagent)));
          if ( reagent ) {
            if ( reagent.system.quantity > 1 ) await reagent.update({ "system.quantity": reagent.system.quantity - 1 });
            else await reagent.delete();
            lines.push(`Spent one ${esc(d.reagent)}`);
          }
        }
        if ( d.subject && flow.subject && (flow.subject !== "other") ) {
          const subject = await foundry.utils.fromUuid(flow.subject);
          if ( subject ) {
            await subject.modifyResource("toughness", -1);
            lines.push(`${esc(subject.name)} lost 1 toughness as the test subject`);
          }
        }
      }
      else lines.push("An epiphany: no requirement");
    }
    else {
      if ( !(await this.#spend(flow.cost)) ) return;
      flow.paid = true;
      lines.push(`Spent ${flow.cost}xp on ${esc(name)}${flow.partner ? ", training with a partner" : ""}`);
    }
    flow.lines = lines;
    flow.table = name;
    flow.rolls = await this.#roll((task === "training") && flow.partner ? 2 : 1, task === "training" ? "Combat Training" : "Discovery", name);
    const rows = await this.#rows(await catalog.findTable(name));
    flow.pick = flow.rolls.length === 1 ? Advancement.#rowOf(rows, flow.rolls[0]) : null;
    flow.stage = "result";
    this.render();
  }

  /** Choose the row to resolve (between two dice, or any row for Mastery). */
  static #onPick(event, target) {
    if ( event.target.closest("a, button") ) return;
    const flow = this.flow;
    if ( (flow.stage !== "result") || flow.resolved ) return;
    const i = Number(target.dataset.row);
    if ( target.dataset.pickable !== "true" ) return;
    flow.pick = i;
    this.render();
  }

  /** Gain the ability a result offers. */
  static async #onGain(event, target) {
    const flow = this.flow;
    const entry = (await catalog.loadCatalog()).find(e => e.uuid === target.dataset.entry);
    if ( !entry ) return;
    const task = this.progress.task;
    const cost = Number(target.dataset.cost) || 0;
    if ( cost && !(await this.#spend(cost)) ) return;
    const line = await this.#gainEntry(entry, { levelUp: task === "empower", uses: target.dataset.uses === "true" });
    // An empowerment may still have gains to choose
    if ( (task === "empower") && (flow.picks > 0) ) {
      flow.lines = [...(flow.lines ?? []), line];
      flow.offerTaken = true;
      return this.render();
    }
    const label = { training: "Combat Training", discovery: "Discovery", empower: "Empower" }[task];
    return this.#done(label, [...(flow.lines ?? []), line]);
  }

  /** Mastery of combat training: +1 max footing. */
  static async #onFooting() {
    const flow = this.flow;
    const max = this.actor.system.footing.max;
    if ( max >= this.cfg.maxFooting ) return;
    await this.actor.update({ "system.footing.max": max + 1, "system.footing.value": this.actor.system.footing.value + 1 });
    return this.#done("Combat Training", [...(flow.lines ?? []), `Gained +1 max footing (now ${max + 1})`]);
  }

  /** The label of empowerment lines: at dawn, or for xp. */
  #paidLine(cost, what) {
    if ( this.flow.dawn ) return `At dawn: ${what}`;
    return cost ? `Spent ${cost}xp to empower: ${what}` : `Empowered: ${what}`;
  }

  /** Empower: level up an occult ability (for xp, or free at dawn). */
  static async #onLevelOccult(event, target) {
    const item = this.actor.items.get(target.dataset.id);
    if ( !item ) return;
    const max = item.system.maxLevel;
    if ( max && (item.system.level >= max) ) return;
    // Not a wycce: only the abilities a disease lets them level up
    if ( !this.#owned("trait", this.cfg.avowed) && !(await this.#plagueAbilities())?.abilities.some(a => a.id === item.id) ) return;
    const cost = this.flow.dawn ? 0 : this.cfg.costs.empower;
    if ( !(await this.#spend(cost)) ) return;
    await item.update({ "system.level": item.system.level + 1 });
    return this.#done("Empower", [this.#paidLine(cost, `<b>${esc(item.name)}</b> rises to level ${item.system.level}${this.#deathLine(item)}`)]);
  }

  /**
   * Roll on an empowerment table and show its row. A row that grants "any ability" opens the choice of
   * the god's abilities.
   */
  async #rollEmpowerTable(name, lines) {
    const table = await catalog.findTable(name);
    if ( !table ) {
      ui.notifications.warn(`The “${name}” table was not found.`);
      return false;
    }
    const rows = await this.#rows(table);
    const [value] = await this.#roll(1, "Empower", name);
    const pick = Advancement.#rowOf(rows, value);
    const row = rows[pick];
    Object.assign(this.flow, { table: name, pick, stage: "result", applied: [], offerTaken: false });
    lines.push(`Rolled ${value} on ${esc(name)}${row ? `: <b>${esc(row.name)}</b>` : ""}`);
    if ( row && !row.ability && /\bany (occult )?ability\b/i.test(row.html.replace(/<[^>]+>/g, "")) ) {
      this.flow.picks = Math.max(this.flow.picks ?? 0, 1);
      this.flow.canGain = true;
    }
    return true;
  }

  /**
   * What a row of an empowerment table does that the window can do for you (p. 166-191): toughness and
   * footing lost or gained, a re-roll, or a roll on another table. Read from the row's text.
   * @returns {{id: string, label: string, icon: string, must: boolean, done: boolean}[]}
   */
  #rowEffects(row, tableName) {
    const text = row.html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    const applied = this.flow.applied ?? [];
    const fx = [];
    const add = (id, label, icon, data = {}) => fx.push({ id, label, icon, must: false, ...data, done: applied.includes(id) });
    const limit = (re, fallback) => Number(text.match(re)?.[1] ?? fallback);
    let m;
    if ( (m = text.match(/\blose -?(\d+) toughness\b/i)) ) add("toughness", `Lose ${m[1]} toughness`, "fa-heart-crack", { must: true, amount: -Number(m[1]) });
    if ( (m = text.match(/\blose -?(\d+) max toughness\b/i)) ) {
      add("maxToughness", `Lose ${m[1]} max toughness`, "fa-heart-crack", { must: true, amount: -Number(m[1]), limit: limit(/minimum of (\d+)/i, 1) });
    }
    if ( (m = text.match(/\bgain \+?(\d+) max toughness and footing\b/i)) ) {
      add("maxBoth", `Gain ${m[1]} max toughness and footing`, "fa-shield-heart", { amount: Number(m[1]), limit: limit(/max(?:imum)? of (\d+)/i, 6) });
    }
    else {
      if ( (m = text.match(/\bgain \+?(\d+) max toughness\b/i)) ) {
        add("maxToughness", `Gain ${m[1]} max toughness`, "fa-heart-circle-plus", { amount: Number(m[1]), limit: limit(/max(?:imum)? of (\d+)/i, 6) });
      }
      if ( (m = text.match(/\bgain \+?(\d+) max footing\b/i)) ) {
        add("maxFooting", `Gain ${m[1]} max footing`, "fa-shoe-prints", { amount: Number(m[1]), limit: limit(/max(?:imum)? of (\d+)/i, this.cfg.maxFooting ?? 6) });
      }
    }
    if ( /\broll on this table again\b/i.test(text) ) add("again", "Roll again", "fa-dice", { must: true, table: tableName });
    else if ( /\bre-roll on this table\b/i.test(text) ) add("again", "Re-roll", "fa-rotate", { table: tableName });
    if ( (m = text.match(/\broll on the (.+?) table\b/i)) && !/^this$/i.test(m[1].trim()) ) {
      add("chain", `Roll on ${m[1].trim()}`, "fa-dice", { table: m[1].trim() });
    }
    // Roll last: what the row costs is paid first
    for ( const f of fx ) if ( ["again", "chain"].includes(f.id) ) f.wait = fx.some(o => o.must && !o.done && !["again", "chain"].includes(o.id));
    return fx;
  }

  /** Do what a row of an empowerment table says (see #rowEffects). */
  static async #onEmpowerEffect(event, target) {
    const flow = this.flow;
    const row = (await this.#rows(await catalog.findTable(flow.table)))[flow.pick];
    const fx = row ? this.#rowEffects(row, flow.table).find(f => f.id === target.dataset.effect) : null;
    if ( !fx || fx.done || fx.wait ) return;
    const actor = this.actor;
    const lines = [...(flow.lines ?? [])];
    const sys = actor._source.system;
    if ( fx.id === "toughness" ) {
      const value = Math.max(0, sys.toughness.value + fx.amount);
      await actor.update({ "system.toughness.value": value });
      lines.push(`Lost ${-fx.amount} toughness (now ${value})`);
    }
    else if ( (fx.id === "maxToughness") || (fx.id === "maxBoth") ) {
      const max = fx.amount < 0 ? Math.max(fx.limit, sys.toughness.max + fx.amount) : Math.min(fx.limit, sys.toughness.max + fx.amount);
      const update = { "system.toughness.max": max, "system.toughness.value": Math.max(0, Math.min(max, sys.toughness.value + (max - sys.toughness.max))) };
      let line = `${fx.amount < 0 ? "Lost" : "Gained"} max toughness: now ${max}${max === sys.toughness.max ? " (no change)" : ""}`;
      if ( fx.id === "maxBoth" ) {
        const fmax = Math.min(fx.limit, sys.footing.max + fx.amount);
        Object.assign(update, { "system.footing.max": fmax, "system.footing.value": Math.min(fmax, sys.footing.value + (fmax - sys.footing.max)) });
        line += `, max footing ${fmax}`;
      }
      await actor.update(update);
      lines.push(line);
    }
    else if ( fx.id === "maxFooting" ) {
      const max = Math.min(fx.limit, sys.footing.max + fx.amount);
      await actor.update({ "system.footing.max": max, "system.footing.value": Math.min(max, sys.footing.value + (max - sys.footing.max)) });
      lines.push(`Gained max footing: now ${max}${max === sys.footing.max ? " (no change)" : ""}`);
    }
    else if ( (fx.id === "again") || (fx.id === "chain") ) {
      flow.lines = lines;
      if ( await this.#rollEmpowerTable(fx.table, lines) ) flow.lines = lines;
      return this.render();
    }
    flow.applied = [...(flow.applied ?? []), fx.id];
    flow.lines = lines;
    this.render();
  }

  /** Empower: pay (unless at dawn) and roll on a table of the god (or one an option offers). */
  static async #onEmpowerTable(event, target) {
    if ( target.dataset.option ) return Advancement.#onEmpowerOption.call(this, event, target);
    const name = target.dataset.table;
    if ( !(await catalog.findTable(name)) ) return ui.notifications.warn(`The “${name}” table was not found.`);
    const cost = this.flow.dawn ? 0 : this.cfg.costs.empower;
    if ( !(await this.#spend(cost)) ) return;
    this.flow.paid = true;
    const lines = [this.#paidLine(cost, esc(name))];
    await this.#rollEmpowerTable(name, lines);
    this.flow.lines = lines;
    this.render();
  }

  /** Empower in one of the god's ways (see heresy/gods.mjs EmpowerOption). */
  static async #onEmpowerOption(event, target) {
    const known = gods.get(this.god?.id);
    const o = (known?.empower ?? []).find(x => x.id === target.dataset.option);
    if ( !o ) return;
    const flow = this.flow;
    const actor = this.actor;
    // What the option needs before paying
    let feedTarget = null;
    let ration = null;
    if ( o.feed ) {
      feedTarget = flow.feedTarget ? await foundry.utils.fromUuid(flow.feedTarget) : null;
      ration = actor.items.get(rationsOf(actor)[0]?.id ?? "");
      if ( !feedTarget || !ration ) return ui.notifications.warn("Choose who to feed, and carry a ration.");
    }
    const mark = o.mark ? flow.markValue?.trim() : null;
    if ( o.mark && !mark ) return ui.notifications.warn("Write it down first.");
    const cost = o.free ? 0 : this.cfg.costs.empower;
    if ( !(await this.#spend(cost)) ) return;
    Object.assign(flow, { paid: true, option: o.id, picks: 0, canGain: !!o.gain, canLevel: !!o.levelUp });
    const lines = [this.#paidLine(cost, esc(o.label))];

    if ( o.feed ) {
      const left = ration.system.quantity - 1;
      if ( left > 0 ) await ration.update({ "system.quantity": left });
      else await ration.delete();
      if ( feedTarget.isOwner ) {
        await feedTarget.removeCondition(o.feed.condition);
        await feedTarget.addCondition(o.feed.gain);
        lines.push(`Gave a ration (${esc(ration.name)}) to <b>${esc(feedTarget.name)}</b>, who is no longer ${esc(o.feed.condition)} but ${esc(o.feed.gain)}`);
      }
      else lines.push(`Gave a ration (${esc(ration.name)}) to <b>${esc(feedTarget.name)}</b>: they lose ${esc(o.feed.condition)} and gain ${esc(o.feed.gain)} (the GM applies it)`);
    }
    if ( o.counter ) {
      const counter = known.counter ?? { label: "Counter", max: Infinity };
      const value = actor.system.wycce.counter + o.counter;
      await actor.update({ "system.wycce.counter": value });
      lines.push(`${esc(counter.label)} rises to ${value}${value >= counter.max ? `. <b class="adv-dead">${esc(counter.text ?? "")}</b>` : ""}`);
    }
    if ( mark ) {
      await actor.update({ [`system.wycce.marks.${o.mark}`]: mark });
      const label = (known.marks ?? []).find(m => m.key === o.mark)?.label ?? o.mark;
      lines.push(`${esc(label)}: <b>${esc(mark)}</b>`);
    }
    // Resolved at dawn
    if ( o.dawn ) {
      await actor.update({ "system.wycce.dawn": o.id });
      lines.push(`${esc(known.dawn?.label ?? "It")}: the rest comes at dawn`);
      return this.#done("Empower", lines);
    }
    // A check decides how many gains
    if ( o.check ) {
      const difficulty = (o.check.base ?? 0) + ((o.check.perAbility ?? 0) * this.#occultAbilities().length);
      Object.assign(flow, { stage: "check", check: o.check.kind, difficulty, lines });
      this.render();
      return doomsong.rollCheck({ actor, kind: o.check.kind, difficulty, title: o.label });
    }
    // A table: chosen, by the Doomcoin, or the option's own
    let table = target.dataset.table || o.table || null;
    if ( o.coin ) {
      const roll = await new Roll("1dc").evaluate();
      if ( game.dice3d ) await game.dice3d.showForRoll(roll, game.user, true);
      const face = roll.total === 1 ? "crest" : "skull";
      table = o.coin[face];
      lines.push(`The Doomcoin shows <b>${face}</b>`);
    }
    if ( table ) await this.#rollEmpowerTable(table, lines);
    if ( o.gain || o.levelUp ) flow.picks = Math.max(flow.picks, 1);
    flow.lines = lines;
    if ( !table && !flow.picks ) return this.#done("Empower", lines);
    flow.stage = "result";
    this.render();
  }

  /** The outcome of the check an option asked for: no gain, one, or two on a critical success. */
  static #onCheckOutcome(event, target) {
    const flow = this.flow;
    const outcome = target.dataset.outcome;
    const lines = [...(flow.lines ?? [])];
    if ( outcome === "fail" ) return this.#done("Empower", [...lines, "The check failed: nothing gained"]);
    flow.picks = outcome === "crit" ? 2 : 1;
    flow.lines = [...lines, outcome === "crit" ? "A critical success: two gains" : "A success: one gain"];
    flow.stage = "result";
    this.render();
  }

  /** Spend one of the gains an empowerment allows: a new ability of the god, or a level. */
  static async #onEmpowerPick(event, target) {
    const flow = this.flow;
    if ( !(flow.picks > 0) ) return;
    let line;
    if ( target.dataset.entry ) {
      const entry = (await catalog.loadCatalog()).find(e => e.uuid === target.dataset.entry);
      if ( !entry ) return;
      line = await this.#gainEntry(entry, { uses: target.dataset.uses === "true" });
    }
    else {
      const item = this.actor.items.get(target.dataset.id);
      if ( !item ) return;
      const max = item.system.maxLevel;
      if ( max && (item.system.level >= max) ) return;
      await item.update({ "system.level": item.system.level + 1 });
      line = `<b>${esc(item.name)}</b> rises to level ${item.system.level}${this.#deathLine(item)}`;
    }
    flow.picks -= 1;
    flow.lines = [...(flow.lines ?? []), line];
    if ( flow.picks > 0 ) return this.render();
    return this.#done("Empower", flow.lines);
  }

  /** Open the traitor god's page of the Traitor Gods journal. */
  static async #onOpenGod() {
    const god = this.god;
    // A god may have a journal of its own (a campaign's god), else the Traitor Gods' journal
    const name = gods.get(god?.id)?.journal ?? gods.journalName();
    const pack = game.packs.find(p => (p.documentName === "JournalEntry") && p.index.some(e => e.name === name));
    const id = pack?.index.find(e => e.name === name)?._id;
    const journal = id ? await pack.getDocument(id) : null;
    if ( !journal ) return ui.notifications.warn(`The “${name}” journal was not found.`);
    const page = god ? (journal.pages.find(p => p.name === god.title) ?? journal.pages.find(p => new RegExp(`\\b${god.name}\\b`, "i").test(p.name))) : null;
    return journal.sheet.render({ force: true, pageId: page?.id });
  }

  /** Learn an ability or trait from another character: 6xp for the student, 1xp for the teacher. */
  static async #onLearn(event, target) {
    const cfg = this.cfg;
    const teacher = game.actors.get(this.flow.teacher);
    const lesson = teacher?.items.get(target.dataset.id);
    if ( !lesson ) return;
    if ( teacher.system.xp < cfg.costs.teach ) return ui.notifications.warn(`${teacher.name} needs ${cfg.costs.teach}xp to teach.`);
    if ( this.xp < cfg.costs.learn ) return ui.notifications.warn(`${this.actor.name} needs ${cfg.costs.learn}xp to learn.`);
    const isTrait = lesson.type === "trait";
    const ok = await DialogV2.confirm({
      window: { title: "Learn from Another" },
      classes: ["doomsong"],
      content: `<p><b>${esc(teacher.name)}</b> teaches <b>${esc(lesson.name)}</b> to <b>${esc(this.actor.name)}</b>.</p>`
        + `<p>${esc(this.actor.name)} spends ${cfg.costs.learn}xp and ${esc(teacher.name)} spends ${cfg.costs.teach}xp. `
        + `${isTrait ? "Teaching a trait is at the GM’s discretion. " : ""}Neither can perform another task this downtime.</p>`
    });
    if ( !ok ) return;
    await this.actor.modifyXp(-cfg.costs.learn);
    await teacher.modifyXp(-cfg.costs.teach);
    const data = lesson.toObject();
    delete data._id;
    if ( lesson.type === "ability" ) data.system.level = 1;
    if ( isTrait ) data.system.defining = false;
    await this.actor.createEmbeddedDocuments("Item", [data]);
    return this.#done("Learn from Another", [
      `Learnt <b>${esc(lesson.name)}</b>${lesson.type === "ability" ? " at level 1" : ""} from ${esc(teacher.name)}`,
      `${esc(this.actor.name)} −${cfg.costs.learn}xp, ${esc(teacher.name)} −${cfg.costs.teach}xp`
    ]);
  }

  /** Self Reflection: gain a trait. */
  static async #onReflectGain() {
    const input = this.element.querySelector("input[name=reflectTrait]");
    const name = input?.value.trim();
    if ( !name ) return ui.notifications.warn("Name the trait to gain.");
    if ( this.#owned("trait", name) ) return ui.notifications.warn(`${this.actor.name} already has ${name}.`);
    if ( !(await this.#confirmReflection(`gain the <b>${esc(name)}</b> trait`)) ) return;
    const cost = this.cfg.costs.reflect;
    if ( !(await this.#spend(cost)) ) return;
    const found = await catalog.findItem(["trait"], name);
    const data = found ? catalog.itemData(found.doc, { name }) : { type: "trait", name, img: CONFIG.DOOMSONG.ITEM_ICONS.trait };
    await this.actor.createEmbeddedDocuments("Item", [data]);
    return this.#done("Self Reflection", [`Gained the <b>${esc(name)}</b> trait (−${cost}xp)`]);
  }

  /** Self Reflection: remove a trait. */
  static async #onReflectRemove(event, target) {
    const item = this.actor.items.get(target.dataset.id);
    if ( !item ) return;
    if ( !(await this.#confirmReflection(`lose the <b>${esc(item.name)}</b> trait`)) ) return;
    const cost = this.cfg.costs.reflect;
    if ( !(await this.#spend(cost)) ) return;
    const name = item.name;
    await item.delete();
    return this.#done("Self Reflection", [`Lost the <b>${esc(name)}</b> trait (−${cost}xp)`]);
  }

  #confirmReflection(what) {
    return DialogV2.confirm({
      window: { title: "Self Reflection" },
      classes: ["doomsong"],
      content: `<p>Has the GM agreed that a recent event changed ${esc(this.actor.name)}, so that they ${what}?</p>`
        + `<p>This costs ${this.cfg.costs.reflect}xp.</p>`
    });
  }
}
