import { SYSTEM_PATH } from "../config.mjs";
import { autoResult, performCheck } from "../dice/check.mjs";
import { askUser, responsibleUser } from "../helpers/queries.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * Steps 1 and 2 of a check: difficulty and modifiers, then the choice of roll (hasty, standard, focused)
 * or, for a character's attack, of strike (light, standard, heavy).
 */
export default class CheckDialog extends HandlebarsApplicationMixin(ApplicationV2) {

  /**
   * @param {object} options
   * @param {Actor} [options.actor]             The actor making the check.
   * @param {string} [options.kind]             Key of CONFIG.DOOMSONG.CHECKS.
   * @param {number} [options.difficulty]       Fixed difficulty.
   * @param {number} [options.fixedModifier]    Fixed modifier (replaces the four categories).
   * @param {string} [options.mode]             Preferred roll mode.
   * @param {Item} [options.weapon]             Weapon for an attack.
   * @param {string} [options.strike]           Preferred strike for an attack (light, standard, heavy).
   * @param {Actor} [options.target]            Target of an attack, impair or heal.
   * @param {string} [options.title]            Card title override.
   * @param {object} [options.extra]            More check data for the card (see performCheck).
   */
  constructor({ actor, kind, difficulty, fixedModifier, mode, weapon, strike, target, title, resolve, extra, ...options } = {}) {
    super(options);
    this.extra = extra ?? {};
    const o = { difficulty, fixedModifier, mode, weapon, strike, target, title };
    this.actor = actor ?? null;
    this.kind = (kind && (kind in CONFIG.DOOMSONG.CHECKS)) ? kind : "standard";
    this.#resolve = resolve ?? null;
    const cfg = CONFIG.DOOMSONG.CHECKS[this.kind];
    const initialTarget = o.target ?? CheckDialog.#currentTarget(this.actor);
    const weapons = this.weapons;
    this.setup = {
      difficulty: o.difficulty ?? cfg.difficulty ?? CONFIG.DOOMSONG.DEFAULT_DIFFICULTY,
      fixedDifficulty: o.difficulty !== undefined,
      fixedModifier: o.fixedModifier ?? null,
      mods: { traits: 0, gear: 0, conditions: 0, allies: 0 },
      mode: o.mode ?? (this.kind === "attack" ? "standard" : (game.combat?.started ? "standard" : "focused")),
      targetUuid: initialTarget?.uuid ?? "",
      weaponId: o.weapon?.id ?? weapons.find(w => w.system.location === "ready")?.id ?? weapons[0]?.id ?? "",
      strike: o.strike ?? "standard",
      atReach: false,
      footingSpent: 0,
      blocked: false,
      defenseAsked: false,
      heavy: false,
      messageMode: game.settings.get("core", "messageMode"),
      title: o.title ?? ""
    };
    if ( this.usesTargetDifficulty && initialTarget && !this.setup.fixedDifficulty ) this.setup.difficulty = null;
    else if ( cfg.targetDifficulty && initialTarget && !this.setup.fixedDifficulty ) {
      this.setup.difficulty = cfg.targetDifficulty(initialTarget) ?? this.setup.difficulty;
    }
  }

  /**
   * The effect tables a standard check can use instead of the generic one: the example effects some content
   * adds to CONFIG.DOOMSONG.CHECKS (flagged `example`).
   * @returns {{key: string, label: string}[]}
   */
  get effectTables() {
    if ( (this.kind !== "standard") && !CONFIG.DOOMSONG.CHECKS[this.kind]?.example ) return [];
    const examples = Object.entries(CONFIG.DOOMSONG.CHECKS)
      .filter(([, cfg]) => cfg.example)
      .map(([key, cfg]) => ({ key, label: cfg.label }))
      .sort((a, b) => a.label.localeCompare(b.label));
    return examples.length ? [{ key: "standard", label: "Generic effects" }, ...examples] : [];
  }

  static DEFAULT_OPTIONS = {
    classes: ["doomsong", "check-dialog"],
    tag: "form",
    window: { title: "Check", icon: "fa-solid fa-dice-d6", resizable: false },
    position: { width: 480, height: "auto" },
    actions: {
      stepDifficulty: CheckDialog.#onStepDifficulty,
      setModifier: CheckDialog.#onSetModifier,
      setFooting: CheckDialog.#onSetFooting,
      toggleBlock: CheckDialog.#onToggleBlock,
      toggleReach: CheckDialog.#onToggleReach,
      toggleHeavy: CheckDialog.#onToggleHeavy,
      askDefense: CheckDialog.#onAskDefense,
      roll: CheckDialog.#onRoll,
      clearFixed: CheckDialog.#onClearFixed
    },
    form: { handler: CheckDialog.#onChangeForm, submitOnChange: true, closeOnSubmit: false }
  };

  static PARTS = {
    body: { template: `${SYSTEM_PATH}/templates/apps/check-dialog.hbs` }
  };

  /** Resolve function of the prompt() promise. */
  #resolve;

  /** The message created by this dialog, if any. */
  #message = null;

  /**
   * Open the dialog and wait for the resulting chat message (or null if closed).
   * @param {object} options
   * @returns {Promise<ChatMessage|null>}
   */
  static prompt(options = {}) {
    return new Promise(resolve => {
      const app = new this({ ...options, resolve });
      app.render({ force: true });
    });
  }

  /** The user's single target, if it is a token with an actor. */
  static #currentTarget(actor) {
    const targets = [...game.user.targets].filter(t => t.actor && (t.actor !== actor));
    return targets.length === 1 ? targets[0].actor : null;
  }

