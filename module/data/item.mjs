const { fields } = foundry.data;

/** Shared fields: every item has a description. */
class DoomsongItemData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      description: new fields.HTMLField()
    };
  }

  /** Short line shown under the item name in lists and chat. */
  get summary() {
    return "";
  }
}

/** Fields for physical items carried in the gear grid. */
function physicalFields({ slots = 1 } = {}) {
  return {
    location: new fields.StringField({ required: true, initial: "stowed", choices: () => CONFIG.DOOMSONG.GEAR_LOCATIONS }),
    quantity: new fields.NumberField({ required: true, nullable: false, integer: true, min: 0, initial: 1 }),
    slots: new fields.NumberField({ required: true, nullable: false, integer: true, min: 0, max: 2, initial: slots })
  };
}

/* -------------------------------------------- */

export class WeaponData extends DoomsongItemData {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      ...physicalFields(),
      damageType: new fields.StringField({ required: true, initial: "none", choices: () => CONFIG.DOOMSONG.DAMAGE_TYPES }),
      properties: new fields.SetField(new fields.StringField({ choices: () => CONFIG.DOOMSONG.WEAPON_PROPERTIES })),
      /** Base usefulness of the weapon: +1 (helpful) unless the GM decides otherwise. */
      bonus: new fields.NumberField({ required: true, nullable: false, integer: true, min: -2, max: 2, initial: 1 }),
      material: new fields.StringField()
    };
  }

  has(prop) {
    return this.properties.has(prop);
  }

  /** Which strikes can this weapon make? */
  get strikes() {
    return {
      light: !this.has("heavy"),
      standard: true,
      heavy: !this.has("light")
    };
  }

  /**
   * The gear modifier this weapon gives to an attack made with a given strike.
   * Weapons are the exception to the ±2 cap: their bonuses stack.
   * @param {"light"|"standard"|"heavy"|null} strike
   * @param {object} [options]
   * @param {boolean} [options.atReach]   Attacking at the end of the weapon's reach.
   * @returns {{total: number, parts: {label: string, value: number}[]}}
   */
  attackModifier(strike, { atReach = false } = {}) {
    const parts = [];
    let base = this.bonus;
    if ( this.has("reach") ) base = atReach ? 2 : 0;
    if ( (strike === "heavy") && this.has("heavy") ) base = Math.max(base, 2);
    if ( (strike === "light") && this.has("light") ) base = Math.max(base, 2);
    parts.push({ label: this.parent?.name ?? "Weapon", value: base });
    for ( const p of this.properties ) {
      const mod = CONFIG.DOOMSONG.WEAPON_PROPERTIES[p]?.modifier;
      if ( mod ) parts.push({ label: CONFIG.DOOMSONG.WEAPON_PROPERTIES[p].label, value: mod });
    }
    return { total: parts.reduce((t, p) => t + p.value, 0), parts };
  }

  /** @override */
  get summary() {
    const cfg = CONFIG.DOOMSONG;
    const props = [...this.properties].map(p => cfg.WEAPON_PROPERTIES[p]?.label).filter(Boolean);
    return [cfg.DAMAGE_TYPES[this.damageType]?.label, ...props].filter(Boolean).join(", ");
  }
}

/* -------------------------------------------- */

export class ArmourData extends DoomsongItemData {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      ...physicalFields({ slots: 2 }),
      shield: new fields.BooleanField(),
      properties: new fields.SetField(new fields.StringField({ choices: () => CONFIG.DOOMSONG.ARMOUR_PROPERTIES })),
      /** Extra protection from profound materials or GM rulings. */
      bonus: new fields.NumberField({ required: true, nullable: false, integer: true, initial: 0 }),
      material: new fields.StringField()
    };
  }

  has(prop) {
    return this.properties.has(prop);
  }

  /** @override */
  prepareDerivedData() {
    if ( this.shield ) {
      this.protection = 0;
      return;
    }
    let p = CONFIG.DOOMSONG.BASE_PROTECTION + this.bonus;
    for ( const prop of this.properties ) p += CONFIG.DOOMSONG.ARMOUR_PROPERTIES[prop]?.protection ?? 0;
    this.protection = Math.max(0, p);
  }

  /** Protection against a given damage type. */
  protectionAgainst(damageType) {
    return this.protection + ((damageType === "slashing") && this.has("slashResistant") ? 1 : 0);
  }

  /** @override */
  get summary() {
    if ( this.shield ) return "Shield: +1 protection when blocking";
    const props = [...this.properties].map(p => CONFIG.DOOMSONG.ARMOUR_PROPERTIES[p]?.label).filter(Boolean);
    return [`Protection ${this.protection}`, ...props].join(", ");
  }
}

