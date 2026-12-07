/**
 * Static rules data for the Doomsong system.
 * Effect texts are short paraphrases meant as table reminders; the rulebook is the reference.
 */

export const SYSTEM_ID = "doomsong-rpg";
export const SYSTEM_PATH = `systems/${SYSTEM_ID}`;

const P = SYSTEM_PATH;

/** The five rows of every effect table, worst to best. */
export const RESULT_STEPS = ["critFail", "under", "equal", "over", "crit"];

export const RESULT_LABELS = {
  critFail: "Critical Fail",
  under: "Under",
  equal: "Equal",
  over: "Over",
  crit: "Critical"
};

/** The way a check is rolled. */
export const ROLL_MODES = {
  hasty: { label: "Hasty", formula: "2d6kl", hint: "2D6, keep lowest" },
  standard: { label: "Standard", formula: "1d6", hint: "1D6" },
  focused: { label: "Focused", formula: "2d6kh", hint: "2D6, keep highest" }
};

/** The four modifier categories of step 2. */
export const MODIFIER_CATEGORIES = {
  traits: { label: "Traits", min: -2, max: 2, perfectDefining: 3 },
  gear: { label: "Gear", min: -2, max: 2 },
  conditions: { label: "Conditions", min: -2, max: 2 },
  allies: { label: "Allies", min: -2, max: 2 }
};

export const DEFAULT_DIFFICULTY = 5;

/* -------------------------------------------- */
/*  Checks and effect tables                    */
/* -------------------------------------------- */

/**
 * Every check kind. `difficulty` is the default difficulty (null when set by the source),
 * `difficultyNotes` lists the adjustments the GM may apply, `effects` is the effect table.
 */
