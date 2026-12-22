import { SYSTEM_ID, SYSTEM_PATH } from "../config.mjs";
import * as catalog from "../helpers/catalog.mjs";
import * as extensions from "../helpers/extensions.mjs";
import * as guilds from "../helpers/guilds.mjs";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

/**
 * Character creation by Life Paths.
 *
 * The system holds the engine; the paths themselves are data that extensions register (`lifePaths`, the URL
 * of a JSON file; see EXTENSIONS.md). Several files are merged by path id, so an expansion can add paths or
 * replace one; the start comes from the first file that names one. `CONFIG.DOOMSONG.LIFE_PATHS.source` is
 * still read, before the extensions. Each path has an intro, fixed grants,
 * a trait choice, d6 tables and the paths it leads to. Their texts carry inline effects, written
 * `{type:argument|label}`, which the wizard turns into buttons:
 *
 * - `{path:id}`               go to another path
 * - `{trait:Name}`, `{ability:Name}`, `{trade:Name}`, `{defining:Name}`   gain an item from the compendia
 *   (`?` as the name asks for one; a character who already has it gains 2xp instead)
 * - `{gear:Name*3@Base}`      gain gear: a quantity, and the compendium item it is made from when renamed
 * - `{toughness:+1}`, `{footing:-1 min 2}`, `{xp:3}`, `{xp:max}`
 * - `{goal:…}`, `{vow:…}`, `{heresy:…}`, `{birthname:…}`, `{note:…}`   write on the sheet
 * - `{coin}`, `{seaborn}`, `{roll:1d6}`, `{reroll}`            flips and rolls
 * - `{losepurse}`, `{fillpockets}`, `{nickname}`, `{sign}`
 *
 * Progress is kept in the actor's flags, so a character can stop and resume, and go back a step.
 */
export default class LifePathWizard extends HandlebarsApplicationMixin(ApplicationV2) {
  constructor({ actor, ...options } = {}) {
    super(options);
    this.actor = actor;
  }

  static DEFAULT_OPTIONS = {
    classes: ["doomsong", "life-path"],
    window: { icon: "fa-solid fa-signs-post", resizable: true },
    position: { width: 760, height: 880 },
    actions: {
      begin: LifePathWizard.#onBegin,
      chooseTrait: LifePathWizard.#onChooseTrait,
      roll: LifePathWizard.#onRoll,
      pick: LifePathWizard.#onPick,
      token: LifePathWizard.#onToken,
      goPath: LifePathWizard.#onGoPath,
      back: LifePathWizard.#onBack,
      restart: LifePathWizard.#onRestart,
      openSheet: LifePathWizard.#onOpenSheet
    }
  };

  static PARTS = {
    main: { template: `${SYSTEM_PATH}/templates/apps/life-path.hbs`, scrollable: [".lp-page"] }
  };

  static FLAG = "lifePath";