/* -------------------------------------------- */

export class GearData extends DoomsongItemData {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      ...physicalFields(),
      consumable: new fields.BooleanField()
    };
  }

  /** @override */
  get summary() {
    return this.consumable ? `Consumable ×${this.quantity}` : "";
  }
}

/* -------------------------------------------- */

export class TraitData extends DoomsongItemData {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      defining: new fields.BooleanField()
    };
  }

  /** @override */
  get summary() {
    return this.defining ? "Defining trait" : "";
  }
}

/* -------------------------------------------- */

export class AbilityData extends DoomsongItemData {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      level: new fields.NumberField({ required: true, nullable: false, integer: true, min: 0, initial: 1 }),
      maxLevel: new fields.NumberField({ required: true, nullable: true, integer: true, min: 1, initial: 3 }),
      source: new fields.StringField()
    };
  }

  /** @override */
  get summary() {
    return this.maxLevel ? `Level ${this.level} / ${this.maxLevel}` : `Level ${this.level}`;
  }
}

/* -------------------------------------------- */

export class ConditionData extends DoomsongItemData {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      kind: new fields.StringField({ required: true, initial: "condition", choices: () => CONFIG.DOOMSONG.CONDITION_KINDS }),
      location: new fields.StringField(),
      onTheMend: new fields.BooleanField(),
      mendDays: new fields.NumberField({ required: true, nullable: true, integer: true, min: 0, initial: null }),
      /**
       * A disease (kind "disease", see helpers/diseases.mjs): its stage, the days until the next check
       * to resist it, and what each stage does when reached and at each dawn.
       * Stage effects are objects: {condition}, {trait}, {maxToughness}, {roll, label}, {check}, {coin}, {death}, {text}.
       */
      disease: new fields.SchemaField({
        stage: new fields.NumberField({ required: true, integer: true, min: 0, initial: 1 }),
        nextCheck: new fields.NumberField({ required: true, nullable: true, integer: true, min: 0, initial: null }),
        resist: new fields.NumberField({ required: true, integer: true, min: 0, initial: 5 }),
        interval: new fields.StringField({ required: true, initial: "1d6" }),
        treatment: new fields.StringField(),
        onDeath: new fields.StringField(),
        stages: new fields.ArrayField(new fields.SchemaField({
          text: new fields.StringField(),
          reach: new fields.ArrayField(new fields.ObjectField()),
          dawn: new fields.ArrayField(new fields.ObjectField())
        }))
      })
    };
  }

  get isInjury() {
    return ["injury", "permanent"].includes(this.kind);
  }

  get isDisease() {
    return this.kind === "disease";
  }

  /** @override */
  get summary() {
    const parts = [CONFIG.DOOMSONG.CONDITION_KINDS[this.kind]?.label];
    if ( this.isDisease ) {
      const d = this.disease;
      parts.push(`Stage ${d.stage}${d.stages.length ? ` of ${d.stages.length}` : ""}`);
      const last = d.stages.length && (d.stage >= d.stages.length);
      if ( last ) parts.push("last stage");
      else if ( d.nextCheck !== null ) parts.push(d.nextCheck > 1 ? `resist in ${d.nextCheck} days` : "resist at dawn");
      return parts.filter(Boolean).join(", ");
    }
    if ( this.location ) parts.push(this.location);
    // A condition that wears off (such as Hexed, for D6 days) counts down like an injury On the Mend
    if ( this.onTheMend && !this.isInjury ) parts.push(this.mendDays ? `${this.mendDays} ${this.mendDays === 1 ? "day" : "days"} left` : "Ends at dawn");
    else if ( this.onTheMend ) parts.push(this.mendDays ? `On the Mend (${this.mendDays} days)` : "On the Mend");
    return parts.filter(Boolean).join(", ");
  }
}
