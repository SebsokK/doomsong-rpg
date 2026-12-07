/**
 * The Traitor Gods (Doomsong p. 166): who they are, what their wycces vow, which familiars they give and
 * how they empower. The system knows no god: extensions provide them as a `heresy` JSON file
 * (see EXTENSIONS.md); later files add gods or replace those with the same id.
 */
import * as extensions from "../helpers/extensions.mjs";
import * as catalog from "../helpers/catalog.mjs";

/**
 * @typedef {object} EmpowerOption   One way a god lets a wycce empower (each costs the empower xp unless free).
 * @property {string} id
 * @property {string} label
 * @property {string} [icon]
 * @property {string} [hint]
 * @property {string} [table]           A roll table to roll on.
 * @property {string[]} [tables]        Roll tables to choose from.
 * @property {{crest: string, skull: string}} [coin]   Flip the Doomcoin to pick the table.
 * @property {boolean} [gain]           Then gain any occult ability of the god.
 * @property {boolean} [levelUp]        Then (or instead) level up an occult ability.
 * @property {{condition: string, gain: string}} [feed]   Give a ration to a character with the condition.
 * @property {{kind: string, base: number, perAbility: number}} [check]   A check decides how many gains.
 * @property {number} [counter]         Add to the god's counter (Rot).
 * @property {string} [mark]            Write a mark (Justice's quarry) first.
 * @property {boolean} [dawn]           Resolved at the next dawn instead (Panic's bonfire).
 * @property {boolean} [free]           Costs no xp.
 */

let data = { journal: null, beastFolder: null, gods: [] };

/** Load the gods the extensions provide. */
export async function loadGods() {
  const merged = { journal: null, beastFolder: null, gods: new Map() };
  for ( const url of extensions.all().map(e => e.heresy).filter(Boolean) ) {
    try {
      const json = await fetch(url, { cache: "no-cache" }).then(r => r.json());
      merged.journal = json.journal ?? merged.journal;
      merged.beastFolder = json.beastFolder ?? merged.beastFolder;
      for ( const god of json.gods ?? [] ) if ( god?.id ) merged.gods.set(god.id, { ...(merged.gods.get(god.id) ?? {}), ...god });
    } catch (err) {
      console.error(`doomsong | Could not load the Traitor Gods from ${url}`, err);
    }
  }
  data = { journal: merged.journal, beastFolder: merged.beastFolder, gods: [...merged.gods.values()] };
  return data;
}

/** Every known god. */
export function all() {
  return data.gods;
}

/** The journal of the Traitor Gods, by name. */
export function journalName() {
  return data.journal ?? CONFIG.DOOMSONG.ADVANCEMENT.heresyJournal;
}

/** The compendium folder of the beasts a familiar may be. */
export function beastFolder() {
  return data.beastFolder ?? CONFIG.DOOMSONG.HERESY.beastFolder;
}

/** A god by id. */
export function get(id) {
  return data.gods.find(g => g.id === id) ?? null;
}

/**
 * The god written under Heresy on a character's sheet: a known god, or a bare name from the configured list.
 * @param {Actor} actor
 * @returns {object|null}  The god's data ({name} only when no extension describes it).
 */
export function godOf(actor) {
  const heresy = actor?.system.details?.heresy ?? "";
  if ( !heresy.trim() ) return null;
  const test = name => new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(heresy);
  const known = data.gods.find(g => test(g.name));
  if ( known ) return known;
  const name = CONFIG.DOOMSONG.ADVANCEMENT.gods.find(test);
  return name ? { id: name.toLowerCase(), name, title: name, empower: [] } : null;
}

/** Is this character avowed to a Traitor God? */
export function isAvowed(actor) {
  const avowed = catalog.normName(CONFIG.DOOMSONG.ADVANCEMENT.avowed);
  return !!actor?.items.some(i => (i.type === "trait") && (catalog.normName(i.name) === avowed));
}

/**
 * The occult abilities a god can give: the compendium entries of the god's folder.
 * @param {object} god
 * @returns {Promise<object[]>}  Catalog entries.
 */
export async function abilitiesOf(god) {
  if ( !god?.title ) return [];
  return (await catalog.loadCatalog()).filter(e => (e.type === "ability") && (e.folder === god.title))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/* -------------------------------------------- */
/*  Beasts                                      */
/* -------------------------------------------- */

let beasts = null;

/**
 * Index the beasts a familiar may be: the NPCs of the beast folder of the Doomsong compendia.
 * @returns {Promise<object[]>}  Entries {pack, id, uuid, name, img, traits, favoured}.
 */
export async function loadBeasts() {
  if ( beasts ) return beasts;
  const folder = beastFolder();
  const entries = [];
  const ours = p => (p.metadata.system === game.system.id) || !p.metadata.system;
  for ( const pack of game.packs.filter(p => (p.documentName === "Actor") && ours(p)) ) {
    const index = await pack.getIndex({ fields: ["folder", "system.traits", "system.toughness", "system.footing"] });
    for ( const e of index ) {
      const f = e.folder ? pack.folders.get(e.folder)?.name : null;
      if ( f !== folder ) continue;
      const traits = (e.system?.traits ?? []).map(t => t.name ?? t);
      const favoured = traits.map(t => /^creature of (\w+)/i.exec(t)?.[1]).find(Boolean)?.toLowerCase() ?? null;
      entries.push({
        pack, id: e._id, uuid: e.uuid ?? `Compendium.${pack.collection}.Actor.${e._id}`, name: e.name, img: e.img, traits, favoured,
        toughness: e.system?.toughness?.max ?? e.system?.toughness?.value, footing: e.system?.footing?.max ?? e.system?.footing?.value
      });
    }
  }
  beasts = entries.sort((a, b) => a.name.localeCompare(b.name));
  return beasts;
}

/**
 * The beasts a wycce of a god may choose: the god's own when it allows only those, else any beast that no
 * other god favours, the god's suggestions first.
 * @param {object} god
 * @returns {Promise<{beast: object, suggested: boolean}[]>}
 */
export async function beastsFor(god) {
  const list = await loadBeasts();
  const named = new Set((god.familiar?.beasts ?? []).map(n => catalog.normName(n)));
  const isNamed = b => named.has(catalog.normName(b.name));
  if ( god.familiar?.only ) return list.filter(isNamed).map(beast => ({ beast, suggested: true }));
  return list.filter(b => !b.favoured || (b.favoured === god.id) || isNamed(b))
    .map(beast => ({ beast, suggested: isNamed(beast) }))
    .sort((a, b) => (b.suggested - a.suggested) || a.beast.name.localeCompare(b.beast.name));
}