  /** Pattern of an inline effect. */
  static TOKEN = /\{([a-z]+)(?::([^|}]*))?(?:\|([^}]*))?\}/g;

  /** Effects that change the character, and so are marked once done. */
  static APPLIED = new Set(["trait", "ability", "trade", "defining", "gear", "toughness", "footing", "xp", "goal",
    "vow", "heresy", "birthname", "note", "losepurse", "fillpockets", "nickname", "sign"]);

  /* -------------------------------------------- */
  /*  Data                                        */
  /* -------------------------------------------- */

  /** The registered paths, loaded once. */
  static #data = null;

  /** Is a source of life paths registered? */
  static get available() {
    return this.sources.length > 0;
  }

  /** The URLs of every life path file. */
  static get sources() {
    return [CONFIG.DOOMSONG.LIFE_PATHS?.source, ...extensions.lifePathSources()].filter((s, i, all) => s && (all.indexOf(s) === i));
  }

  /** Load the life paths. */
  static async load() {
    await catalog.loadCatalog();
    if ( this.#data ) return this.#data;
    const sources = this.sources;
    if ( !sources.length ) throw new Error("No life paths are registered: enable a module that provides them.");
    const files = await Promise.all(sources.map(url => fetch(url, { cache: "no-cache" }).then(r => r.json())));
    const byId = {};
    for ( const file of files ) for ( const path of file.paths ?? [] ) byId[path.id] = path;
    // A file may lengthen paths of another: `extend: [{path, paths, grants, notes}]` appends to their lists
    for ( const file of files ) {
      for ( const ext of file.extend ?? [] ) {
        const target = byId[ext.path];
        if ( !target ) continue;
        for ( const key of ["paths", "grants", "notes"] ) {
          if ( ext[key]?.length ) target[key] = [...(target[key] ?? []), ...ext[key].filter(x => !JSON.stringify(target[key] ?? []).includes(JSON.stringify(x)))];
        }
      }
    }
    const data = { ...files[0], start: files.find(f => f.start)?.start, paths: Object.values(byId), byId };
    this.#data = data;
    return data;
  }

  /** Forget the loaded paths (after editing the source). */
  static reload() {
    this.#data = null;
    catalog.resetCatalog();
    for ( const app of foundry.applications.instances.values() ) if ( app instanceof this ) app.render();
  }

  /** Open the wizard for an actor. */
  static async open(actor) {
    if ( !this.available ) return ui.notifications.warn("No life paths are registered: enable a module that provides them.");
    await this.load();
    const existing = foundry.applications.instances.get(`life-path-${actor.id}`);
    if ( existing ) return existing.render({ force: true });
    return new this({ actor, id: `life-path-${actor.id}` }).render({ force: true });
  }

  /** @override */
  get title() {
    return `Life Path: ${this.actor.name}`;
  }

  /** The saved progress. */
  get state() {
    return this.actor.getFlag(SYSTEM_ID, LifePathWizard.FLAG) ?? null;
  }

  /**
   * Save the progress, and the Biography lines it writes, in one update.
   * @param {object} state
   * @param {object} [options]
   * @param {object[]} [options.remove]   Visits left behind, whose lines go if the player has not edited them.
   */
  async #save(state, { remove = [] } = {}) {
    const update = { [`flags.${SYSTEM_ID}.${LifePathWizard.FLAG}`]: state };
    const biography = await this.#writeBiography(state, remove);
    if ( biography !== null ) update["system.biography"] = biography;
    await this.actor.update(update);
    return this.render();
  }

  /** A fresh copy of the progress to change and save. */
  #draft() {
    return foundry.utils.deepClone(this.state);
  }

  /* -------------------------------------------- */
  /*  Rendering                                   */
  /* -------------------------------------------- */

  /** @override */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const data = await LifePathWizard.load();
    const state = this.state;
    context.actor = this.actor;
    context.assets = CONFIG.DOOMSONG.ASSETS;
    context.started = !!state?.visits?.length;
    if ( !context.started ) return context;

    const visitIndex = state.visits.length - 1;
    const visit = state.visits[visitIndex];
    const path = data.byId[visit.path];
    if ( !path ) {
      context.missing = visit.path;
      return context;
    }
    const render = (text, key) => this.#renderText(text ?? "", key, visit, data);

    context.journey = state.visits.map((v, i) => ({
      name: data.byId[v.path]?.name ?? v.path,
      current: i === visitIndex
    }));
    context.canGoBack = state.visits.length > 1;
    context.fate = state.fate;
    context.complete = state.complete;
    context.path = {
      ...path,
      intro: path.intro ? render(path.intro, "intro") : "",
      choice: path.choice ? render(path.choice, "choice") : "",
      after: path.after ? render(path.after, "after") : "",
      notes: (path.notes ?? []).map((n, i) => render(n, `n${i}`)),
      grants: this.#grants(path.grants, "g", render),
      grantsAfter: this.#grants(path.grantsAfter, "ga", render)
    };

    // The trait choice: single traits or pairs gained together
    if ( path.traits?.length ) {
      context.traits = path.traits.map((t, i) => {
        const names = Array.isArray(t) ? t : [t];
        const action = visit.trait === i ? "Chosen" : (names.length > 1 ? "Click to choose both" : "Click to choose");
        // One tooltip for the whole button: a pair shows both traits, the action under the last
        const tip = names.map((name, n) => LifePathWizard.itemTooltip(["trait"], name,
          n === names.length - 1 ? action : null)).filter(Boolean).join("");
        return {
          index: i,
          names,
          tip,
          chosen: visit.trait === i,
          other: (visit.trait !== undefined) && (visit.trait !== null) && (visit.trait !== i)
        };
      });
      context.traitsLabel = path.traitsLabel ?? "Choose a trait";
    }

    // Tables: their rows, which ones were rolled or picked
    context.tables = (path.tables ?? []).map((table, t) => {
      const ranges = this.#ranges(table);
      const rolls = visit.rolls?.[t] ?? [];
      const picked = visit.picked?.[t] ?? null;
      const lastCoin = visit.coin ?? null;
      return {
        index: t,
        prompt: table.prompt ? render(table.prompt, `t${t}p`) : "",
        footer: table.footer ? render(table.footer, `t${t}f`) : "",
        coin: table.coin,
        coinImg: table.coin ? CONFIG.DOOMSONG.ASSETS[table.coin] : null,
        dim: !!table.coin && !!lastCoin && (lastCoin !== table.coin),
        choose: !!table.choose,
        rolls: rolls.map(r => r.values.join(" & ")).join(", "),
        rows: table.results.map((r, i) => {
          const [title, text] = r.includes("|") ? [r.slice(0, r.indexOf("|")), r.slice(r.indexOf("|") + 1)] : ["", r];
          const range = ranges[i];
          const hit = rolls.some(roll => roll.result === i);
          const also = rolls.some(roll => roll.others?.includes(i));
          return {
            index: i,
            range: range.label,
            die: range.min === range.max ? CONFIG.DOOMSONG.ASSETS.die(range.min) : null,
            title,
            text: render(text, `t${t}r${i}`),
            selected: picked === i || (picked === null && hit),
            also: also && !hit
          };
        })
      };
    });

    context.paths = (path.paths ?? []).map(([id, blurb]) => ({
      id, blurb, name: data.byId[id]?.name ?? id, page: data.byId[id]?.page
    }));
    context.dead = !!path.dead;
    context.final = !!path.final;
    return context;
  }

  /** Grant lines: an optional label before the first "|". */
  #grants(lines, prefix, render) {
    return (lines ?? []).map((line, i) => {
      const { label, text } = LifePathWizard.#splitGrant(line);
      return { label, text: render(text, `${prefix}${i}`) };
    });
  }

  /** A grant line's label (before a "|" that comes ahead of any effect) and text. */
  static #splitGrant(line) {
    const bar = line.indexOf("|");
    const brace = line.indexOf("{");
    const labelled = (bar > -1) && ((brace === -1) || (bar < brace));
    return {
      label: labelled ? line.slice(0, bar).replace(/([^.?!])$/, "$1.") : "",
      text: labelled ? line.slice(bar + 1) : line
    };
  }

  /** The die faces each row of a table covers. */
  #ranges(table) {
    return table.results.map((_, i) => {
      const label = table.ranges?.[i] ?? String(i + 1);
      const [min, max = min] = label.split("-").map(Number);
      return { label, min, max };
    });
  }

  /**
   * Turn a text with inline effects into HTML with buttons.
   * @param {string} text
   * @param {string} key      Where the text sits, to remember which of its effects were applied.
   * @param {object} visit
   * @param {object} data
   */
  #renderText(text, key, visit, data) {
    let n = 0;
    return text.replace(LifePathWizard.TOKEN, (match, type, arg = "", label) => {
      const id = `${key}_${n++}`;
      // Signing on any page signs for good: a later page's offer to sign shows as done
      const done = visit.done?.[id] || ((type === "sign") && this.state?.complete);
      const text = label ?? this.#defaultLabel(type, arg, data);
      const classes = ["lp-tok", `lp-t-${type}`];
      if ( done ) classes.push("done");
      let suffix = "";
      if ( ["coin", "seaborn"].includes(type) && done ) {
        const face = done === "crest" ? "Crest" : "Skull";
        suffix = ` <span class="lp-face ${done}"><img src="${CONFIG.DOOMSONG.ASSETS[done]}" alt="">${face}</span>`;
      }
      else if ( (type === "roll") && done ) suffix = ` <span class="lp-face">${done}</span>`;
      const icon = { path: "fa-arrow-right-long", coin: "fa-coins", seaborn: "fa-coins", roll: "fa-dice", reroll: "fa-rotate-right" }[type];
      const iconHTML = icon ? `<i class="fa-solid ${icon}" inert></i>` : "";
      const tip = this.#tooltip(type, arg, done);
      // Traits, abilities and gear show their description from the compendia
      let itemTip = null;
      if ( ["trait", "trade", "defining"].includes(type) ) itemTip = LifePathWizard.itemTooltip(["trait"], arg, tip);
      else if ( type === "ability" ) itemTip = LifePathWizard.itemTooltip(["ability"], arg, tip);
      else if ( type === "gear" ) {
        const { name, base } = this.#parseGear(arg);
        const found = LifePathWizard.lookup(["gear", "weapon", "armour"], base ?? name);
        if ( found && !found.generic ) itemTip = LifePathWizard.itemTooltip(["gear", "weapon", "armour"], base ?? name, tip)
          .replace(`<strong>${foundry.utils.escapeHTML(base ?? name)}</strong>`, `<strong>${foundry.utils.escapeHTML(name)}</strong>`);
      }
      const tooltip = itemTip
        ? `data-tooltip-html="${foundry.utils.escapeHTML(itemTip)}" data-tooltip-class="ds-lp-tooltip"`
        : `data-tooltip="${foundry.utils.escapeHTML(tip)}"`;
      const attrs = `data-action="${type === "path" ? "goPath" : "token"}" data-type="${type}" data-arg="${foundry.utils.escapeHTML(arg)}" data-key="${id}"`;
      return `<button type="button" class="${classes.join(" ")}" ${attrs} ${tooltip}>${type === "path" ? "" : iconHTML}${text}${type === "path" ? iconHTML : ""}</button>${suffix}`;
    });
  }

  #defaultLabel(type, arg, data) {
    switch ( type ) {
      case "path": return data.byId[arg]?.name ?? arg;
      case "gear": return this.#parseGear(arg).name;
      case "toughness":
      case "footing": {
        const { delta } = this.#parseDelta(arg);
        return `${delta > 0 ? "+" : ""}${delta} max ${type}`;
      }
      case "xp": return arg === "max" ? "max xp" : `${arg}xp`;
      case "goal":
      case "vow":
      case "heresy": return `‘${arg}’`;
      case "coin":
      case "seaborn": return "Flip the Doomcoin";
      case "reroll": return "roll again";
      case "roll": return arg;
      default: return arg;
    }
  }

  #tooltip(type, arg, done) {
    const name = arg === "?" ? "one of your choice" : arg;
    switch ( type ) {
      case "path": return "Follow this path";
      case "trait":
      case "trade": return done ? "Gained" : `Gain the ${name} trait`;
      case "defining": return done ? "Gained" : `Gain ${name} as a defining trait`;
      case "ability": return done ? "Gained" : `Gain the ${name} ability`;
      case "gear": return done ? "Added to your gear" : "Add to your gear";
      case "toughness":
      case "footing": return done ? "Applied" : `Change your maximum ${type}`;
      case "xp": return done ? "Gained" : "Gain experience";
      case "goal": return done ? "Written" : "Write it under Goal";
      case "vow": return done ? "Written" : "Write it under Vow";
      case "heresy": return done ? "Written" : "Write it under Heresy";
      case "birthname": return done ? "Written" : "Write your birth name";
      case "note": return done ? "Noted" : "Write it in your notes";
      case "coin":
      case "seaborn": return done ? "Flip again" : "Flip the Doomcoin";
      case "roll": return "Roll";
      case "reroll": return "Roll this table again";
      case "losepurse": return "Remove your coinpurses";
      case "fillpockets": return "Gain or upgrade a coinpurse";
      case "nickname": return "Choose a nickname";
      case "sign": return done ? "Signed" : "Sign the contract";
      default: return "";
    }
  }

  /* -------------------------------------------- */
  /*  Actions                                     */
  /* -------------------------------------------- */

  /** Get ready: starting toughness and footing, then the Origin. */
  static async #onBegin() {
    const data = await LifePathWizard.load();
    const update = {
      "system.toughness.max": 4, "system.toughness.value": 4,
      "system.footing.max": 4, "system.footing.value": 4,
      "system.xp": 0
    };
    if ( !this.actor.system.details.player && !game.user.isGM ) update["system.details.player"] = game.user.name;
    await this.actor.update(update);
    return this.#save({ visits: [{ path: data.start }], created: [], sheet: [], fate: null, complete: false });
  }

  /** Pick one of the path's traits (or pairs of traits). */
  static async #onChooseTrait(event, target) {
    const state = this.#draft();
    const visit = state.visits.at(-1);
    const index = Number(target.dataset.index);
    if ( visit.trait === index ) return;
    if ( (visit.trait !== undefined) && (visit.trait !== null) ) {
      ui.notifications.warn("You have already chosen a trait on this path. Remove it from your sheet to change your mind.");
      return;
    }
    const path = (await LifePathWizard.load()).byId[visit.path];
    const choice = path.traits[index];
    for ( const name of (Array.isArray(choice) ? choice : [choice]) ) await this.#gainItem(state, "trait", name);
    visit.trait = index;
    return this.#save(state);
  }

  /** Roll on a table: 1d6, or two dice when fated by the Doomcoin or told to roll twice. */
  static async #onRoll(event, target) {
    const t = Number(target.dataset.table);
    return this.#rollTable(t);
  }

  async #rollTable(t) {
    const state = this.#draft();
    const visit = state.visits.at(-1);
    const data = await LifePathWizard.load();
    const path = data.byId[visit.path];
    const table = path.tables[t];
    const ranges = this.#ranges(table);
    const fate = state.fate;
    const twice = fate ? (fate === "crest" ? "higher" : "lower") : table.twice;
    const roll = await new Roll(twice ? "2d6" : "1d6").evaluate();
    const values = roll.dice[0].results.map(r => r.result);
    const rowOf = v => ranges.findIndex(r => (v >= r.min) && (v <= r.max));
    let value = values[0];
    if ( twice === "higher" ) value = Math.max(...values);
    else if ( twice === "lower" ) value = Math.min(...values);
    const result = rowOf(value);
    const others = values.length > 1 ? values.map(rowOf).filter(i => i !== result) : [];

    visit.rolls ??= {};
    visit.rolls[t] = [...(visit.rolls[t] ?? []), { values, result, others }];
    visit.picked ??= {};
    visit.picked[t] = null;

    // Show the dice and tell the table
    const row = table.results[result] ?? "";
    const [title, text] = row.includes("|") ? row.split(/\|(.*)/s) : ["", row];
    const plain = s => s.replace(LifePathWizard.TOKEN, (m, type, arg = "", label) => label ?? this.#defaultLabel(type, arg, data));
    const flavor = `<div class="ds-lp-card"><header><span class="sc">${path.name}</span>`
      + `${table.prompt ? `<em>${plain(table.prompt)}</em>` : ""}</header>`
      + `<p><strong>${title}.</strong> ${plain(text)}</p>`
      + `${twice ? `<p class="lp-twice">Rolled ${values.join(" and ")}: the ${twice} die is resolved${table.twice && !fate ? " (unless you may choose)" : ""}.</p>` : ""}</div>`;
    await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor: this.actor }), flavor });
    return this.#save(state);
  }

  /** Choose a row yourself (tables you may "roll or choose" on, a GM's ruling, a choice between two dice). */
  static async #onPick(event, target) {
    if ( event.target.closest("button") ) return;
    const state = this.#draft();
    const visit = state.visits.at(-1);
    const t = Number(target.dataset.table);
    const i = Number(target.dataset.row);
    visit.picked ??= {};
    visit.picked[t] = visit.picked[t] === i ? null : i;
    return this.#save(state);
  }

  /** Follow a path. */
  static async #onGoPath(event, target) {
    const data = await LifePathWizard.load();
    const id = target.dataset.arg || target.dataset.path;
    if ( !data.byId[id] ) return ui.notifications.error(`Unknown life path “${id}”.`);
    const state = this.#draft();
    // Signing does not close the journey: a campaign book's Start Your Adventure pages may still follow.
    // A path chosen in the Paths box (not named by a row) brings its blurb into the Biography.
    state.visits.push(target.dataset.arg ? { path: id } : { path: id, chosen: true });
    await this.#save(state);
    this.element.querySelector(".lp-page")?.scrollTo({ top: 0 });
  }

  /** Step back to the previous path. What was gained on the way stays on the sheet. */
  static async #onBack() {
    const state = this.#draft();
    if ( state.visits.length < 2 ) return;
    const data = await LifePathWizard.load();
    const from = data.byId[state.visits.at(-1).path]?.name;
    const line = this.#lines([state.visits.at(-1)]).length
      ? " Its line in the Biography is taken out." : "";
    const ok = await DialogV2.confirm({
      window: { title: "Go back a step" },
      content: `<p>Return to the previous path? Anything gained on <strong>${from}</strong> stays on the sheet: remove it there if needed.${line}</p>`
    });
    if ( !ok ) return;
    const left = state.visits.pop();
    state.complete = false;
    return this.#save(state, { remove: [left] });
  }

  /** The sheet entries the Life Paths write, by field, as the restart dialog names them. */
  static SHEET_FIELDS = {
    "name": "Name",
    "prototypeToken.name": null,
    "system.details.birthName": "Birth name",
    "system.details.goal": "Goal",
    "system.details.vow": "Vow",
    "system.details.heresy": "Heresy",
    "system.notes": "Notes"
  };

  /** Start again from the Origin, optionally undoing what was gained and written. */
  static async #onRestart() {
    const state = this.#draft() ?? { created: [] };
    const created = (state.created ?? []).filter(id => this.actor.items.has(id));
    const source = this.actor._source;
    // Progress saved before the sheet entries were tracked: Goal, Vow and Heresy only come from the paths
    const sheet = state.sheet ?? (state.visits?.length
      ? ["system.details.goal", "system.details.vow", "system.details.heresy"].map(field => ({ field, value: "" }))
      : []);
    const written = sheet.filter(({ field, value }) => (foundry.utils.getProperty(source, field) ?? "") !== value);
    const labels = written.map(w => LifePathWizard.SHEET_FIELDS[w.field]).filter(Boolean);
    // The Biography lines the player has not edited
    const visits = state.visits ?? [];
    if ( this.#lines(visits).length ) labels.push("Biography");
    const changed = created.length || labels.length;
    const lines = [];
    if ( created.length ) lines.push(`${created.length} item${created.length > 1 ? "s" : ""} gained`);
    if ( labels.length ) lines.push(`${labels.join(", ")} written on the sheet`);
    const remove = await DialogV2.wait({
      window: { title: "Make a new character" },
      content: `<p>Start the Life Paths again from the Origin?</p>${lines.length ? `<p>Along the way: ${lines.join("; ")}.</p>` : ""}`,
      buttons: [
        ...(changed ? [{ action: "remove", label: "Start again and undo them", icon: "fa-solid fa-trash", default: true }] : []),
        { action: "keep", label: changed ? "Start again and keep them" : "Start again", icon: "fa-solid fa-rotate-left" },
        { action: "cancel", label: "Cancel" }
      ],
      rejectClose: false
    });
    if ( !remove || (remove === "cancel") ) return;
    if ( remove === "remove" ) {
      if ( created.length ) await this.actor.deleteEmbeddedDocuments("Item", created);
      const update = Object.fromEntries(written.map(w => [w.field, w.value]));
      const biography = await this.#writeBiography(null, visits);
      if ( biography !== null ) update["system.biography"] = biography;
      if ( !foundry.utils.isEmpty(update) ) await this.actor.update(update);
    }
    await this.actor.unsetFlag(SYSTEM_ID, LifePathWizard.FLAG);
    return this.render();
  }

  static #onOpenSheet() {
    this.actor.sheet.render({ force: true });
  }

  /* -------------------------------------------- */
  /*  Inline effects                              */
  /* -------------------------------------------- */

  /** Click on an inline effect. */
  static async #onToken(event, target) {
    const { type, arg, key } = target.dataset;
    const state = this.#draft();
    const visit = state.visits.at(-1);
    visit.done ??= {};
    if ( LifePathWizard.APPLIED.has(type) && visit.done[key] && !event.shiftKey ) {
      ui.notifications.info("Already done. Shift-click to apply it again.");
      return;
    }
    const result = await this.#applyToken(state, type, arg, target);
    if ( result === false ) return;
    visit.done[key] = result ?? true;
    return this.#save(state);
  }

  /**
   * Apply an effect to the character.
   * @returns {Promise<*>}  false when cancelled, otherwise what to remember (true, or a coin face, a roll total).
   */
  async #applyToken(state, type, arg, target) {
    const actor = this.actor;
    const sys = actor.system;
    switch ( type ) {
      case "trait":
      case "trade":
      case "ability":
      case "defining": {
        let name = arg;
        if ( name === "?" ) name = await this.#ask(type === "ability" ? "Which ability?" : "Which trait?", "Name");
        if ( !name ) return false;
        await this.#gainItem(state, type, name);
        // Remember a name the player typed, for the Biography
        return arg === "?" ? name : true;
      }
      case "gear": {
        let { name, qty, base } = this.#parseGear(arg);
        if ( name === "?" ) name = await this.#ask("Which piece of gear?", "Name");
        if ( !name ) return false;
        // A rolled quantity ("D6 rations"): roll it in the open
        if ( typeof qty === "string" ) {
          const roll = await new Roll(qty).evaluate();
          await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor }), flavor: `${name}: ${qty.toUpperCase()}` });
          qty = roll.total;
        }
        const row = target.closest(".lp-row");
        const description = row ? `<p>${row.querySelector(".lp-text")?.innerText ?? ""}</p>` : "";
        await this.#gainGear(state, name, qty, base, description);
        return this.#parseGear(arg).name === "?" ? name : true;
      }
      case "toughness":
      case "footing": {
        const { delta, min } = this.#parseDelta(arg);
        const max = Math.max(min ?? 1, sys[type].max + delta);
        await actor.update({ [`system.${type}.max`]: max, [`system.${type}.value`]: max });
        return true;
      }
      case "xp": {
        const xp = arg === "max" ? 10 : Math.min(10, sys.xp + Number(arg));
        await actor.update({ "system.xp": xp });
        return true;
      }
      case "goal": {
        const goal = sys.details.goal ? `${sys.details.goal}; ${arg}` : arg;
        this.#remember(state, "system.details.goal");
        await actor.update({ "system.details.goal": goal });
        return true;
      }
      case "vow":
      case "heresy":
      case "birthname": {
        const field = type === "birthname" ? "birthName" : type;
        let value = arg;
        if ( value === "?" ) value = await this.#ask(target.innerText.trim() || "Birth name", "Birth name", sys.details[field]);
        if ( !value ) return false;
        this.#remember(state, `system.details.${field}`);
        await actor.update({ [`system.details.${field}`]: value });
        return arg === "?" ? value : true;
      }
      case "note": {
        this.#remember(state, "system.notes");
        await actor.update({ "system.notes": `${sys.notes ?? ""}<p>${arg}</p>` });
        return true;
      }
      case "coin":
      case "seaborn": {
        const face = await this.#flip();
        state.visits.at(-1).coin = face;
        if ( type === "seaborn" ) {
          state.fate = face;
          ui.notifications.info(face === "crest"
            ? "Sea-born, crest: from now on you roll two dice on every table and resolve the higher."
            : "Sea-born, skull: from now on you roll two dice on every table and resolve the lower.");
        }
        return face;
      }
      case "roll": {
        const roll = await new Roll(arg).evaluate();
        await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor }), flavor: `Life Path: ${target.innerText.trim()}` });
        return roll.total;
      }
      case "reroll": {
        const t = Number(target.closest("[data-table]")?.dataset.table ?? 0);
        await this.#rollTable(t);
        return false;
      }
      case "losepurse": {
        const purses = actor.items.filter(i => /coinpurse/i.test(i.name)).map(i => i.id);
        if ( purses.length ) await actor.deleteEmbeddedDocuments("Item", purses);
        return true;
      }
      case "fillpockets": {
        const average = actor.items.find(i => i.name === "Average Coinpurse");
        if ( average ) {
          await average.delete();
          await this.#gainGear(state, "Fat Coinpurse", 1);
        }
        else await this.#gainGear(state, "Average Coinpurse", 1);
        return true;
      }
      case "nickname": {
        const name = await this.#ask("Choose a nickname", "Nickname", actor.name);
        if ( !name ) return false;
        this.#remember(state, "name");
        this.#remember(state, "prototypeToken.name");
        await actor.update({ name, "prototypeToken.name": name });
        return name;
      }
      case "sign": {
        // A campaign page may offer to sign again: announce the new member only once
        if ( !state.complete ) await this.#announce();
        state.complete = true;
        // Sign the contract of the guild (the one they belong to, the only one, or one the user chooses)
        const guild = await guilds.sign(actor);
        if ( guild ) state.guild = guild.uuid;
        return true;
      }
    }
    return false;
  }

  /* -------------------------------------------- */
  /*  Biography                                   */
  /* -------------------------------------------- */

  /*
   * Each path followed writes one paragraph in the Biography, marked `data-life-path` with an id kept in its visit
   * (`visit.bio`: the id, the text last written, the parts it held). The paragraph is made again from the visit at
   * every save, so a row rolled again or picked instead shows as it stands. The player's text comes first:
   * a paragraph they edited (or split in two) is only added to, one they deleted is not written again.
   */

  /** Whitespace-insensitive text, to tell whether the player edited a line. */
  static #plainText(text) {
    return (text ?? "").replace(/\s+/g, " ").trim();
  }

  /**
   * Write the Biography lines of the visits, and take out those of visits left behind.
   * Changes `visit.bio` in the state given, which is then saved with it.
   * @param {object|null} state
   * @param {object[]} remove    Visits whose lines go, unless the player edited them.
   * @returns {Promise<string|null>}   The new Biography, or null when it does not change.
   */
  async #writeBiography(state, remove = []) {
    if ( !("biography" in this.actor.system) ) return null;
    const write = !!state && game.settings.get(SYSTEM_ID, "lifePathBiography");
    if ( !write && !remove.length ) return null;
    const data = await LifePathWizard.load();
    // A template parses without loading images or running anything
    const doc = document.createElement("template");
    doc.innerHTML = this.actor.system.biography ?? "";
    const before = doc.innerHTML;
    for ( const p of this.#lines(remove, doc.content) ) p.remove();
    if ( write ) state.visits.forEach((visit, i) => this.#writeLine(doc.content, state, i, data));
    return doc.innerHTML === before ? null : doc.innerHTML;
  }

  /**
   * The paragraphs of these visits that the player has not edited.
   * @param {object[]} visits
   * @param {DocumentFragment} [root]   The Biography parsed; the actor's own by default.
   * @returns {HTMLElement[]}
   */
  #lines(visits, root) {
    if ( !root ) {
      if ( !("biography" in this.actor.system) ) return [];
      const doc = document.createElement("template");
      doc.innerHTML = this.actor.system.biography ?? "";
      root = doc.content;
    }
    return visits.flatMap(visit => {
      const bio = visit?.bio;
      if ( !bio?.id || bio.edited ) return [];
      const found = root.querySelectorAll(`p[data-life-path="${bio.id}"]`);
      if ( found.length !== 1 ) return [];
      const same = LifePathWizard.#plainText(found[0].textContent) === LifePathWizard.#plainText(bio.text);
      return same ? [found[0]] : [];
    });
  }

  /** Write or bring up to date the paragraph of one visit. */
  #writeLine(root, state, index, data) {
    const visit = state.visits[index];
    const parts = this.#lineParts(state, index, data);
    if ( !parts ) return;
    const all = [...parts.rows, ...parts.gains, ...parts.sheet];
    const bio = visit.bio ??= {};
    if ( bio.gone ) return;

    // A new line, at the end
    if ( !bio.id ) {
      bio.id = foundry.utils.randomID();
      const p = document.createElement("p");
      p.dataset.lifePath = bio.id;
      p.innerHTML = this.#lineHTML(parts);
      root.append(p);
      Object.assign(bio, { text: p.textContent, parts: all });
      return;
    }

    const found = root.querySelectorAll(`p[data-life-path="${bio.id}"]`);
    if ( !found.length ) {
      bio.gone = true; // The player deleted it
      return;
    }
    const p = found[found.length - 1];
    bio.edited ||= (found.length > 1)
      || (LifePathWizard.#plainText(p.textContent) !== LifePathWizard.#plainText(bio.text));

    // Untouched: written again as it stands
    if ( !bio.edited ) {
      p.innerHTML = this.#lineHTML(parts);
      Object.assign(bio, { text: p.textContent, parts: all });
      return;
    }

    // Edited: only what is new goes at its end
    const known = new Set(bio.parts ?? []);
    const fresh = { rows: [], gains: [], sheet: [] };
    for ( const key of Object.keys(fresh) ) fresh[key] = parts[key].filter(part => !known.has(part));
    const added = this.#lineHTML({ ...fresh, head: null, blurb: null });
    if ( !added ) return;
    p.insertAdjacentHTML("beforeend", ` ${added}`);
    bio.parts = [...known, ...fresh.rows, ...fresh.gains, ...fresh.sheet];
  }

  /** A paragraph's HTML: the path, its blurb, the rows that befell, what was gained and written. */
  #lineHTML({ head, blurb, rows, gains, sheet }) {
    const html = [];
    if ( head ) html.push(`<strong>${head}.</strong>`);
    if ( blurb ) html.push(`<em>${blurb}</em>`);
    html.push(...rows);
    if ( gains.length ) html.push(`<em>Gained:</em> ${gains.join(", ")}.`);
    html.push(...sheet);
    return html.join(" ");
  }

  /**
   * What a visit writes: the rows rolled or picked, the trait chosen and the effects applied, in order.
   * @returns {{head: string, blurb: string|null, rows: string[], gains: string[], sheet: string[]}|null}
   */
  #lineParts(state, index, data) {
    const visit = state.visits[index];
    const path = data.byId[visit.path];
    if ( !path ) return null;
    const plain = text => (text ?? "").replace(LifePathWizard.TOKEN,
      (match, type, arg = "", label) => label ?? this.#defaultLabel(type, arg, data)).trim();
    const blurb = visit.chosen
      ? (data.byId[state.visits[index - 1]?.path]?.paths ?? []).find(([id]) => id === visit.path)?.[1] ?? null
      : null;

    // The rows that befell: the one picked, or every one rolled
    const rows = [];
    (path.tables ?? []).forEach((table, t) => {
      const picked = visit.picked?.[t];
      const hits = (picked ?? null) !== null ? [picked] : (visit.rolls?.[t] ?? []).map(r => r.result);
      for ( const i of new Set(hits) ) {
        const row = table.results[i];
        if ( !row ) continue;
        const bar = row.indexOf("|");
        const [title, text] = bar > -1 ? [row.slice(0, bar), row.slice(bar + 1)] : ["", row];
        rows.push(title ? `<strong>${title}.</strong> ${plain(text)}` : plain(text));
      }
    });

    // The trait chosen, then the effects applied, as they were clicked
    const gains = [];
    const sheet = [];
    if ( (visit.trait ?? null) !== null ) {
      const choice = path.traits?.[visit.trait];
      if ( choice ) gains.push(...(Array.isArray(choice) ? choice : [choice]));
    }
    const texts = this.#texts(path);
    for ( const [key, done] of Object.entries(visit.done ?? {}) ) {
      if ( !done ) continue;
      const cut = key.lastIndexOf("_");
      const match = [...(texts[key.slice(0, cut)] ?? "").matchAll(LifePathWizard.TOKEN)][Number(key.slice(cut + 1))];
      if ( !match ) continue;
      const [, type, arg = ""] = match;
      const typed = typeof done === "string" ? done : null;
      const value = typed ?? arg;
      switch ( type ) {
        case "trait":
        case "trade":
        case "defining":
        case "ability":
          if ( value !== "?" ) gains.push(value);
          break;
        case "gear": {
          const { name, qty } = this.#parseGear(arg);
          const label = typed ?? name;
          if ( label !== "?" ) gains.push(Number.isInteger(qty) && (qty > 1) ? `${label} ×${qty}` : label);
          break;
        }
        case "toughness":
        case "footing":
        case "xp":
          gains.push(this.#defaultLabel(type, arg, data));
          break;
        case "fillpockets":
          gains.push("a coinpurse");
          break;
        case "losepurse":
          sheet.push("Lost every coinpurse.");
          break;
        case "goal":
        case "vow":
        case "heresy":
          sheet.push(`${type.capitalize()}: ‘${value}’.`);
          break;
        case "birthname":
          sheet.push(`Birth name: ${value}.`);
          break;
        case "nickname":
          if ( typed ) sheet.push(`Known as ${typed}.`);
          break;
      }
    }
    return { head: path.name, blurb, rows, gains, sheet };
  }

  /** The texts of a path by the keys their effects are remembered under (see _prepareContext). */
  #texts(path) {
    const texts = { intro: path.intro, choice: path.choice, after: path.after };
    (path.notes ?? []).forEach((note, i) => texts[`n${i}`] = note);
    (path.grants ?? []).forEach((line, i) => texts[`g${i}`] = LifePathWizard.#splitGrant(line).text);
    (path.grantsAfter ?? []).forEach((line, i) => texts[`ga${i}`] = LifePathWizard.#splitGrant(line).text);
    (path.tables ?? []).forEach((table, t) => {
      texts[`t${t}p`] = table.prompt;
      texts[`t${t}f`] = table.footer;
      table.results.forEach((row, i) => texts[`t${t}r${i}`] = row.includes("|") ? row.slice(row.indexOf("|") + 1) : row);
    });
    return texts;
  }

  /* -------------------------------------------- */
  /*  Helpers                                     */
  /* -------------------------------------------- */

  /** Keep what a sheet field held before the Life Paths first wrote in it, so that starting again can restore it. */
  #remember(state, field) {
    state.sheet ??= [];
    if ( state.sheet.some(s => s.field === field) ) return;
    state.sheet.push({ field, value: foundry.utils.getProperty(this.actor._source, field) ?? "" });
  }

  /** "Name*3@Base" → {name, qty, base}. */
  #parseGear(arg) {
    const m = arg.match(/^([^*@]+?)(?:\*(\d+|\d*[dD]\d+))?(?:@(.+))?$/) ?? [];
    const qty = m[2] ?? "1";
    return { name: (m[1] ?? arg).trim(), qty: /d/i.test(qty) ? qty.toLowerCase() : Number(qty), base: m[3]?.trim() ?? null };
  }

  /** "+1", "-1 min 2" → {delta, min}. */
  #parseDelta(arg) {
    const m = arg.match(/([+-]?\d+)(?:\s*min\s*(\d+))?/) ?? [];
    return { delta: Number(m[1] ?? 0), min: m[2] ? Number(m[2]) : null };
  }

  /** Ask for a short text. */
  async #ask(title, label, value = "") {
    const input = `<input type="text" name="value" value="${foundry.utils.escapeHTML(value ?? "")}" autofocus>`;
    return DialogV2.prompt({
      window: { title },
      content: `<div class="form-group"><label>${label}</label><div class="form-fields">${input}</div></div>`,
      ok: { label: "Confirm", callback: (event, button) => button.form.elements.value.value.trim() },
      rejectClose: false
    });
  }

  /** Flip the Doomcoin (shown in 3D when Dice So Nice is active). */
  async #flip() {
    const roll = await new Roll("1dc").evaluate();
    const face = roll.total === 1 ? "crest" : "skull";
    if ( game.dice3d ) await game.dice3d.showForRoll(roll, game.user, true);
    else foundry.audio.AudioHelper.play({ src: CONFIG.sounds.dice, volume: 0.6 }, true);
    return face;
  }

  /**
   * Find an item in the world's compendia by type and name. Generic entries such as "Missing X" or
   * "Fear of X" stand for any of their kind.
   * @param {string[]} types
   * @param {string} name
   * @returns {Promise<{doc: Item, generic: boolean}|null>}
   */
  async #findItem(types, name) {
    return catalog.findItem(types, name);
  }

  /**
   * Find a catalog entry by type and name (see the catalog helper).
   * @param {string[]} types
   * @param {string} name
   */
  static lookup(types, name) {
    return catalog.lookup(types, name);
  }

  /**
   * The tooltip of an item a path offers: its picture, name and description from the compendia.
   * @param {string[]} types
   * @param {string} name
   * @param {string} action     What clicking does.
   * @returns {string|null}     HTML, or null when the item is not in the compendia.
   */
  static itemTooltip(types, name, action) {
    if ( !name || (name === "?") ) return null;
    let found = catalog.lookup(types, name);
    if ( !found && types.includes("trait") ) found = catalog.lookup(["trait"], "Trades and Artforms");
    if ( !found ) return null;
    return catalog.entryTooltip(found.entry, name, action);
  }
  /**
   * Gain a trait or an ability. A character who already has it gains 2xp instead
   * (unless it is to be made defining, which then marks the one they have).
   */
  async #gainItem(state, type, name) {
    const actor = this.actor;
    const itemType = type === "ability" ? "ability" : "trait";
    const owned = actor.items.find(i => (i.type === itemType) && (i.name.toLowerCase() === name.toLowerCase()));
    if ( owned ) {
      if ( (type === "defining") && !owned.system.defining ) {
        await this.#makeDefining(owned);
        return true;
      }
      await actor.update({ "system.xp": Math.min(10, actor.system.xp + 2) });
      ui.notifications.info(`${actor.name} already has ${name}: they gain 2xp instead.`);
      return true;
    }
    let found = await this.#findItem(itemType === "ability" ? ["ability"] : ["trait"], name);
    if ( !found && (type === "trade") ) found = await this.#findItem(["trait"], "Trades and Artforms");
    let data;
    if ( found ) {
      data = found.doc.toObject();
      delete data._id;
      data.name = name;
      data._stats = { compendiumSource: found.doc.uuid };
    }
    else {
      data = { type: itemType, name, img: CONFIG.DOOMSONG.ITEM_ICONS[itemType] };
      ui.notifications.warn(`No ${itemType} named “${name}” was found in the compendia: a blank one was created.`);
    }
    if ( type === "defining" ) {
      for ( const t of actor.items.filter(i => (i.type === "trait") && i.system.defining) ) await t.update({ "system.defining": false });
      foundry.utils.setProperty(data, "system.defining", true);
    }
    const [item] = await actor.createEmbeddedDocuments("Item", [data]);
    if ( item ) state.created.push(item.id);
    return true;
  }

  /** Make a trait the defining one (a character has only one). */
  async #makeDefining(item) {
    const others = this.actor.items.filter(i => (i.type === "trait") && i.system.defining && (i !== item));
    for ( const t of others ) await t.update({ "system.defining": false });
    await item.update({ "system.defining": true });
  }

  /** Gain gear, from the compendia when it is there, renamed from a base item, or as plain gear. */
  async #gainGear(state, name, qty = 1, base = null, description = "") {
    const actor = this.actor;
    const types = ["gear", "weapon", "armour"];
    const owned = actor.items.find(i => types.includes(i.type) && (i.name === name) && !base);
    if ( owned && (owned.type === "gear") ) {
      await owned.update({ "system.quantity": owned.system.quantity + qty });
      return true;
    }
    const found = await this.#findItem(types, base ?? name);
    let data;
    if ( found && !found.generic ) {
      data = found.doc.toObject();
      delete data._id;
      data._stats = { compendiumSource: found.doc.uuid };
      if ( base ) {
        data.name = name;
        data.system.description = description + (data.system.description ?? "");
      }
      if ( data.type === "gear" ) data.system.quantity = qty;
    }
    else data = { type: "gear", name, img: CONFIG.DOOMSONG.ITEM_ICONS.gear, system: { quantity: qty, description } };
    const created = await actor.createEmbeddedDocuments("Item", Array.from({ length: data.type === "gear" ? 1 : qty }, () => data));
    state.created.push(...created.map(i => i.id));
    return true;
  }

  /** Tell the table the character has joined the Guild. */
  async #announce() {
    const data = await LifePathWizard.load();
    const state = this.state;
    const journey = (state?.visits ?? []).map(v => data.byId[v.path]?.name).filter(Boolean);
    const content = `<div class="ds-lp-card joined"><header><span class="blackletter">${this.actor.name}</span>`
      + `<em>has joined the Guild</em></header><p class="lp-journey">${journey.join(" › ")}</p></div>`;
    return ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor: this.actor }), content });
  }
}