export const CHECKS = {
  standard: {
    label: "Check",
    icon: "fa-solid fa-dice-d6",
    difficulty: 5,
    difficultyNotes: ["Raise or lower by 2 for each notable factor.", "Opposed: +2 if the opponent has a useful trait (−2 if a hindering one)."],
    effects: {
      critFail: { label: "Critical Fail", text: "You fail in a catastrophic way." },
      under: { label: "Fail With Cost", text: "You fail and incur some cost in doing so." },
      equal: { label: "Success With Cost", text: "You succeed, but at some cost." },
      over: { label: "Success", text: "You succeed at your goal." },
      crit: { label: "Critical Success", text: "You succeed and gain an extra advantage." }
    }
  },
  attack: {
    label: "Attack",
    icon: "fa-solid fa-swords",
    difficulty: null,
    difficultyNotes: ["Defender's toughness + protection.", "+1 per footing spent to dodge or block, +1 more when blocking with a shield."],
    effects: {
      critFail: { label: "Fumble", text: "Something goes wrong: lose or break your weapon, drop to D6 arrows, give your foe an opportunity action, harm an unintended target, or fall prone with no footing." },
      under: { label: "Off Balance", text: "Lower your own footing by 1 (minimum 1). If you attacked unarmed, lose 1 toughness." },
      equal: { label: "Graze", text: "Lower your own footing by 1 (minimum 1). The target loses 1 toughness." },
      over: { label: "Damage", text: "The target loses 1 toughness, plus the effect of the damage type for how far over you rolled." },
      crit: { label: "Critical", text: "The target is defeated or killed in a manner of the attacker's choosing." }
    }
  },
  corruption: {
    label: "Corruption",
    icon: "fa-solid fa-biohazard",
    difficulty: null,
    difficultyNotes: ["Always set by the source of the corruption."],
    effects: {
      critFail: { label: "Critical", text: "You suffer from the corruption; dice rolled to resolve it are rolled twice, taking the worse." },
      under: { label: "Failure", text: "You suffer from the corruption." },
      equal: { label: "Imbalance", text: "No ill effects, but gain the Furious, Exhausted, Bleeding or Uneasy condition." },
      over: { label: "Shrug it Off", text: "You suffer no ill effects from the corruption." },
      crit: { label: "Immunity", text: "You are immune to this specific corruption for D6 days." }
    }
  },
  death: {
    label: "Death",
    icon: "fa-solid fa-skull",
    difficulty: 3,
    difficultyNotes: ["+2 if already resisted death since dawn.", "+1 until dawn after a Hold Out."],
    effects: {
      critFail: { label: "Death", text: "You die instantly." },
      under: { label: "Dying", text: "Lose all toughness and fall unconscious. At dawn, flip the Doomcoin: crest, gain 1 toughness; skull, you die." },
      equal: { label: "Hold Out", text: "If you have two action dice, lose one. Resisting death is 1 harder until dawn." },
      over: { label: "Not Today", text: "If you have two action dice, lose one." },
      crit: { label: "Heroic Effort", text: "If you have one action die, gain an action die." }
    }
  },
  fear: {
    label: "Fear",
    icon: "fa-solid fa-ghost",
    difficulty: null,
    difficultyNotes: ["Always set by the source of the fear."],
    effects: {
      critFail: { label: "Flight", text: "In combat, [retreat] immediately. With a related fear, flee until demonstrably safe; otherwise gain the Fear of X trait." },
      under: { label: "Freeze", text: "In combat, discard your remaining action dice (or gain none next round). Outside combat, gain Uneasy (or resolve Flight if already Uneasy)." },
      equal: { label: "Fight", text: "In combat, gain 1 footing. Otherwise you are unaffected." },
      over: { label: "Emboldened", text: "This source of fear cannot frighten you until dawn." },
      crit: { label: "Unshakeable", text: "Spend 3 XP to remove a related Fear of X trait, or never be frightened by this source again." }
    }
  },
  heal: {
    label: "Heal",
    icon: "fa-solid fa-hand-holding-medical",
    difficulty: 5,
    difficultyNotes: ["+2 if the patient was already healed since dawn.", "+2 if the patient has more than half their max toughness.", "The patient loses all footing and goes prone first."],
    effects: {
      critFail: { label: "Error in Judgement", text: "Your patient loses 1 toughness; at 0 toughness they must resist [death]." },
      under: { label: "Imbalanced Humours", text: "Your patient gains the Furious, Exhausted, Bleeding or Uneasy condition." },
      equal: { label: "Excess", text: "Your patient gains D6 toughness, then resolve Imbalanced Humours." },
      over: { label: "Balanced Humours", text: "Your patient gains D6 toughness." },
      crit: { label: "Enhanced", text: "Your patient gains up to their max toughness." }
    }
  },
  impair: {
    label: "Impair",
    icon: "fa-solid fa-hand-fist",
    difficulty: null,
    difficultyNotes: ["Defender's toughness + protection, +1 per footing spent to dodge.", "±2 if the defender has a relevant trait."],
    effects: {
      critFail: { label: "Fumble", text: "Something goes wrong: lose your weapon, give an opportunity action, fall prone, or harm an unintended target." },
      under: { label: "Off Balance", text: "You lose 1 footing." },
      equal: { label: "Clumsy Success", text: "You lose 1 footing, then resolve the impair effect." },
      over: { label: "Success", text: "Resolve the impair effect." },
      crit: { label: "Critical", text: "Resolve a critical impair effect." }
    }
  },
  retreat: {
    label: "Retreat",
    icon: "fa-solid fa-person-running",
    difficulty: 5,
    difficultyNotes: ["+1 per dangerous foe within a short distance.", "+2 to cover an adjacent ally's retreat.", "−2 if you can break line of sight."],
    effects: {
      critFail: { label: "Fall", text: "Lose all footing and fall prone. You fail to retreat." },
      under: { label: "Costly Escape", text: "One foe may move and take an opportunity action against you; unless prone or pinned, you then exit the combat." },
      equal: { label: "Rout", text: "Exit the combat, then gain the Morose, Pensive, Uneasy or Furious condition." },
      over: { label: "Withdraw", text: "Move a long distance and exit the combat." },
      crit: { label: "Parting Action", text: "Take an open action, then exit the combat." }
    }
  },
  struggle: {
    label: "Struggle",
    icon: "fa-solid fa-link-slash",
    difficulty: 5,
    difficultyNotes: ["Usually set by what pinned you.", "+2 if the captor is Burly or Large; −2 if Small or Weak."],
    effects: {
      critFail: { label: "Slip", text: "An adjacent foe may take an opportunity action; if not, you are completely pinned for the rest of the combat." },
      under: { label: "Failure", text: "You fail to escape and lose 1 toughness." },
      equal: { label: "Desperate Escape", text: "You escape and gain 1 footing, but lose 1 toughness." },
      over: { label: "Escape", text: "You escape and gain 1 footing." },
      crit: { label: "Indomitable", text: "You escape and gain D6 footing; you may take an opportunity action against an adjacent foe." }
    }
  },
  navigate: {
    label: "Navigate",
    icon: "fa-solid fa-compass",
    difficulty: 5,
    difficultyNotes: ["+2 on a first visit to the area."],
    effects: {
      critFail: { label: "Completely Lost", text: "No progress for the entire day; you may attract a dangerous foe." },
      under: { label: "Familiarity", text: "You miss your destination but stumble on an interesting location." },
      equal: { label: "Slow Going", text: "You arrive much later; each traveller gains Uneasy, Furious, Exhausted or Morose." },
      over: { label: "Success", text: "You reach your destination without much trouble." },
      crit: { label: "Memorised", text: "You find your way easily and never need to [navigate] this area again." }
    }
  },
  endure: {
    label: "Endure",
    icon: "fa-solid fa-mountain",
    difficulty: null,
    difficultyNotes: ["Always set by the source."],
    effects: {
      critFail: { label: "Fading", text: "Gain Starving or Exhausted; if you already have it, lose 1 max toughness and resist [death]." },
      under: { label: "Failing Body", text: "Gain Starving or Exhausted; if you already have it, lose 1 max toughness." },
      equal: { label: "Holding On", text: "Gain Starving or Exhausted; if you already have it, lose 1 toughness." },
      over: { label: "Stamina", text: "Gain the Starving or Exhausted condition, if possible." },
      crit: { label: "Iron-willed", text: "You withstand the harsh conditions." }
    }
  },
  forage: {
    label: "Forage",
    icon: "fa-solid fa-wheat-awn",
    difficulty: 3,
    difficultyNotes: ["+1 for each other member of the party."],
    effects: {
      critFail: { label: "Barren Landscape", text: "Your search fails; nothing worth eating." },
      under: { label: "Fruitless", text: "Stop and pick another downtime task, or flip the Doomcoin." },
      equal: { label: "Scant Vegetation", text: "Gain rations equal to half the party (rounded up)." },
      over: { label: "Small Game", text: "Gain rations equal to the party size." },
      crit: { label: "Large Game", text: "Gain fine rations equal to the party size." }
    }
  },
  surgery: {
    label: "Surgery",
    icon: "fa-solid fa-syringe",
    difficulty: 5,
    difficultyNotes: ["+1 for each other injury the patient has."],
    effects: {
      critFail: { label: "Slipped Blade", text: "The patient gains the Missing X permanent injury at the treated location." },
      under: { label: "Costly Recovery", text: "The patient loses 1 max toughness, then resolve On the Mend." },
      equal: { label: "Complications", text: "The patient loses 1 toughness, then resolve On the Mend." },
      over: { label: "On the Mend", text: "Mark the injury On the Mend; it heals in 2D6 days." },
      crit: { label: "Healed", text: "The injury is removed; a permanent injury becomes a trait." }
    }
  }
};

