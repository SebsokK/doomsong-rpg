const { fields } = foundry.data;

/** A {value, max} resource such as toughness or footing. */
function resourceField(initial, { maxCap = null } = {}) {
  return new fields.SchemaField({
    value: new fields.NumberField({ required: true, nullable: false, integer: true, min: 0, initial }),
    max: new fields.NumberField({ required: true, nullable: false, integer: true, min: 0, max: maxCap ?? undefined, initial })
  });
}

/**
 * A condition on a campaign tracker's entry (see module/campaign/trackers.mjs): met while the entry is in a final
 * state (`done: true`, "cleansed") or while it is not (`done: false`). No tracker: always met.
 */
function whenField() {
  return new fields.SchemaField({
    tracker: new fields.StringField(),
    entry: new fields.StringField(),
    done: new fields.BooleanField({ initial: false })
  }, { required: false, nullable: true, initial: null });
}

/** Is a tracker condition met? Unknown trackers or entries count as met, so nothing is ever lost. */
export function whenMet(when) {
  if ( !when?.tracker ) return true;
  return globalThis.doomsong?.trackers?.whenMet?.(when) ?? true;
}

/**
 * Shared behaviour for every Doomsong actor.
 */
class DoomsongActorData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      toughness: resourceField(4),
      footing: resourceField(4),
      notes: new fields.HTMLField()
    };
  }

  /** Is this actor prone (no footing)? */
  get prone() {
    return this.footing.value <= 0;
  }

  /** Is this actor unconscious (no toughness)? */
  get unconscious() {
    return this.toughness.value <= 0;
  }

  /** Number of action dice this actor gains at the start of a combat round. */
  get actionDice() {
    return 1;
  }

  /** Data made available to inline rolls and enrichers. */
  getRollData() {
    return {
      toughness: this.toughness.value,
      footing: this.footing.value,
      protection: this.protection ?? 0
    };
  }

  /** Clamp resources so value never silently exceeds what the sheet can show. */
  prepareDerivedData() {
    this.toughness.value = Math.min(this.toughness.value, this.toughness.max);
  }
}

/* -------------------------------------------- */

/**
 * Player characters.
 */
export class CharacterData extends DoomsongActorData {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      protectionBonus: new fields.NumberField({ required: true, nullable: false, integer: true, initial: 0 }),
      details: new fields.SchemaField({
        birthName: new fields.StringField(),
        player: new fields.StringField(),
        heresy: new fields.StringField(),
        vow: new fields.StringField(),
        goal: new fields.StringField()
      }),
      xp: new fields.NumberField({ required: true, nullable: false, integer: true, min: 0, max: 10, initial: 0 }),
      /** Max toughness lost by failing to [endure], regained by eating a ration or resting (p. 102). */
      endureLoss: new fields.NumberField({ required: true, nullable: false, integer: true, min: 0, initial: 0 }),
      dawn: new fields.SchemaField({
        resistedDeath: new fields.BooleanField(),
        holdOut: new fields.BooleanField(),
        healed: new fields.BooleanField()
      }),
      /** A wycce's bond with their Traitor God (p. 166). */
      wycce: new fields.SchemaField({
        /** The id of the familiar's actor. */
        familiar: new fields.StringField(),
        /** The familiar has sunk into the wycce's skin as a tattoo (Familiar level 3). */
        tattoo: new fields.BooleanField(),
        /** The god's counter, such as Rot's. */
        counter: new fields.NumberField({ required: true, nullable: false, integer: true, min: 0, initial: 0 }),
        /** The vow was broken: the Avowed trait is lost until the wycce atones. */
        vowBroken: new fields.BooleanField(),
        /** An empowerment waiting for the next dawn (the id of the god's option). */
        dawn: new fields.StringField(),
        /** What the god asks the wycce to keep written down (a quarry, a maker's mark), by key. */
        marks: new fields.ObjectField()
      }),
      biography: new fields.HTMLField()
    };
  }

  /** @override */
  get actionDice() {
    return CONFIG.DOOMSONG.ACTION_DICE.character;
  }

  /** Characters are never "larger than their target" by default. */
  get large() {
    return false;
  }

  /** @override */
  prepareDerivedData() {
    super.prepareDerivedData();
    const items = this.parent.items;
    const worn = items.filter(i => (i.type === "armour") && !i.system.shield && (i.system.location === "ready"));
    const best = worn.reduce((b, a) => (a.system.protection > (b?.system.protection ?? -Infinity) ? a : b), null);
    this.armour = best ?? null;
    this.protection = Math.max(0, (best?.system.protection ?? 0) + this.protectionBonus);
    this.shieldItem = items.find(i => (i.type === "armour") && i.system.shield && (i.system.location === "ready")) ?? null;
    this.canBlock = !!this.shieldItem;
    this.definingTrait = items.find(i => (i.type === "trait") && i.system.defining) ?? null;
  }
}

/* -------------------------------------------- */

/**
 * A guild (Doomsong p. 14): its purpose and hierarchy, its members (recruits and characters, living or not),
 * the gear stored at the Guildhall (its embedded items) and in steady supply, and the contract every member signs.
 * Campaign books add their own features through extensions: `extensions` lists those this guild uses,
 * and `extensionData` holds their data, keyed by extension id.
 */
