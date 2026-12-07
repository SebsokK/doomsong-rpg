const { fields } = foundry.data;

/** Where an action die currently is. */
export const DIE_STATUS = {
  pool: "In hand, not yet set",
  set: "Set on an act",
  spent: "Spent",
  discarded: "Discarded",
  ready: "Readied in front of the character",
  lost: "Lost until the end of combat"
};

/** Timers with a built-in outcome. */
export const TIMER_KINDS = {
  "": "Custom",
  broken: "Broken: unconscious",
  guts: "Guts: dies unless healed"
};

/**
 * Combat-wide state: the current phase of the round, the current act, and the "in X rounds" timers.
 */
export class CombatData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      phase: new fields.StringField({
        required: true, initial: "set", choices: () => Object.keys(CONFIG.DOOMSONG.COMBAT_PHASES)
      }),
      act: new fields.NumberField({ required: true, integer: true, min: 0, max: 6, initial: 0 }),
      // Effects that happen "in X rounds": each End of Round lowers X by 1, and those reaching 0 resolve
      timers: new fields.ArrayField(new fields.SchemaField({
        id: new fields.StringField({ required: true, blank: false }),
        label: new fields.StringField({ required: true, blank: false, initial: "Timer" }),
        text: new fields.StringField({ required: true, blank: true, initial: "" }),
        rounds: new fields.NumberField({ required: true, integer: true, min: 0, initial: 1 }),
        combatantId: new fields.StringField({ required: true, blank: true, initial: "" }),
        hidden: new fields.BooleanField(),
        kind: new fields.StringField({ required: true, blank: true, initial: "", choices: Object.keys(TIMER_KINDS) }),
        // Toughness of the combatant when a Guts timer started: gaining any cancels it
        baseline: new fields.NumberField({ integer: true, nullable: true, initial: null })
      })),
      // The last round whose End of Round effects were resolved, so they never resolve twice
      resolvedRound: new fields.NumberField({ required: true, integer: true, min: 0, initial: 0 })
    };
  }

  /** The acts of this round that still hold at least one set die. */
  get liveActs() {
    const acts = new Set();
    for ( const c of this.parent.combatants ) {
      if ( !c.system.isActive ) continue;
      for ( const d of c.system.dice ) if ( d.status === "set" ) acts.add(d.value);
    }
    return [...acts].sort((a, b) => a - b);
  }
}

/**
 * Per-combatant state: the action dice and the plans of the round.
 */
export class CombatantData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      dice: new fields.ArrayField(new fields.SchemaField({
        id: new fields.StringField({ required: true, blank: false }),
        value: new fields.NumberField({ integer: true, min: 1, max: 6, nullable: true, initial: null }),
        status: new fields.StringField({ required: true, initial: "pool", choices: Object.keys(DIE_STATUS) }),
        action: new fields.StringField({ required: true, blank: true, initial: "" }),
        note: new fields.StringField({ required: true, blank: true, initial: "" })
      })),
      confirmed: new fields.BooleanField(),
      retreat: new fields.StringField({ required: true, blank: true, initial: "", choices: ["", "retreated", "surrendered"] })
    };
  }

  /** Action dice gained at the start of a round, before lost and readied dice. */
  get baseDice() {
    return this.parent.actor?.system.actionDice ?? 1;
  }

  /** Is this combatant still taking part in the fight? */
  get isActive() {
    return !this.parent.isDefeated && !this.retreat;
  }

  /** Is this combatant on the players' side? */
  get isParty() {
    const c = this.parent;
    return (c.actor?.type === "character") || c.hasPlayerOwner;
  }

  get pool() { return this.dice.filter(d => d.status === "pool"); }

  get readied() { return this.dice.find(d => d.status === "ready") ?? null; }

  get lost() { return this.dice.filter(d => d.status === "lost"); }

  /** Dice set on, or spent in, an act. */
  inAct(act) {
    return this.dice.filter(d => (d.value === act) && ["set", "spent"].includes(d.status));
  }

  /** Does this combatant still have a die to resolve in this act? */
  actsIn(act) {
    return this.isActive && this.dice.some(d => (d.status === "set") && (d.value === act));
  }

  /**
   * The dice for a new round: lost and readied dice stay, the rest come back to hand.
   * @returns {object[]}
   */
  freshDice() {
    const kept = this.dice.filter(d => d.status === "lost");
    const readied = this.readied;
    if ( readied ) kept.push(readied);
    const count = Math.max(0, this.baseDice - kept.length);
    const fresh = Array.from({ length: count }, () => ({ id: foundry.utils.randomID(6), value: null, status: "pool", action: "", note: "" }));
    return [...kept.map(d => ({ ...d })), ...fresh];
  }
}