/* -------------------------------------------- */
/*  Damage                                      */
/* -------------------------------------------- */

export const DAMAGE_TYPES = {
  none: { label: "None", abbr: "–" },
  bludgeoning: { label: "Bludgeoning", abbr: "B" },
  slashing: { label: "Slashing", abbr: "S" },
  piercing: { label: "Piercing", abbr: "P" }
};

/** Additional effects of rolling N over on an attack, by damage type (index 0 = 1 over … 5 = 6+ over). */
export const DAMAGE_EFFECTS = {
  bludgeoning: [
    { label: "Staggered", text: "Target loses 2 footing. If prone, they instead lose 2 more toughness." },
    { label: "Battered", text: "Target loses 1 more toughness, then a piece of their armour becomes ill-fitting." },
    { label: "Smashed Face", text: "Target gains the Smashed Face injury and must resist [death]." },
    { label: "Broken", text: "Target must resist [death]; even on a success they lose all footing and fall unconscious for D6 rounds." },
    { label: "Crushed Arm", text: "If the target blocked, the blocking item is destroyed. They gain the Broken Arm injury and must resist [death]." },
    { label: "Shattered", text: "Target falls prone with no footing, a piece of their armour is destroyed, and they suffer bludgeoning damage again." }
  ],
  slashing: [
    { label: "Grazed", text: "Target gains the Bleeding condition (not an injury)." },
    { label: "Scarred", text: "Target gains the Scar injury on a location of the GM's choice and must resist [death]." },
    { label: "Sliced Face", text: "Target gains the Missing Ear or Eye permanent injury and must resist [death]." },
    { label: "Guts", text: "Target must resist [death]; even on a success they die in D6 rounds unless they gain toughness." },
    { label: "Cleaved Limb", text: "Target loses D6 more toughness and all footing, gains a Missing Leg, Foot, Hand or Arm permanent injury and must resist [death]." },
    { label: "Wide Swing", text: "Target loses D6 more toughness; an adjacent foe with less max toughness suffers slashing damage." }
  ],
  piercing: [
    { label: "Pricked", text: "Target loses 1 more toughness." },
    { label: "Stuck", text: "Target loses 1 more toughness, then 2 footing." },
    { label: "Punctured Eye", text: "Target gains the Missing Eye permanent injury and must resist [death]." },
    { label: "Femoral Artery", text: "Target gains the Bleeding condition and loses D6 more toughness." },
    { label: "Pinned Arm", text: "Target loses 1 more toughness and drops what they hold; they cannot move until they use an open action to free themselves." },
    { label: "Impaled", text: "Target gains the Puncture Wound injury and must resist [death]; a foe directly behind loses 2 toughness." }
  ]
};

