/**
 * A catalog of the items and roll tables of the world's Doomsong compendia (the system's and any content
 * module's), for finding them by name and showing their descriptions.
 */

/** A name as compared: lower case, straight apostrophes, trimmed. */
export const normName = s => s.toLowerCase().replace(/[’']/g, "'").trim();

let items = null;
let tables = null;

/** Is this pack one of ours? */
const ours = pack => (pack.metadata.system === game.system.id) || !pack.metadata.system;

/**
 * Index every item of the Doomsong compendia, with its description.
 * @returns {Promise<object[]>}  Entries {pack, id, uuid, name, norm, type, img, description, folder}.
 */
export async function loadCatalog() {
  if ( items ) return items;
  const entries = [];
  for ( const pack of game.packs.filter(p => (p.documentName === "Item") && ours(p)) ) {
    const index = await pack.getIndex({ fields: ["type", "system.description", "system.maxLevel", "folder"] });
    for ( const e of index ) {
      entries.push({
        pack, id: e._id, uuid: e.uuid ?? `Compendium.${pack.collection}.${pack.documentName}.${e._id}`, name: e.name, norm: normName(e.name), type: e.type, img: e.img,
        description: e.system?.description ?? "", maxLevel: e.system?.maxLevel,
        folder: e.folder ? pack.folders.get(e.folder)?.name ?? null : null
      });
    }
  }
  items = entries;
  return entries;
}

/** Forget the catalog, after the compendia changed. */
export function resetCatalog() {
  items = null;
  tables = null;
}

/**
 * Find a catalog entry by type and name. Generic entries such as "Missing X" or "Fear of X" stand
 * for any of their kind; the most specific one wins ("Missing X Fingers" over "Missing X").
 * Call loadCatalog first.
 * @param {string[]} types
 * @param {string} name
 * @returns {{entry: object, generic: boolean}|null}
 */
export function lookup(types, name) {
  const wanted = normName(name);
  let generic = null;
  for ( const entry of items ?? [] ) {
    if ( !types.includes(entry.type) ) continue;
    if ( entry.norm === wanted ) return { entry, generic: false };
    const n = entry.norm;
    if ( /\bx\b/.test(n) && (n.length > (generic?.entry.norm.length ?? 0)) ) {
      const pattern = new RegExp(`^${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\bx\b/, ".+?").replace(/s$/, "s?")}$`);
      if ( pattern.test(wanted) ) generic = { entry, generic: true };
    }
  }
  return generic;
}

/**
 * Find an item of the compendia and load it.
 * @param {string[]} types
 * @param {string} name
 * @returns {Promise<{doc: Item, generic: boolean}|null>}
 */
export async function findItem(types, name) {
  await loadCatalog();
  const found = lookup(types, name);
  if ( !found ) return null;
  return { doc: await found.entry.pack.getDocument(found.entry.id), generic: found.generic };
}

/**
 * The data to create an embedded copy of a compendium item.
 * @param {Item} doc
 * @param {object} [changes]
 */
export function itemData(doc, changes = {}) {
  const data = doc.toObject();
  delete data._id;
  data._stats = { compendiumSource: doc.uuid };
  return foundry.utils.mergeObject(data, changes);
}

/** A description made safe for a tooltip: content links keep only their labels. */
export function plainLinks(html) {
  return (html ?? "")
    .replace(/@UUID\[[^\]]+\]\{([^}]+)\}/g, "$1")
    .replace(/@\w+\[[^\]]*\](?:\{([^}]*)\})?/g, (m, label) => label ?? "")
    .replace(/\[\[[^\]]*\]\]/g, "");
}

/**
 * The tooltip of a compendium item: its picture, name and description.
 * @param {object} entry      A catalog entry.
 * @param {string} [name]     The name to show (defaults to the entry's).
 * @param {string} [action]   What clicking does.
 */
export function entryTooltip(entry, name = entry.name, action = null) {
  const description = plainLinks(entry.description);
  return `<section class="ds-lp-tip"><header><img src="${entry.img}" alt=""><strong>${foundry.utils.escapeHTML(name)}</strong></header>`
    + `<div class="ds-lp-tip-body">${description || "<p><em>No description.</em></p>"}</div>`
    + `${action ? `<footer>${action}</footer>` : ""}</section>`;
}

