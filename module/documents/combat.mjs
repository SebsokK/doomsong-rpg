/**
 * Doomsong combat: rounds made of phases (Round Begins → Set Dice → Acts 1-6 → Retreat → End of Round).
 * Core turns and initiative are not used; the state lives in `system.phase` and `system.act`,
 * and each combatant's action dice in `combatant.system.dice`.
 */
export class DoomsongCombat extends Combat {

  get phase() { return this.system.phase; }

  get act() { return this.system.act; }

  /** Combatants in board order: the party first, then foes, by name. */
  get boardCombatants() {
    return this.combatants.contents.sort((a, b) => {
      const pa = a.system.isParty ? 0 : 1;
      const pb = b.system.isParty ? 0 : 1;
      return (pa - pb) || a.name.localeCompare(b.name);
    });
  }

  /** Combatants with a die left to resolve in the current act. */
  get actingNow() {
    if ( (this.phase !== "acts") || !this.act ) return [];
    return this.boardCombatants.filter(c => c.system.actsIn(this.act));
  }

  /* -------------------------------------------- */
  /*  Round flow                                  */
  /* -------------------------------------------- */

  /** @inheritDoc */
  async startCombat() {
    // Start of combat: everyone at max footing, surprised characters lose half (rounded up)
    const updates = [];
    for ( const c of this.combatants ) {
      const actor = c.actor;
      if ( !actor?.system.footing ) continue;
      const max = actor.system.footing.max;
      const value = actor.statuses.has("surprised") ? max - Math.ceil(max / 2) : max;
      updates.push(actor.update({ "system.footing.value": value }));
    }
    await Promise.all(updates);
    return super.startCombat();
  }

  /**
   * Round Begins: dice come back to hand, plans are cleared, then players set their dice.
   * Runs on the active GM after the round changes.
   * @override
   */
  async _onStartRound(context) {
    await super._onStartRound(context);
    const updates = this.combatants.map(c => ({ _id: c.id, "system.dice": c.system.freshDice(), "system.confirmed": false }));
    await this.updateEmbeddedDocuments("Combatant", updates);
    await this.update({ "system.phase": "set", "system.act": 0 });
  }

  /**
   * The round changed without going through the End of Round phase (e.g. "next round" from the tracker):
   * still apply its effects.
   * @override
   */
  async _onEndRound(context) {
    await super._onEndRound(context);
    if ( context.round > 0 ) {
      await this.#trimFooting();
      await this.#resolveTimers(context.round);
    }
  }