/** Without the Doomcoin, an attack cannot exceed this many over unless it can deal heavy damage. */
export const HEAVY_DAMAGE_CAP = 3;

/* -------------------------------------------- */
/*  Weapons and armour                          */
/* -------------------------------------------- */

export const WEAPON_PROPERTIES = {
  heavy: { label: "Heavy", hint: "Perfect (+2) for a Heavy Strike; cannot make Light Strikes." },
  light: { label: "Light", hint: "Perfect (+2) for a Light Strike; cannot make Heavy Strikes." },
  improvised: { label: "Improvised", hint: "−1 to each attack.", modifier: -1 },
  unarmed: { label: "Unarmed", hint: "Rolling under on an attack costs you 1 toughness." },
  reach: { label: "Reach", hint: "Perfect (+2) at the end of its reach, incidental (+0) against adjacent targets." },
  twoHanded: { label: "Two-handed", hint: "+1 to each attack; requires two hands.", modifier: 1 },
  ranged: { label: "Ranged", hint: "Attack any target within a long distance; not in melee, nor in an Act you moved." },
  reload: { label: "Reload", hint: "Requires an open action to load between attacks." },
  castleForged: { label: "Castle-forged", hint: "+1 to all attacks; expensive or rare.", modifier: 1 }
};

export const ARMOUR_PROPERTIES = {
  light: { label: "Light", hint: "−1 protection.", protection: -1 },
  heavy: { label: "Heavy", hint: "+1 protection; hinders (−1) checks needing dexterity.", protection: 1 },
  castleForged: { label: "Castle-forged", hint: "+1 protection.", protection: 1 },
  slashResistant: { label: "Slash-resistant", hint: "+1 protection against slashing attacks." },
  illFitting: { label: "Ill-fitting", hint: "Hinders (−1) checks needing dexterity or care." },
  decayed: { label: "Decayed", hint: "Destroyed if the wearer suffers damage from an attack." },
  piecemeal: { label: "Piecemeal", hint: "A foe's crest on an attack moves the result up by this armour's protection." }
};

export const BASE_PROTECTION = 2;