const TYPE_LABELS = { weapon: "Weapon", armour: "Armour", gear: "Gear", trait: "Trait", ability: "Ability", condition: "Condition" };

/**
 * The tooltip of an owned item: its picture, name, kind and state, its properties and its description.
 * An item without a description of its own shows the one of the compendium item of the same name.
 * Call loadCatalog first for that fallback.
 * @param {Item} item
 * @returns {string}  HTML.
 */
export function itemTooltip(item) {
  const cfg = CONFIG.DOOMSONG;
  const esc = foundry.utils.escapeHTML;
  const sys = item.system;
  let description = sys.description;
  if ( !description?.trim() ) description = lookup([item.type], item.name)?.entry.description ?? "";
  const kind = item.type === "condition" ? cfg.CONDITION_KINDS[sys.kind]?.label : TYPE_LABELS[item.type];
  const summary = (item.type === "condition") ? sys.summary.split(", ").slice(1).join(", ") : sys.summary;
  const props = [];
  if ( ["weapon", "armour"].includes(item.type) ) {
    const table = item.type === "weapon" ? cfg.WEAPON_PROPERTIES : cfg.ARMOUR_PROPERTIES;
    for ( const p of sys.properties ) if ( table[p]?.hint ) props.push(`<li><b>${esc(table[p].label)}.</b> ${esc(table[p].hint)}</li>`);
    if ( (item.type === "weapon") && cfg.DAMAGE_TYPES[sys.damageType]?.hint ) {
      props.unshift(`<li><b>${esc(cfg.DAMAGE_TYPES[sys.damageType].label)}.</b> ${esc(cfg.DAMAGE_TYPES[sys.damageType].hint)}</li>`);
    }
  }
  // A hexed item (p. 166): only the GM and the crafter know
  const hex = item.flags?.[game.system.id]?.hex;
  if ( hex?.effect && (game.user.isGM || foundry.utils.fromUuidSync(hex.crafter, { strict: false })?.isOwner) ) {
    props.unshift(`<li class="hex"><b>Hexed.</b> ${esc(hex.effect)} <em>(corruption, difficulty ${hex.difficulty})</em></li>`);
  }
  const body = plainLinks(description).replace(/\[([a-z]+)(?:,?\s*[^\]]*)?\]/gi, m => `<span class="ds-kw">${esc(m.slice(1, -1).replace(/\s*(?:→|->|-&gt;)[\s\S]*$/, ""))}</span>`);
  return `<section class="ds-lp-tip ds-item-tip"><header><img src="${item.img}" alt=""><div>`
    + `<strong>${esc(item.name)}</strong><small>${esc([kind, summary].filter(Boolean).join(" · "))}</small></div></header>`
    + (props.length ? `<ul class="ds-tip-props">${props.join("")}</ul>` : "")
    + `<div class="ds-lp-tip-body">${body || "<p><em>No description.</em></p>"}</div></section>`;
}

/**
 * Index the roll tables of the Doomsong compendia.
 * @returns {Promise<object[]>}  Entries {pack, id, uuid, name, norm, folder}.
 */
export async function loadTables() {
  if ( tables ) return tables;
  const entries = [];
  for ( const pack of game.packs.filter(p => (p.documentName === "RollTable") && ours(p)) ) {
    const index = await pack.getIndex({ fields: ["folder"] });
    for ( const e of index ) {
      entries.push({
        pack, id: e._id, uuid: e.uuid ?? `Compendium.${pack.collection}.${pack.documentName}.${e._id}`, name: e.name, norm: normName(e.name),
        folder: e.folder ? pack.folders.get(e.folder)?.name ?? null : null
      });
    }
  }
  tables = entries;
  return entries;
}

/**
 * Load a roll table of the compendia by name.
 * @param {string} name
 * @returns {Promise<RollTable|null>}
 */
export async function findTable(name) {
  const entry = (await loadTables()).find(t => t.norm === normName(name));
  return entry ? entry.pack.getDocument(entry.id) : null;
}