  /* -------------------------------------------- */
  /*  Properties                                  */
  /* -------------------------------------------- */

  get title() {
    const cfg = CONFIG.DOOMSONG.CHECKS[this.kind];
    return this.actor ? `${cfg.label}: ${this.actor.name}` : cfg.label;
  }

  get target() {
    return this.setup.targetUuid ? foundry.utils.fromUuidSync(this.setup.targetUuid) : null;
  }

  get weapons() {
    return this.actor?.items.filter(i => i.type === "weapon") ?? [];
  }

  get weapon() {
    return this.actor?.items.get(this.setup.weaponId) ?? null;
  }

  /** Attack and impair difficulties come from the defender. */
  get usesTargetDifficulty() {
    return ["attack", "impair"].includes(this.kind);
  }

  /** A character's attack picks a strike rather than a roll mode. */
  get usesStrikes() {
    return (this.kind === "attack") && (this.actor?.type === "character");
  }

  /** Difficulty and the parts it is made of. */
  get difficulty() {
    const s = this.setup;
    const target = this.target;
    if ( !this.usesTargetDifficulty || s.fixedDifficulty || !target ) {
      return { value: s.difficulty ?? CONFIG.DOOMSONG.DEFAULT_DIFFICULTY, parts: [] };
    }
    const parts = [];
    const sys = target.system;
    parts.push({ label: "Toughness", value: sys.toughness.value });
    let prot = sys.protection ?? 0;
    const damageType = this.weapon?.system.damageType;
    if ( (target.type === "character") && sys.armour && (damageType === "slashing") ) {
      prot = Math.max(0, sys.armour.system.protectionAgainst("slashing") + sys.protectionBonus);
    }
    parts.push({ label: prot !== (sys.protection ?? 0) ? "Protection (slash-resistant)" : "Protection", value: prot });
    if ( s.footingSpent ) parts.push({ label: "Footing spent", value: s.footingSpent });
    if ( s.blocked && (this.kind === "attack") ) parts.push({ label: "Shield block", value: 1 });
    const adjust = (s.difficulty ?? 0);
    if ( adjust ) parts.push({ label: "Adjustment", value: adjust });
    return { value: parts.reduce((t, p) => t + p.value, 0), parts };
  }

  /** Weapon modifier for a strike (attacks only). */
  weaponModifier(strike) {
    if ( this.kind !== "attack" ) return null;
    const weapon = this.weapon;
    if ( !weapon ) return { total: 0, parts: [{ label: "Unarmed", value: 0 }] };
    return weapon.system.attackModifier(strike, { atReach: this.setup.atReach });
  }

  /** Total modifier and its parts, for a given strike. */
  modifier(strike = this.setup.strike) {
    const s = this.setup;
    if ( s.fixedModifier !== null ) return { value: s.fixedModifier, parts: [{ label: "Fixed", value: s.fixedModifier }] };
    const parts = [];
    for ( const [key, cat] of Object.entries(CONFIG.DOOMSONG.MODIFIER_CATEGORIES) ) {
      if ( s.mods[key] ) parts.push({ label: cat.label, value: s.mods[key] });
    }
    const wm = this.weaponModifier(strike);
    if ( wm ) parts.push(...wm.parts.filter(p => p.value));
    return { value: parts.reduce((t, p) => t + p.value, 0), parts };
  }

  /* -------------------------------------------- */
  /*  Rendering                                   */
  /* -------------------------------------------- */