export const GEAR_LOCATIONS = {
  ready: { label: "Ready" },
  stowed: { label: "Stowed" }
};

/* -------------------------------------------- */
/*  Traits, abilities, conditions               */
/* -------------------------------------------- */

export const CONDITION_KINDS = {
  condition: { label: "Condition" },
  injury: { label: "Injury" },
  permanent: { label: "Permanent Injury" },
  disease: { label: "Disease" }
};

/* -------------------------------------------- */
/*  Combat                                      */
/* -------------------------------------------- */

export const ACTS = [1, 2, 3, 4, 5, 6];

export const COMBAT_PHASES = {
  begin: { label: "Round Begins" },
  set: { label: "Set Dice" },
  acts: { label: "Acts" },
  retreat: { label: "Retreat" },
  end: { label: "End of Round" }
};

/** Action dice gained at the start of a round. */
export const ACTION_DICE = { character: 2, npc: 1, major: 2 };

/**
 * The PC action block, two actions per die face.
 * `strike` actions make an attack in the given roll mode, `check` actions are open actions in that mode.
 */
export const PC_ACTIONS = {
  1: [
    { id: "aid", label: "Aid", type: "ready", text: "Ready this die. Spend it to count as an ally on a check (+1)." },
    { id: "draw", label: "Draw", type: "plain", text: "Draw or stow up to two pieces of ready gear, or draw one piece of stowed or nearby gear." }
  ],
  2: [
    { id: "dash", label: "Dash", type: "plain", text: "Move a short distance, in addition to the free move." },
    { id: "hastyAction", label: "Hasty Action", type: "action", mode: "hasty", text: "Perform an open action. If it requires a check, it is hasty." }
  ],
  3: [
    { id: "lightStrike", label: "Light Strike", type: "strike", mode: "hasty", strike: "light", text: "Make a hasty [attack] with a non-heavy weapon." },
    { id: "recover", label: "Recover", type: "recover", text: "Gain 2 footing, +1 if not adjacent to an enemy, +1/+2 with a helpful/perfect trait." }
  ],
  4: [
    { id: "standardStrike", label: "Standard Strike", type: "strike", mode: "standard", strike: "standard", text: "Make an [attack]." },
    { id: "standardAction", label: "Standard Action", type: "action", mode: "standard", text: "Perform an open action. If it requires a check, it is standard." }
  ],
  5: [
    { id: "heavyStrike", label: "Heavy Strike", type: "strike", mode: "focused", strike: "heavy", text: "Make a focused [attack] with a non-light weapon. It can cause heavy damage." },
    { id: "setUp", label: "Set Up", type: "ready", text: "Ready this die and state a trigger. When it is met, spend it for a Standard Strike or Standard Action." }
  ],
  6: [
    { id: "focusedAction", label: "Focused Action", type: "action", mode: "focused", text: "Perform an open action. If it requires a check, it is focused." },
    { id: "withdraw", label: "Withdraw", type: "ready", text: "Ready this die. Spend it for a focused [retreat] in the Retreat phase." }
  ]
};

export const OPEN_ACTIONS = [
  { id: "stand", label: "Stand from Prone", text: "If prone, gain 1 footing and stand." },
  { id: "impair", label: "Impair", text: "[impair] a foe." },
  { id: "heal", label: "Heal", text: "[heal] an adjacent ally." },
  { id: "interact", label: "Interact", text: "Open a door, pick up an item, pull a lever…" }
];

/* -------------------------------------------- */
/*  Assets                                      */
/* -------------------------------------------- */

export const ASSETS = {
  die: n => `${P}/assets/dice/die-${n}.png`,
  act: n => `${P}/assets/dice/act-${n}.png`,
  crest: `${P}/assets/ui/crest.png`,
  skull: `${P}/assets/ui/skull.png`,
  skullWhite: `${P}/assets/ui/skull_white.png`,
  shield: `${P}/assets/ui/StatusShield.png`,
  border: `${P}/assets/ui/DoomBorder.png`,
  foliage: `${P}/assets/ui/foliage-band.png`,
  crossroads: `${P}/assets/ui/sign_of_the_crossroads.png`,
  crossroadsMarker: `${P}/assets/ui/crossroads-white.png`,
  attack: `${P}/assets/ui/attack.png`,
  dagger: `${P}/assets/ui/dagger.png`
};

