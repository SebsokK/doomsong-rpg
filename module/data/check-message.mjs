import { SYSTEM_PATH } from "../config.mjs";
import { enrichChecks } from "../helpers/enrichers.mjs";

const { fields } = foundry.data;

const partField = () => new fields.ArrayField(new fields.SchemaField({
  label: new fields.StringField(),
  value: new fields.NumberField({ integer: true, initial: 0 })
}));

/**
 * The system data of a "check" chat message: everything needed to show and resolve a check,
 * including the Doomcoin flip that may follow it.
 */
export default class CheckMessageData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      actorUuid: new fields.StringField(),
      targetUuid: new fields.StringField(),
      kind: new fields.StringField({ required: true, initial: "standard" }),
      title: new fields.StringField(),
      subtitle: new fields.StringField(),
      difficulty: new fields.NumberField({ required: true, nullable: false, integer: true, initial: 5 }),
      difficultyParts: partField(),
      modifierParts: partField(),
      modifier: new fields.NumberField({ required: true, nullable: false, integer: true, initial: 0 }),
      mode: new fields.StringField({ required: true, initial: "standard" }),
      dice: new fields.ArrayField(new fields.NumberField({ integer: true })),
      kept: new fields.NumberField({ integer: true, nullable: true, initial: null }),
      auto: new fields.StringField({ blank: true, initial: "" }),
      npc: new fields.BooleanField(),
      attack: new fields.SchemaField({
        weapon: new fields.StringField(),
        damageType: new fields.StringField({ initial: "none" }),
        strike: new fields.StringField({ blank: true, initial: "" }),
        heavy: new fields.BooleanField(),
        unarmed: new fields.BooleanField(),
        blocked: new fields.BooleanField(),
        footingSpent: new fields.NumberField({ integer: true, initial: 0 }),
        piecemeal: new fields.NumberField({ integer: true, initial: 0 })
      }),
      coin: new fields.SchemaField({
        face: new fields.StringField({ blank: true, initial: "" }),
        flips: new fields.NumberField({ integer: true, initial: 0 }),
        userId: new fields.StringField(),
        name: new fields.StringField(),
        forced: new fields.BooleanField(),
        time: new fields.NumberField({ initial: 0 })
      }),
      applied: new fields.ArrayField(new fields.StringField()),
      /** A hex being resisted (p. 166): a failed [corruption] check offers the Hexed condition. */
      hex: new fields.SchemaField({
        effect: new fields.StringField(),
        crafter: new fields.StringField(),
        item: new fields.StringField()
      }),
      /**
       * A disease (see helpers/diseases.mjs): failing the check gives a disease or condition (gain),
       * or worsens the disease being resisted (item: its UUID).
       */
      disease: new fields.SchemaField({
        gain: new fields.StringField(),
        item: new fields.StringField()
      })
    };
  }

  /* -------------------------------------------- */
  /*  Derived resolution                          */
  /* -------------------------------------------- */

  get config() {
    return CONFIG.DOOMSONG.CHECKS[this.kind] ?? CONFIG.DOOMSONG.CHECKS.standard;
  }

  get isAttack() {
    return this.kind === "attack";
  }

  /** The total of the kept die and modifiers (or the modifier alone for automatic results). */
  get total() {
    return (this.kept ?? 0) + this.modifier;
  }

  /** The Doomcoin must be flipped for daunting and trivial checks. */
  get mustFlip() {
    return !!this.auto;
  }

  /** The ladder of steps of this check's effect table, worst to best. */
  get ladder() {
    if ( !this.isAttack ) return CONFIG.DOOMSONG.RESULT_STEPS;
    return ["critFail", "under", "equal", "over1", "over2", "over3", "over4", "over5", "over6", "crit"];
  }

  /** Index of the result in the ladder before the Doomcoin. */
  get baseIndex() {
    const ladder = this.ladder;
    let key;
    if ( this.auto === "daunting" ) key = "under";
    else if ( this.auto === "trivial" ) key = "over";
    else if ( this.total < this.difficulty ) key = "under";
    else if ( this.total === this.difficulty ) key = "equal";
    else key = "over";
    if ( (key === "over") && this.isAttack ) {
      const cap = this.attack.heavy ? 6 : CONFIG.DOOMSONG.HEAVY_DAMAGE_CAP;
      const over = Math.clamp(this.total - this.difficulty, 1, cap);
      key = `over${over}`;
    }
    return ladder.indexOf(key);
  }

  /** How many steps the Doomcoin moves the result. */
  get coinShift() {
    if ( this.coin.face === "skull" ) return -1;
    if ( this.coin.face === "crest" ) return Math.max(1, this.attack.piecemeal || 0);
    return 0;
  }

  /** Index of the final result in the ladder. */
  get resultIndex() {
    return Math.clamp(this.baseIndex + this.coinShift, 0, this.ladder.length - 1);
  }

  /** Key of the final result: one of RESULT_STEPS, or overN for attacks. */
  get result() {
    return this.ladder[this.resultIndex];
  }

  /** The broad result row (critFail/under/equal/over/crit) of the final result. */
  get row() {
    return this.result.startsWith("over") ? "over" : this.result;
  }

  /** For an attack that deals damage: how many over (1-6), else 0. */
  get over() {
    return this.result.startsWith("over") ? Number(this.result.slice(4)) : 0;
  }

  /** The effect of the final result. */
  get effect() {
    return this.config.effects[this.row];
  }

  /** The additional damage-type effect of an attack, if any. */
  get damageEffect() {
    const n = this.over;
    if ( !n ) return null;
    return CONFIG.DOOMSONG.DAMAGE_EFFECTS[this.attack.damageType]?.[n - 1] ?? null;
  }

  /* -------------------------------------------- */
  /*  Documents                                   */
  /* -------------------------------------------- */

  get actor() {
    return this.actorUuid ? foundry.utils.fromUuidSync(this.actorUuid) : null;
  }

  get target() {
    return this.targetUuid ? foundry.utils.fromUuidSync(this.targetUuid) : null;
  }

  /* -------------------------------------------- */
  /*  Rendering                                   */
  /* -------------------------------------------- */

  /**
   * Render the whole message, replacing the core chat message template.
   * @param {object} options
   * @returns {Promise<HTMLElement>}
   */
  async renderHTML({ canDelete, canClose = false } = {}) {
    const context = await this._prepareContext({ canDelete, canClose });
    const html = await foundry.applications.handlebars.renderTemplate(`${SYSTEM_PATH}/templates/chat/check-card.hbs`, context);
    return foundry.utils.parseHTML(html);
  }

  /** Build the template context for the card. */
  async _prepareContext({ canDelete, canClose }) {
    const message = this.parent;
    const cfg = CONFIG.DOOMSONG;
    const actor = this.actor;
    const target = this.target;
    const doomcoin = doomsong.doomcoin;

    // Dice faces: which die was kept and which discarded
    const keptIndex = this.dice.indexOf(this.kept);
    const dice = this.dice.map((value, i) => ({ value, img: cfg.ASSETS.die(value), kept: i === keptIndex }));

    // Effect table rows, with the result highlighted and the alternative coin outcomes marked
    const rows = await this.#prepareRows();

    // Doomcoin state and permissions
    const coin = {
      ...this.coin,
      flipped: !!this.coin.face,
      img: this.coin.face ? cfg.ASSETS[this.coin.face] : cfg.ASSETS.crest,
      just: this.coin.time && ((Date.now() - this.coin.time) < 4000),
      mandatory: this.mustFlip && !this.coin.face,
      ...doomcoin.permissions(message)
    };

    const isPrivate = !message.isContentVisible;
    return {
      message,
      system: this,
      cfg,
      user: game.user,
      author: message.author,
      alias: message.alias,
      speakerImg: actor?.img ?? message.author?.avatar,
      canDelete, canClose,
      isPrivate,
      isWhisper: message.whisper.length > 0,
      whisperTo: message.whisper.map(u => game.users.get(u)?.name).filterJoin(", "),
      timestamp: foundry.utils.timeSince(message.timestamp),
      checkLabel: this.config.label,
      icon: this.config.icon,
      title: this.title || this.config.label,
      subtitle: this.subtitle,
      mode: cfg.ROLL_MODES[this.mode],
      dice,
      total: this.auto ? null : this.total,
      auto: this.auto,
      autoLabel: { daunting: "Daunting", trivial: "Trivial" }[this.auto],
      rows,
      result: this.result,
      resultLabel: this.#resultLabel(),
      coin,
      target: target ? { name: target.name, img: target.img } : null,
      attack: this.isAttack ? {
        ...this.attack,
        damageLabel: cfg.DAMAGE_TYPES[this.attack.damageType]?.label,
        capped: !this.attack.heavy && ((this.total - this.difficulty) > cfg.HEAVY_DAMAGE_CAP) && !this.auto
      } : null,
      consequences: await this.#prepareConsequences()
    };
  }

  /** Short label of the final result. */
  #resultLabel() {
    const r = this.result;
    if ( r.startsWith("over") ) {
      const n = this.over;
      const extra = this.damageEffect?.label;
      return `${n === 6 ? "6+" : n} Over${extra ? ` — ${extra}` : ""}`;
    }
    return this.config.effects[r]?.label ?? r;
  }

  /** Rows of the effect table for the card. */
  async #prepareRows() {
    const cfg = CONFIG.DOOMSONG;
    const effects = this.config.effects;
    const row = this.row;
    const base = this.ladder[this.baseIndex];
    const baseRow = base.startsWith("over") ? "over" : base;
    const idx = cfg.RESULT_STEPS.indexOf(baseRow);
    const rows = [];
    for ( const [i, key] of cfg.RESULT_STEPS.entries() ) {
      const e = effects[key];
      let text = e.text;
      // For attacks, append the damage-type effect to the "over" row
      if ( (key === "over") && this.isAttack && (row === "over") && this.damageEffect ) {
        text = `${text}<br><b>${this.over === 6 ? "6+" : this.over} over — ${this.damageEffect.label}.</b> ${this.damageEffect.text}`;
      }
      rows.push({
        key,
        label: cfg.RESULT_LABELS[key],
        icon: key === "critFail" ? cfg.ASSETS.skull : key === "crit" ? cfg.ASSETS.crest : null,
        name: e.label,
        text: await enrichChecks(text),
        hit: key === row,
        reachable: !this.coin.face && (Math.abs(i - idx) === 1),
        dim: key !== row
      });
    }
    return rows;
  }

  /**
   * Buttons offering to apply the mechanical consequences of the result.
   * Only shown to users able to modify the affected actors (or the GM).
   */
  async #prepareConsequences() {
    if ( this.kind === "endure" ) return this.#endureConsequences();
    if ( this.hex?.effect ) return this.#hexConsequences();
    if ( this.disease?.gain || this.disease?.item ) return this.#diseaseConsequences();
    if ( !this.isAttack ) return [];
    const actor = this.actor;
    const target = this.target;
    const list = [];
    const row = this.row;
    const add = (id, label, doc) => {
      if ( !doc ) return;
      if ( !(game.user.isGM || doc.isOwner) ) return;
      list.push({ id, label, done: this.applied.includes(id), who: doc.name });
    };
    if ( row === "under" ) {
      add("attackerFooting", "Lower footing by 1 (min. 1)", actor);
      if ( this.attack.unarmed ) add("attackerToughness", "Lose 1 toughness (unarmed)", actor);
    }
    if ( row === "equal" ) {
      add("attackerFooting", "Lower footing by 1 (min. 1)", actor);
      add("targetToughness1", "Target loses 1 toughness", target);
    }
    if ( row === "over" ) {
      const extra = this.#extraDamage();
      add("targetDamage", `Target loses ${1 + extra.toughness} toughness${extra.footing ? `, ${extra.footing} footing` : ""}`, target);
      if ( (this.coin.face === "crest") && (this.attack.damageType === "none") ) add("targetCrest", "Crest: target loses 1 more toughness", target);
      // Timers need the GM (the combat is theirs) and a fight in progress
      const timer = this.#timerEffect();
      if ( timer && game.user.isGM && this.#combatantOf(target) ) add(timer.id, timer.label, target);
    }
    return list;
  }

  /**
   * [endure] (p. 102): the character gains Starving or Exhausted, or worsens the one they already have.
   * One choice per check.
   */
  #endureConsequences() {
    const actor = this.actor;
    const row = this.row;
    if ( !actor || (row === "crit") || !(game.user.isGM || actor.isOwner) ) return [];
    const { starving, exhausted } = CONFIG.DOOMSONG.DOWNTIME_CONDITIONS;
    const [chosen, outcome] = (this.applied.find(id => id.startsWith("endure")) ?? "").split("|");
    return [["endureStarving", starving], ["endureExhausted", exhausted]].map(([id, name]) => {
      if ( chosen === id ) {
        const label = { gain: `Gained ${name}`, max: `${name}: lost 1 max toughness`, toughness: `${name}: lost 1 toughness` }[outcome] ?? name;
        return { id, label, done: true, who: actor.name };
      }
      const has = actor.hasCondition(name);
      let label = `Gain ${name}`;
      if ( has ) label = {
        critFail: `${name}: lose 1 max toughness, then resist death`,
        under: `${name}: lose 1 max toughness`,
        equal: `${name}: lose 1 toughness`,
        over: `Already ${name}`
      }[row];
      return { id, label, done: false, disabled: !!chosen || (has && row === "over"), who: actor.name };
    });
  }

  /**
   * Apply the Starving or Exhausted consequence of an [endure].
   * @returns {Promise<"gain"|"max"|"toughness"|null>}  What happened.
   */
  async #applyEndure(name) {
    const actor = this.actor;
    if ( !actor ) return null;
    if ( !actor.hasCondition(name) ) return (await actor.addCondition(name)) ? "gain" : null;
    const row = this.row;
    if ( (row === "critFail") || (row === "under") ) {
      await actor.loseMaxToughness(1);
      if ( row === "critFail" ) doomsong.rollCheck({ actor, kind: "death" });
      return "max";
    }
    if ( row === "equal" ) {
      await actor.modifyResource("toughness", -1);
      return "toughness";
    }
    return null;
  }

  /** A hex not resisted: the Hexed condition, for D6 days. */
  #hexConsequences() {
    const actor = this.actor;
    if ( !actor || !["critFail", "under"].includes(this.row) || !(game.user.isGM || actor.isOwner) ) return [];
    const done = this.applied.find(id => id.startsWith("hex|"));
    const days = done?.split("|")[1];
    return [{
      id: "hex", done: !!done, who: actor.name,
      label: done ? `Hexed for ${days} ${days === "1" ? "day" : "days"}` : `Hexed for D6 days${this.row === "critFail" ? " (rolled twice, the worse)" : ""}`
    }];
  }

  /** Apply the Hexed condition: the crafter's effect, counting down at each dawn. */
  async #applyHex() {
    const actor = this.actor;
    if ( !actor ) return null;
    const roll = await new Roll(this.row === "critFail" ? "2d6kh" : "1d6").evaluate();
    if ( game.dice3d ) await game.dice3d.showForRoll(roll, game.user, true);
    const days = roll.total;
    const esc = foundry.utils.escapeHTML;
    const { findItem, itemData } = await import("../helpers/catalog.mjs");
    const name = CONFIG.DOOMSONG.HERESY.hexed;
    const found = await findItem(["condition"], name);
    const base = found && !found.generic ? itemData(found.doc) : { type: "condition", name, img: CONFIG.DOOMSONG.ITEM_ICONS.condition, system: {} };
    const source = [this.hex.crafter && `woven by ${this.hex.crafter}`, this.hex.item && `into ${this.hex.item}`].filter(Boolean).join(", ");
    base.system = {
      ...base.system, kind: "condition", onTheMend: true, mendDays: days,
      description: `<p><b>Hex${source ? ` (${esc(source)})` : ""}:</b> ${esc(this.hex.effect)}</p>${base.system?.description ?? ""}`
    };
    await actor.createEmbeddedDocuments("Item", [base]);
    return days;
  }

  /**
   * A disease not resisted: caught (at Stage 1), or worse by a stage (Lord Have Mercy Upon Us, p. 42).
   * Only failures (critical failure, under) give it.
   */
  #diseaseConsequences() {
    const actor = this.actor;
    if ( !actor || !["critFail", "under"].includes(this.row) || !(game.user.isGM || actor.isOwner) ) return [];
    const done = this.applied.find(id => id.startsWith("disease|"));
    const said = done?.split("|").slice(1).join("|");
    if ( this.disease.item ) {
      const item = foundry.utils.fromUuidSync(this.disease.item, { strict: false });
      if ( !item && !done ) return [];
      const d = item?.system.disease;
      const last = d && d.stages.length && (d.stage >= d.stages.length);
      return [{
        id: "disease", done: !!done, disabled: !done && !!last, who: actor.name,
        label: said || (last ? `${item.name}: already at its last stage` : `${item.name} worsens to Stage ${d.stage + 1}`)
      }];
    }
    const has = actor.hasCondition(this.disease.gain);
    return [{
      id: "disease", done: !!done, disabled: !done && !!has, who: actor.name,
      label: said || (has ? `Already has ${this.disease.gain}` : `Catch ${this.disease.gain}`)
    }];
  }

  /** Apply a disease consequence; returns what to show on the button afterwards. */
  async #applyDisease() {
    const actor = this.actor;
    if ( !actor ) return null;
    const diseases = await import("../helpers/diseases.mjs");
    if ( this.disease.item ) {
      const item = foundry.utils.fromUuidSync(this.disease.item, { strict: false });
      if ( !item ) return null;
      const stage = await diseases.worsen(item);
      return stage ? `${item.name}: now Stage ${stage}` : null;
    }
    const result = await diseases.contract(actor, this.disease.gain);
    if ( !result ) return null;
    return result.days ? `Caught ${this.disease.gain} (resist in ${result.days} ${result.days === 1 ? "day" : "days"})` : `Gained ${this.disease.gain}`;
  }

  /** A damage effect that starts an "in D6 rounds" timer on the target. */
  #timerEffect() {
    const label = this.damageEffect?.label;
    if ( label === "Broken" ) return { id: "timerBroken", kind: "broken", label: "If they survive: unconscious for D6 rounds" };
    if ( label === "Guts" ) return { id: "timerGuts", kind: "guts", label: "If they survive: dies in D6 rounds unless healed" };
    return null;
  }

  /** The target's combatant in a fight that has begun. */
  #combatantOf(actor) {
    if ( !actor ) return null;
    const combats = [game.combats.viewed, ...game.combats.contents].filter(c => c?.started);
    for ( const combat of combats ) {
      const c = combat.combatants.find(c => c.actor === actor);
      if ( c ) return c;
    }
    return null;
  }

  /** Roll D6 and start the timer of a Broken or Guts result. */
  async #startTimer() {
    const target = this.target;
    const effect = this.#timerEffect();
    const combatant = this.#combatantOf(target);
    if ( !effect || !combatant ) return false;
    const roll = await new Roll("1d6").evaluate();
    if ( game.dice3d ) await game.dice3d.showForRoll(roll, game.user, true);
    const rounds = roll.total;
    if ( effect.kind === "broken" ) {
      await target.update({ "system.footing.value": 0 });
      await target.toggleStatusEffect("unconscious", { active: true });
      await combatant.combat.addTimer({ kind: "broken", combatantId: combatant.id, rounds,
        label: `${target.name} unconscious`, text: "Broken: they lie senseless, with no footing." });
    }
    else {
      await combatant.combat.addTimer({ kind: "guts", combatantId: combatant.id, rounds, baseline: target.system.toughness.value,
        label: `${target.name} bleeds out`, text: "Guts: they die unless they gain at least +1 toughness." });
    }
    ui.notifications.info(`${target.name}: ${rounds} ${rounds === 1 ? "round" : "rounds"} (D6).`);
    return true;
  }

  /** Simple numeric parts of damage-type effects that can be applied automatically. */
  #extraDamage() {
    const n = this.over;
    const type = this.attack.damageType;
    const target = this.target;
    const out = { toughness: 0, footing: 0 };
    if ( type === "piercing" ) {
      if ( n === 1 ) out.toughness = 1;
      if ( n === 2 ) { out.toughness = 1; out.footing = 2; }
      if ( n === 5 ) out.toughness = 1;
    }
    if ( type === "bludgeoning" ) {
      if ( n === 1 ) {
        if ( target?.system.prone ) out.toughness = 2;
        else out.footing = 2;
      }
      if ( n === 2 ) out.toughness = 1;
    }
    return out;
  }

  /**
   * Apply one of the consequences offered on the card.
   * @param {string} id
   */
  async applyConsequence(id) {
    const actor = this.actor;
    const target = this.target;
    switch ( id ) {
      case "attackerFooting":
        await actor?.modifyResource("footing", -1, { min: 1 });
        break;
      case "attackerToughness":
        await actor?.modifyResource("toughness", -1);
        break;
      case "targetToughness1":
        await target?.modifyResource("toughness", -1);
        break;
      case "targetDamage": {
        const extra = this.#extraDamage();
        await target?.modifyResource("toughness", -(1 + extra.toughness));
        if ( extra.footing ) await target?.modifyResource("footing", -extra.footing);
        break;
      }
      case "targetCrest":
        await target?.modifyResource("toughness", -1);
        break;
      case "timerBroken":
      case "timerGuts":
        if ( !(await this.#startTimer()) ) return;
        break;
      case "endureStarving":
      case "endureExhausted":
      {
        if ( this.applied.some(a => a.startsWith("endure")) ) return;
        const outcome = await this.#applyEndure(CONFIG.DOOMSONG.DOWNTIME_CONDITIONS[id === "endureStarving" ? "starving" : "exhausted"]);
        if ( !outcome ) return;
        return this.parent.update({ "system.applied": [...this.applied, `${id}|${outcome}`] });
      }
      case "hex": {
        if ( this.applied.some(a => a.startsWith("hex|")) ) return;
        const days = await this.#applyHex();
        if ( !days ) return;
        return this.parent.update({ "system.applied": [...this.applied, `hex|${days}`] });
      }
      case "disease": {
        if ( this.applied.some(a => a.startsWith("disease|")) ) return;
        const said = await this.#applyDisease();
        if ( !said ) return;
        return this.parent.update({ "system.applied": [...this.applied, `disease|${said}`] });
      }
      default: return;
    }
    await this.parent.update({ "system.applied": [...this.applied, id] });
  }
}