  /** End of Round: footing above its max drops back down. */
  async #trimFooting() {
    const updates = [];
    for ( const c of this.combatants ) {
      const f = c.actor?.system.footing;
      if ( f && (f.value > f.max) ) updates.push(c.actor.update({ "system.footing.value": f.max }));
    }
    return Promise.all(updates);
  }

  /** Move to the next phase or act of the round. GM only. */
  async advance() {
    if ( !game.user.isGM ) return this;
    if ( !this.started ) return this.startCombat();
    const live = this.system.liveActs;
    switch ( this.phase ) {
      case "begin":
      case "set": {
        const first = live[0];
        return this.#goto(first ? "acts" : "retreat", first ?? 0);
      }
      case "acts": {
        const next = live.find(a => a > this.act);
        return this.#goto(next ? "acts" : "retreat", next ?? 0);
      }
      case "retreat":
        await this.#trimFooting();
        await this.#resolveTimers(this.round);
        return this.#goto("end", 0);
      case "end":
        return this.nextRound();
    }
    return this;
  }

  /** Step back to the previous phase or act. GM only; dice are left as they are. */
  async retreatPhase() {
    if ( !game.user.isGM || !this.started ) return this;
    const actsWithDice = new Set();
    for ( const c of this.combatants ) {
      for ( const d of c.system.dice ) if ( ["set", "spent"].includes(d.status) && d.value ) actsWithDice.add(d.value);
    }
    const acts = [...actsWithDice].sort((a, b) => a - b);
    switch ( this.phase ) {
      case "acts": {
        const prev = acts.filter(a => a < this.act).at(-1);
        return this.#goto(prev ? "acts" : "set", prev ?? 0);
      }
      case "retreat": {
        const last = acts.at(-1);
        return this.#goto(last ? "acts" : "set", last ?? 0);
      }
      case "end": return this.#goto("retreat", 0);
    }
    return this;
  }

  /** Jump straight to an act. GM only. */
  async gotoAct(act) {
    if ( !game.user.isGM ) return this;
    return this.#goto("acts", act);
  }

  async #goto(phase, act) {
    return this.update({ "system.phase": phase, "system.act": act });
  }

  /**
   * Set every foe die still in hand to a random face.
   * The rules allow rolling foe dice instead of choosing their acts.
   */
  async rollFoeDice() {
    if ( !game.user.isGM ) return;
    const updates = [];
    for ( const c of this.combatants ) {
      if ( c.system.isParty || !c.system.pool.length ) continue;
      const dice = c.system.dice.map(d => (d.status !== "pool") ? d
        : { ...d, value: Math.ceil(CONFIG.Dice.randomUniform() * 6), status: "set" });
      updates.push({ _id: c.id, "system.dice": dice });
    }
    if ( updates.length ) await this.updateEmbeddedDocuments("Combatant", updates);
  }

  /* -------------------------------------------- */
  /*  Timers ("in X rounds")                      */
  /* -------------------------------------------- */

  /** Timers the current user may see, soonest first. */
  get visibleTimers() {
    return this.system.timers.filter(t => game.user.isGM || !t.hidden).sort((a, b) => a.rounds - b.rounds);
  }

  /**
   * Start a timer. GM only.
   * @param {object} data
   * @param {string} data.label           What happens, e.g. "Reinforcements arrive".
   * @param {number} [data.rounds=1]      In how many rounds: 1 resolves at the end of this round.
   * @param {string} [data.text]          Details, shown in the tooltip and the chat card.
   * @param {string} [data.combatantId]   The combatant it concerns, if any.
   * @param {boolean} [data.hidden]       Kept from the players.
   * @param {string} [data.kind]          A timer with a built-in outcome (TIMER_KINDS).
   * @param {number} [data.baseline]      For Guts: the toughness to beat.
   */
  async addTimer({ label, rounds = 1, text = "", combatantId = "", hidden = false, kind = "", baseline = null } = {}) {
    if ( !game.user.isGM ) return null;
    const timer = { id: foundry.utils.randomID(8), label: label || "Timer", rounds: Math.max(1, Number(rounds) || 1),
      text, combatantId, hidden, kind, baseline };
    await this.update({ "system.timers": [...this.system.timers, timer] });
    return timer;
  }

  /** Change a timer. GM only. */
  async updateTimer(id, changes) {
    if ( !game.user.isGM ) return;
    const timers = this.system.timers.map(t => (t.id === id) ? { ...t, ...changes } : t);
    return this.update({ "system.timers": timers });
  }

  /** Remove a timer. GM only. */
  async removeTimer(id) {
    if ( !game.user.isGM ) return;
    return this.update({ "system.timers": this.system.timers.filter(t => t.id !== id) });
  }

  /** Resolve a timer straight away. GM only. */
  async resolveTimerNow(id) {
    const timer = this.system.timers.find(t => t.id === id);
    if ( !timer || !game.user.isGM ) return;
    await this.removeTimer(id);
    return this.#announceTimers([timer]);
  }

  /**
   * End of Round: effects "in 1 round" resolve now, the others come 1 round closer. Once per round.
   * @param {number} round    The round that ends.
   */
  async #resolveTimers(round) {
    if ( this.system.resolvedRound >= round ) return;
    const due = [];
    const kept = [];
    for ( const t of this.system.timers ) {
      const rounds = t.rounds - 1;
      if ( rounds <= 0 ) due.push({ ...t, rounds: 0 });
      else kept.push({ ...t, rounds });
    }
    await this.update({ "system.timers": kept, "system.resolvedRound": round });
    if ( due.length ) await this.#announceTimers(due, `End of Round ${round}`);
  }

  /** Apply the built-in outcomes of timers that run out, and tell the table. */
  async #announceTimers(timers, caption = `Round ${this.round}`) {
    const lines = { public: [], secret: [] };
    for ( const t of timers ) {
      const combatant = this.combatants.get(t.combatantId);
      const actor = combatant?.actor;
      let text = t.text;
      if ( (t.kind === "broken") && actor ) {
        await actor.toggleStatusEffect("unconscious", { active: false });
        text = `${actor.name} comes round, with no footing.`;
      }
      else if ( (t.kind === "guts") && actor ) {
        text = `${actor.name} did not regain toughness in time and dies.`;
        await actor.toggleStatusEffect("dead", { active: true, overlay: true });
        await combatant.update({ defeated: true });
      }
      const esc = foundry.utils.escapeHTML;
      const who = (combatant && !t.label.includes(combatant.name)) ? ` <em>(${esc(combatant.name)})</em>` : "";
      const html = `<li><b>${esc(t.label)}</b>${who}${text ? ` — ${esc(text)}` : ""}</li>`;
      lines[t.hidden ? "secret" : "public"].push(html);
    }
    const card = items => `<div class="doomsong ds-timer-card"><header><i class="fa-solid fa-hourglass-end"></i>`
      + `<span class="blackletter">Time is up</span><small>${caption}</small></header><ul>${items.join("")}</ul></div>`;
    const speaker = { alias: "End of Round" };
    if ( lines.public.length ) await ChatMessage.implementation.create({ speaker, content: card(lines.public) });
    if ( lines.secret.length ) {
      await ChatMessage.implementation.create({ speaker, content: card(lines.secret), whisper: ChatMessage.implementation.getWhisperRecipients("GM") });
    }
  }

  /**
   * Guts: "they will die in D6 rounds unless they gain at least +1 toughness".
   * Called when an actor's toughness changes; a gain clears its Guts timers.
   * @param {Actor} actor
   */
  async checkGutsTimers(actor) {
    if ( !game.user.isActiveGM ) return;
    const toughness = actor.system.toughness?.value;
    const saved = this.system.timers.filter(t => (t.kind === "guts") && (t.baseline !== null)
      && (this.combatants.get(t.combatantId)?.actor === actor) && (toughness > t.baseline));
    if ( !saved.length ) return;
    const ids = new Set(saved.map(t => t.id));
    await this.update({ "system.timers": this.system.timers.filter(t => !ids.has(t.id)) });
    await ChatMessage.implementation.create({
      speaker: ChatMessage.implementation.getSpeaker({ actor }),
      content: `<div class="doomsong ds-timer-card saved"><header><i class="fa-solid fa-heart-pulse"></i>`
        + `<span class="blackletter">Saved</span></header><ul><li>${foundry.utils.escapeHTML(actor.name)} regains toughness: the Guts wound will not kill them.</li></ul></div>`
    });
  }

  /* -------------------------------------------- */
  /*  Events                                      */
  /* -------------------------------------------- */

  /** @inheritDoc */
  _onUpdate(changed, options, userId) {
    super._onUpdate(changed, options, userId);
    const sys = changed.system ?? {};
    if ( ("phase" in sys) || ("act" in sys) || ("round" in changed) ) {
      doomsong.combat?.onPhaseChange(this, changed);
    }
    doomsong.combat?.refresh(this);
  }

  /** @inheritDoc */
  _onUpdateDescendantDocuments(...args) {
    super._onUpdateDescendantDocuments(...args);
    doomsong.combat?.refresh(this);
  }

  /** @inheritDoc */
  _onCreateDescendantDocuments(parent, collection, documents, data, options, userId) {
    super._onCreateDescendantDocuments(parent, collection, documents, data, options, userId);
    // A combatant joining mid-round gets its dice straight away
    if ( (collection === "combatants") && game.user.isActiveGM && this.started ) {
      const updates = documents.filter(c => !c.system.dice.length).map(c => ({ _id: c.id, "system.dice": c.system.freshDice() }));
      if ( updates.length ) this.updateEmbeddedDocuments("Combatant", updates);
    }
    doomsong.combat?.refresh(this);
  }

  /** @inheritDoc */
  _onDeleteDescendantDocuments(...args) {
    super._onDeleteDescendantDocuments(...args);
    doomsong.combat?.refresh(this);
  }

  /** @inheritDoc */
  _onDelete(options, userId) {
    super._onDelete(options, userId);
    doomsong.combat?.refresh(this, { deleted: true });
  }
}