  /** @override */
  async _prepareContext(options) {
    const cfg = CONFIG.DOOMSONG;
    const s = this.setup;
    const check = cfg.CHECKS[this.kind];
    const target = this.target;
    const difficulty = this.difficulty;
    const modifier = this.modifier();
    const auto = autoResult(difficulty.value, modifier.value, this.kind);
    const isNpc = this.actor?.type === "npc";

    // Modifier grid
    const columns = [-2, -1, 0, 1, 2, 3, ...(isNpc ? [4] : [])];
    const categories = Object.entries(cfg.MODIFIER_CATEGORIES).map(([key, cat]) => {
      const max = key === "traits" ? (isNpc ? 4 : cat.perfectDefining) : cat.max;
      return {
        key, label: cat.label,
        options: columns.map(v => ({
          value: v,
          label: v > 0 ? `+${v}` : v === 0 ? "0" : `−${Math.abs(v)}`,
          active: s.mods[key] === v,
          available: (v >= cat.min) && (v <= max)
        }))
      };
    });

    // Reference chips: the actor's traits and conditions
    const traits = [];
    const conditions = [];
    if ( this.actor?.type === "character" ) {
      for ( const i of this.actor.items ) {
        if ( i.type === "trait" ) traits.push({ name: i.name, defining: i.system.defining });
        if ( i.type === "condition" ) conditions.push({ name: i.name, injury: i.system.isInjury });
      }
    }
    else if ( isNpc ) this.actor.system.traits.forEach(t => traits.push({ name: t.name, defining: t.defining }));

    // Roll buttons: strikes for a character's attack, else the three roll modes
    let buttons;
    if ( this.usesStrikes ) {
      const strikes = this.weapon?.system.strikes ?? { light: true, standard: true, heavy: true };
      buttons = [
        { id: "light", label: "Light Strike", hint: "Hasty: 2D6, lowest", dice: [3, 3], die: 3 },
        { id: "standard", label: "Standard Strike", hint: "Standard: 1D6", dice: [4], die: 4 },
        { id: "heavy", label: "Heavy Strike", hint: "Focused: 2D6, highest", dice: [5, 5], die: 5 }
      ].map(b => {
        const m = this.modifier(b.id).value;
        return {
          ...b,
          disabled: !strikes[b.id],
          preferred: s.strike === b.id,
          modifier: m >= 0 ? `+${m}` : `${m}`,
          imgs: b.dice.map(() => cfg.ASSETS.die(b.die))
        };
      });
    }
    else {
      buttons = Object.entries(cfg.ROLL_MODES).map(([id, m]) => ({
        id, label: m.label, hint: m.hint,
        preferred: s.mode === id,
        imgs: (id === "standard" ? [4] : id === "hasty" ? [1, 6] : [6, 1]).map(n => cfg.ASSETS.die(n))
      }));
    }

    // Defense (attack/impair against a target)
    let defense = null;
    if ( this.usesTargetDifficulty && target && !s.fixedDifficulty ) {
      const max = target.system.footing.value;
      defense = {
        target: { name: target.name, img: target.img },
        footing: Array.from({ length: Math.max(max, s.footingSpent) }, (_, i) => ({ n: i + 1, spent: i < s.footingSpent })),
        canBlock: (this.kind === "attack") && !!target.system.canBlock,
        blocked: s.blocked,
        asked: s.defenseAsked,
        canAsk: !!responsibleUser(target) && !responsibleUser(target).isSelf
      };
    }

    const weapon = this.weapon;
    return {
      cfg,
      check,
      kind: this.kind,
      effectTables: this.effectTables.map(t => ({ ...t, selected: t.key === this.kind })),
      actor: this.actor ? { name: this.actor.name, img: this.actor.img } : null,
      target: target ? { name: target.name, img: target.img } : null,
      difficulty,
      fixedDifficulty: s.fixedDifficulty,
      showStepper: !this.usesTargetDifficulty || s.fixedDifficulty || !target,
      adjustment: s.difficulty ?? 0,
      notes: check.difficultyNotes,
      fixedModifier: s.fixedModifier,
      categories,
      traits, conditions,
      modifier,
      modifierLabel: modifier.value >= 0 ? `+${modifier.value}` : `${modifier.value}`,
      auto,
      buttons,
      usesStrikes: this.usesStrikes,
      isAttack: this.kind === "attack",
      weapons: this.weapons.map(w => ({ id: w.id, name: w.name, selected: w.id === s.weaponId, summary: w.system.summary })),
      weapon: weapon ? { name: weapon.name, img: weapon.img, summary: weapon.system.summary, reach: weapon.system.has("reach") } : null,
      atReach: s.atReach,
      heavy: s.heavy,
      defense,
      messageModes: Object.entries(CONFIG.ChatMessage.modes).map(([id, m]) => ({ id, label: game.i18n.localize(m.label), selected: id === s.messageMode }))
    };
  }

  /* -------------------------------------------- */
  /*  Actions                                     */
  /* -------------------------------------------- */