/** Default icons for new items, by type (core Foundry icons). */
export const ITEM_ICONS = {
  weapon: "icons/weapons/swords/sword-guard-worn.webp",
  armour: "icons/equipment/chest/breastplate-metal-scaled-grey.webp",
  gear: "icons/containers/bags/pack-leather-brown.webp",
  trait: "icons/sundries/scrolls/scroll-bound-brown-tan.webp",
  ability: "icons/magic/symbols/runes-star-pentagon-orange.webp",
  condition: "icons/svg/blood.svg"
};

/** Token status effects, replacing the core list. */
export const STATUS_EFFECTS = [
  { id: "dead", name: "Dead", img: "icons/svg/skull.svg" },
  { id: "unconscious", name: "Unconscious", img: "icons/svg/unconscious.svg" },
  { id: "prone", name: "Prone", img: "icons/svg/falling.svg" },
  { id: "pinned", name: "Pinned", img: "icons/svg/net.svg" },
  { id: "bleeding", name: "Bleeding", img: "icons/svg/blood.svg" },
  { id: "surprised", name: "Surprised", img: "icons/svg/hazard.svg" },
  { id: "blinded", name: "Blinded", img: "icons/svg/blind.svg" },
  { id: "frightened", name: "Frightened", img: "icons/svg/terror.svg" },
  { id: "hexed", name: "Hexed", img: "icons/svg/daze.svg" },
  { id: "exhausted", name: "Exhausted", img: "icons/svg/sleep.svg" }
];

/**
 * Downtime tasks (p. 105). `effect` names what the system resolves; the others are noted in the summary.
 * A module may add tasks during init.
 */
export const DOWNTIME_TASKS = {
  advancement: { label: "Advancement", icon: "fa-solid fa-arrow-up-right-dots", hint: "Spend xp: traits, abilities, pacts.", effect: "advancement" },
  prepare: { label: "Prepare", icon: "fa-solid fa-map", hint: "Tomorrow’s navigation is focused." },
  cook: { label: "Cook", icon: "fa-solid fa-fire-burner", hint: "Those who eat a ration regain toughness.", effect: "cook" },
  project: { label: "Project", icon: "fa-solid fa-hammer", hint: "One day closer to finishing a project.", effect: "project", detail: true },
  craft: { label: "Craft", icon: "fa-solid fa-screwdriver-wrench", hint: "Make a piece of gear.", detail: true },
  forage: { label: "Forage", icon: "fa-solid fa-wheat-awn", hint: "Gather or hunt food.", effect: "forage" },
  hobby: { label: "Hobby", icon: "fa-solid fa-dice", hint: "Remove a psychological condition.", effect: "hobby" },
  keepWatch: { label: "Keep Watch", icon: "fa-solid fa-eye", hint: "Act as lookout for the party." },
  makeCamp: { label: "Make Camp", icon: "fa-solid fa-campground", hint: "Those who sleep regain toughness.", effect: "makeCamp" },
  rest: { label: "Rest", icon: "fa-solid fa-bed", hint: "Recover from exhaustion.", effect: "rest" },
  recruit: { label: "Recruit", icon: "fa-solid fa-user-plus", hint: "Persuade a local to join the guild.", detail: true },
  scout: { label: "Scout", icon: "fa-solid fa-binoculars", hint: "Learn something about a nearby place.", detail: true },
  surgery: { label: "Surgery", icon: "fa-solid fa-kit-medical", hint: "Treat someone’s injury.", effect: "surgery" },
  hex: { label: "Craft a Hex", icon: "fa-solid fa-hand-sparkles", hint: "Weave a curse into an item.", effect: "hex", requires: { ability: "Hex" } }
};

/** Conditions downtime and rations deal with, by name. */
export const DOWNTIME_CONDITIONS = {
  starving: "Starving",
  exhausted: "Exhausted",
  psychological: ["Uneasy", "Furious", "Morose"]
};