/* -------------------------------------------- */

/**
 * A combatant and its action dice.
 */
export class DoomsongCombatant extends Combatant {

  /**
   * Change some of this combatant's dice.
   * @param {(die: object) => object|null} fn     Returns the new die data, or null to keep it unchanged.
   */
  async editDice(fn) {
    const dice = this.system.dice.map(d => fn({ ...d }) ?? d);
    return this.update({ "system.dice": dice });
  }

  /** Set a die on an act (or back in hand with act = null). */
  async setDie(id, act) {
    return this.editDice(d => (d.id !== id) ? null
      : { ...d, value: act ?? null, status: act ? "set" : "pool", action: "", note: "" });
  }

  /** Mark a die spent (or discarded, readied, lost, restored). */
  async markDie(id, status, { action = "", note = "" } = {}) {
    const updates = this.system.dice.map(d => {
      if ( d.id === id ) {
        const die = { ...d, status, action, note };
        if ( status === "pool" ) die.value = null;
        if ( (status === "set") && !die.value ) die.status = "pool";
        return die;
      }
      // Only one readied die at a time: an older one is discarded
      if ( (status === "ready") && (d.status === "ready") ) return { ...d, status: "discarded" };
      return d;
    });
    return this.update({ "system.dice": updates });
  }

  /** Give this combatant one more die in hand. */
  async addDie() {
    const die = { id: foundry.utils.randomID(6), value: null, status: "pool", action: "", note: "" };
    return this.update({ "system.dice": [...this.system.dice, die] });
  }

  /** Remove a die entirely. */
  async removeDie(id) {
    return this.update({ "system.dice": this.system.dice.filter(d => d.id !== id) });
  }
}