export class GuildData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      purpose: new fields.StringField(),
      hierarchy: new fields.StringField(),
      members: new fields.ArrayField(new fields.SchemaField({
        actor: new fields.StringField(),
        name: new fields.StringField(),
        role: new fields.StringField(),
        traits: new fields.StringField(),
        status: new fields.StringField({ required: true, blank: false, initial: "active", choices: () => CONFIG.DOOMSONG.GUILD.statuses })
      })),
      supply: new fields.ArrayField(new fields.StringField({ blank: false })),
      contract: new fields.HTMLField(),
      signatures: new fields.ArrayField(new fields.SchemaField({
        actor: new fields.StringField(),
        name: new fields.StringField({ required: true, blank: false, initial: "Unknown" }),
        literate: new fields.BooleanField(),
        time: new fields.NumberField({ integer: true, nullable: true, initial: null })
      })),
      notes: new fields.HTMLField(),
      extensions: new fields.SetField(new fields.StringField({ blank: false })),
      extensionData: new fields.ObjectField(),
      // The Guildhall (see guild/guildhall.mjs): facilities built, by id, with their site and the day they were finished
      facilities: new fields.ArrayField(new fields.SchemaField({
        id: new fields.StringField({ required: true, blank: false }),
        site: new fields.StringField(),
        day: new fields.NumberField({ integer: true, nullable: true, initial: null })
      })),
      // The construction under way: its facility, site, and first and last days (absolute days of the calendar)
      construction: new fields.SchemaField({
        facility: new fields.StringField(),
        site: new fields.StringField(),
        weeks: new fields.NumberField({ integer: true, nullable: true, initial: null }),
        start: new fields.NumberField({ integer: true, nullable: true, initial: null }),
        end: new fields.NumberField({ integer: true, nullable: true, initial: null })
      }),
      // Guild Roles, by office id: {holder (actor uuid), npc (a name), abilities {name: level}, tasks {id: count}, lists {key: [names]}}
      offices: new fields.ObjectField()
    };
  }

  /** Has the Guildhall this facility? */
  hasFacility(id) {
    return this.facilities.some(f => f.id === id);
  }

  /** Guilds have no statistics. */
  getRollData() {
    return {};
  }

  /** The members' actors that still exist, by member index. */
  memberActors() {
    return this.members.map(m => (m.actor ? foundry.utils.fromUuidSync(m.actor, { strict: false }) : null));
  }

  /** The characters who are active members. */
  get activeCharacters() {
    return this.memberActors().filter((a, i) => a?.type === "character" && this.members[i].status === "active");
  }

  /** Has this actor signed the contract? */
  hasSigned(actor) {
    return this.signatures.some(s => s.actor === actor.uuid);
  }
}

/* -------------------------------------------- */

/**
 * Non-player characters, described by a statblock.
 */
export class NpcData extends DoomsongActorData {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      protection: new fields.NumberField({ required: true, nullable: false, integer: true, min: 0, initial: 0 }),
      major: new fields.BooleanField(),
      large: new fields.BooleanField(),
      shield: new fields.BooleanField(),
      traits: new fields.ArrayField(new fields.SchemaField({
        name: new fields.StringField({ required: true, blank: false, initial: "Trait" }),
        defining: new fields.BooleanField()
      })),
      abilities: new fields.ArrayField(new fields.SchemaField({
        name: new fields.StringField({ required: true, blank: false, initial: "Ability" }),
        text: new fields.HTMLField()
      })),
      moves: new fields.ArrayField(new fields.SchemaField({
        act: new fields.NumberField({ required: true, nullable: false, integer: true, min: 1, max: 6, initial: 1 }),
        name: new fields.StringField({ required: true, blank: false, initial: "Action" }),
        text: new fields.HTMLField(),
        /** Only usable while a campaign tracker's entry is (or is not) done: Father Plague's totem columns. */
        when: whenField()
      })),
      /** Dice gained on top of the usual ones while a tracker condition holds ("three dice until the Last Meal is cleansed"). */
      extraDice: new fields.ArrayField(new fields.SchemaField({
        count: new fields.NumberField({ required: true, nullable: false, integer: true, initial: 1 }),
        when: whenField()
      })),
      description: new fields.HTMLField(),
      /** For a familiar: the id of its wycce's actor. */
      master: new fields.StringField()
    };
  }

  /** @override */
  get actionDice() {
    const base = this.major ? CONFIG.DOOMSONG.ACTION_DICE.major : CONFIG.DOOMSONG.ACTION_DICE.npc;
    const extra = this.extraDice.reduce((n, d) => n + (whenMet(d.when) ? d.count : 0), 0);
    return Math.max(1, base + extra);
  }

  /** Moves grouped by act, for the statblock and the Act Board; `active` is false when its tracker condition fails. */
  get movesByAct() {
    const acts = Object.fromEntries(CONFIG.DOOMSONG.ACTS.map(a => [a, []]));
    this.moves.forEach((m, index) => acts[m.act]?.push({ ...m, index, active: whenMet(m.when) }));
    return acts;
  }

  /** Is a move usable now (its tracker condition, if any, holds)? */
  isMoveActive(move) {
    return whenMet(move?.when);
  }

  /** Does anything in this statblock follow a campaign tracker? */
  get followsTrackers() {
    return this.moves.some(m => m.when?.tracker) || this.extraDice.some(d => d.when?.tracker);
  }

  /** @override */
  prepareDerivedData() {
    super.prepareDerivedData();
    this.canBlock = this.shield;
    this.definingTrait = this.traits.find(t => t.defining) ?? null;
  }
}