/**
 * Character creation by Life Paths. The system has no paths of its own: a module sets `source`
 * to the URL of a JSON file of paths (see module/apps/life-path.mjs for the format).
 */
export const LIFE_PATHS = { source: null };

/**
 * Advancement during downtime (p. 115): costs, and the roll tables and traits each task uses.
 * The tables are looked up by name in the compendia; a module may add combat training or discovery tables.
 */
export const ADVANCEMENT = {
  costs: { improve: 3, training: 6, fluke: 3, discovery: 6, empower: 3, learn: 6, teach: 1, reflect: 6 },
  maxFooting: 6,
  trainingTable: "Training",
  discoveryTable: "Discovery",
  combatTables: [
    "Finesse Combat Training", "Brutality Combat Training", "Skirmishing Combat Training",
    "Support Combat Training", "Warfare Combat Training"
  ],
  discoveries: {
    erudite: { table: "Erudite Discovery", label: "Erudite", traits: ["Literate", "Historian"], other: "Another scholarly trait", need: "An object to study (a book, a relic…)" },
    alchemical: { table: "Alchemical Discovery", label: "Alchemical", traits: ["Philosopher", "Mathematical"], reagent: "Alchemical Reagents" },
    medical: { table: "Medical Discovery", label: "Medical", traits: ["Philosopher", "Barber Surgeon"], subject: true }
  },
  /** The traitor gods, as written under Heresy, and the folder of their empowerment tables. */
  gods: ["Chance", "Feast", "Frenzy", "Honour", "Hope", "Justice", "Oblivion", "Panic", "Perception", "Rot", "Toil", "Voracity", "Pestilence"],
  empowerFolder: "Empowerment",
  heresyJournal: "The Traitor Gods",
  avowed: "Avowed"
};

/**
 * Heresy (p. 166). The gods themselves come from extensions (see module/heresy/gods.mjs); these are the
 * names the system looks for and its defaults.
 */
export const HERESY = {
  /** The compendium folder of the beasts a familiar may be (an extension may name another). */
  beastFolder: "Beasts & Familiars",
  /** The world folder familiars are created in. */
  familiarFolder: "Familiars",
  /** The generic familiar ability, for gods that name no ability of their own. */
  familiarAbility: "Familiar",
  /** The ability that lets a wycce craft hexes, and the condition they inflict. */
  hexAbility: "Hex",
  hexed: "Hexed",
  /** A hex is resisted at this difficulty, +2 for each thing that strengthens it (p. 166). */
  hexDifficulty: 5,
  hexBoosts: {
    heresy: "The hex’s effect relates to your heresy",
    birthName: "You know the target’s birth name",
    part: "A part of the target (such as their hair) is part of the hex"
  },
  /** Familiar level 3: it may sink into its wycce's skin. */
  tattooLevel: 3
};

/**
 * Guilds (p. 14): the founding roles of the roster, the members' standings, and the Guildhall's storage grid.
 * Campaign books suggest more roles through extensions.
 */
export const GUILD = {
  roles: ["Guildmaster", "Quartermaster", "Record-keeper", "Officer"],
  statuses: { active: "Active", retired: "Retired", dead: "Dead", gone: "Gone" },
  storage: { columns: 4, minRows: 4 },
  literate: "Literate"
};

export const DOOMSONG = {
  SYSTEM_ID, SYSTEM_PATH, RESULT_STEPS, RESULT_LABELS, ROLL_MODES, MODIFIER_CATEGORIES, DEFAULT_DIFFICULTY,
  CHECKS, DAMAGE_TYPES, DAMAGE_EFFECTS, HEAVY_DAMAGE_CAP, WEAPON_PROPERTIES, ARMOUR_PROPERTIES, BASE_PROTECTION,
  GEAR_LOCATIONS, CONDITION_KINDS, ACTS, COMBAT_PHASES, ACTION_DICE, PC_ACTIONS, OPEN_ACTIONS, ASSETS, ITEM_ICONS,
  STATUS_EFFECTS, LIFE_PATHS, ADVANCEMENT, GUILD, DOWNTIME_TASKS, DOWNTIME_CONDITIONS, HERESY
};