  static #onChangeForm(event, form, formData) {
    const data = formData.object;
    if ( ("kind" in data) && (data.kind !== this.kind) && this.effectTables.some(t => t.key === data.kind) ) {
      this.kind = data.kind;
      if ( this.window?.title ) this.window.title.textContent = this.title;
    }
    if ( "weaponId" in data ) {
      this.setup.weaponId = data.weaponId;
      const strikes = this.weapon?.system.strikes;
      if ( strikes && !strikes[this.setup.strike] ) this.setup.strike = "standard";
    }
    if ( "messageMode" in data ) this.setup.messageMode = data.messageMode;
    this.render();
  }

  static #onStepDifficulty(event, target) {
    const step = Number(target.dataset.step);
    const current = this.setup.difficulty ?? 0;
    this.setup.difficulty = this.usesTargetDifficulty && this.target && !this.setup.fixedDifficulty
      ? current + step
      : Math.max(0, current + step);
    this.render();
  }

  static #onSetModifier(event, target) {
    const { category, value } = target.dataset;
    this.setup.mods[category] = Number(value);
    this.render();
  }

  static #onSetFooting(event, target) {
    const n = Number(target.dataset.n);
    this.setup.footingSpent = this.setup.footingSpent === n ? n - 1 : n;
    this.render();
  }

  static #onToggleBlock() {
    this.setup.blocked = !this.setup.blocked;
    this.render();
  }

  static #onToggleReach() {
    this.setup.atReach = !this.setup.atReach;
    this.render();
  }

  static #onToggleHeavy() {
    this.setup.heavy = !this.setup.heavy;
    this.render();
  }

  static #onClearFixed() {
    this.setup.fixedModifier = null;
    this.render();
  }

  /** Ask the defender's player how much footing they spend. */
  static async #onAskDefense() {
    await this.#askDefense();
    this.render();
  }

  async #askDefense() {
    const target = this.target;
    const user = responsibleUser(target);
    if ( !target || !user ) return;
    this.element.classList.add("waiting");
    try {
      const answer = await askUser(user, "defend", {
        attackerUuid: this.actor?.uuid ?? "",
        targetUuid: target.uuid,
        kind: this.kind,
        weapon: this.weapon?.name ?? "",
        strike: this.usesStrikes ? this.setup.strike : ""
      });
      if ( answer ) {
        this.setup.footingSpent = answer.footing ?? 0;
        this.setup.blocked = !!answer.block;
      }
      this.setup.defenseAsked = true;
    }
    catch(err) {
      ui.notifications.warn(`No answer from ${user.name}: the defense is decided here.`);
      this.setup.defenseAsked = true;
    }
    finally {
      this.element?.classList.remove("waiting");
    }
  }

  static async #onRoll(event, button) {
    const s = this.setup;
    const id = button.dataset.id;
    let mode = id;
    let strike = "";
    if ( this.usesStrikes ) {
      strike = id;
      s.strike = id;
      mode = { light: "hasty", standard: "standard", heavy: "focused" }[id];
    }

    // Ask the defender first, if a player other than us controls them.
    const target = this.target;
    if ( this.usesTargetDifficulty && target && !s.fixedDifficulty && !s.defenseAsked ) {
      const user = responsibleUser(target);
      if ( user && !user.isSelf && (target.system.footing.value > 0) ) {
        await this.#askDefense();
        // The defender's own client spent the footing; nothing else to deduct.
        s.footingDeducted = true;
      }
    }

    const difficulty = this.difficulty;
    const modifier = this.modifier(strike || s.strike);
    const weapon = this.weapon;
    const cfg = CONFIG.DOOMSONG.CHECKS[this.kind];

    // Spend the defender's footing if it was decided here.
    if ( target && s.footingSpent && !s.footingDeducted && (target.isOwner || game.user.isGM) ) {
      await target.modifyResource("footing", -s.footingSpent);
    }

    let title = s.title;
    let subtitle = "";
    const attack = {};
    if ( this.kind === "attack" ) {
      const strikeLabel = { light: "Light Strike", standard: "Standard Strike", heavy: "Heavy Strike" }[strike];
      title ||= strikeLabel ?? cfg.label;
      subtitle = weapon ? weapon.name : (this.actor?.type === "character" ? "Unarmed" : "");
      Object.assign(attack, {
        weapon: weapon?.name ?? "",
        damageType: weapon?.system.damageType ?? "none",
        strike,
        heavy: (strike === "heavy") || s.heavy || !!this.actor?.system.large,
        unarmed: !weapon || weapon.system.has("unarmed"),
        blocked: s.blocked,
        footingSpent: s.footingSpent,
        piecemeal: (target?.type === "character") && target.system.armour?.system.has("piecemeal")
          ? target.system.armour.system.protection : 0
      });
    }

    this.#message = await performCheck({
      actor: this.actor,
      kind: this.kind,
      title, subtitle,
      difficulty: difficulty.value,
      difficultyParts: difficulty.parts,
      modifier: modifier.value,
      modifierParts: modifier.parts,
      mode,
      target,
      attack,
      messageMode: s.messageMode,
      extra: this.extra
    });
    await this.close();
  }

  /** @override */
  _onClose(options) {
    super._onClose(options);
    this.#resolve?.(this.#message);
  }
}
