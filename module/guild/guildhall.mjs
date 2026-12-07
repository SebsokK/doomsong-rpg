import { SYSTEM_ID } from "../config.mjs";
import * as extensions from "../helpers/extensions.mjs";
import * as catalog from "../helpers/catalog.mjs";
import * as calendar from "../time/calendar.mjs";
import { guilds, guildsOf } from "../helpers/guilds.mjs";

/**
 * The Guildhall and its Guild Roles, as campaign books describe them (Lord Have Mercy Upon Us, p. 24-39):
 *
 * - **Facilities** are built on the **sites** around the Guildhall. A construction takes `1d6` weeks, which a site
 *   may halve or lengthen; it is finished at the dawn of its last day. Sites can hide surprises told only to the GM
 *   (`events`: at the start, during, some days before the end or after it).
 * - **Offices** (Guild Roles) are held by one character at a time, often unlocked by a facility and a trait. The holder
 *   has the office's abilities, at the levels earlier holders reached: progress belongs to the guild. Completing an
 *   office's **tasks** (whose outcomes stay secret until attained) gains abilities, xp, or entries in the office's lists.
 *
 * Everything is data from the extensions a guild uses (`guild.facilities`, `guild.sites`, `guild.offices`); the
 * guild records what was built and who holds what (`system.facilities`, `system.construction`, `system.offices`).
 */

const esc = s => foundry.utils.escapeHTML(String(s ?? ""));
export const FLAG_OFFICE = "office";
export const FLAG_NO_DOWNTIME = "noDowntime";

/* -------------------------------------------- */
/*  Definitions                                 */
/* -------------------------------------------- */

/** The extensions a guild uses that are registered. */
function extensionsOf(guild) {
  return [...guild.system.extensions].map(id => extensions.get(id)).filter(Boolean);
}

/**
 * The facilities, sites and offices a guild's extensions describe (later extensions replace earlier ones by id).
 * @param {Actor} guild
 * @returns {{facilities: object[], sites: object[], offices: object[], formula: string}}
 */
export function defs(guild) {
  const merge = key => {
    const map = new Map();
    for ( const ext of extensionsOf(guild) ) for ( const x of ext.guild[key] ?? [] ) map.set(x.id, { ...x, ext: ext.id });
    return [...map.values()];
  };
  const formula = extensionsOf(guild).map(e => e.guild.construction?.formula).filter(Boolean).at(-1) ?? "1d6";
  return { facilities: merge("facilities"), sites: merge("sites"), offices: merge("offices"), formula };
}

/** Every facility of every registered extension (for downtime tasks). */
export function allFacilities() {
  return extensions.all().flatMap(ext => ext.guild.facilities ?? []);
}

/** Does a guild use any Guildhall feature? */
export function hasGuildhall(guild) {
  const d = defs(guild);
  return { facilities: d.facilities.length > 0, offices: d.offices.length > 0 };
}

/** Is this facility built in one of the character's guilds? */
export function actorHasFacility(actor, id) {
  return guildsOf(actor).some(g => g.system.hasFacility(id));
}

/** The facilities built in a character's guilds, by id. */
export function facilitiesOf(actor) {
  return new Set(guildsOf(actor).flatMap(g => g.system.facilities.map(f => f.id)));
}

/* -------------------------------------------- */
/*  Construction                                */
/* -------------------------------------------- */

/** "4th day of the 2nd Week of Spring, 541" for an absolute day. */
export function dayLabel(absDay) {
  if ( !Number.isFinite(absDay) ) return "";
  const d = calendar.dateAt(calendar.timeOf(absDay));
  return `${d.dayLabel}, ${d.year}`;
}

/** How many days a construction of `weeks` weeks takes on a site. */
export function constructionDays(weeks, site) {
  let days = weeks * calendar.DAYS_PER_WEEK;
  if ( site?.time?.factor ) days = Math.ceil(days * site.time.factor);
  if ( site?.time?.weeks ) days += site.time.weeks * calendar.DAYS_PER_WEEK;
  return Math.max(1, days);
}

/** The construction under way, for the sheet: facility, site, dates, days left. */
export function currentConstruction(guild) {
  const c = guild.system.construction;
  if ( !c?.facility ) return null;
  const d = defs(guild);
  const today = calendar.now().absDay;
  return {
    ...c,
    facilityDef: d.facilities.find(f => f.id === c.facility) ?? { id: c.facility, name: c.facility },
    siteDef: d.sites.find(s => s.id === c.site) ?? null,
    startLabel: dayLabel(c.start),
    endLabel: dayLabel(c.end),
    left: Math.max(0, (c.end ?? today) - today),
    total: Math.max(1, (c.end ?? today) - (c.start ?? today)),
    pct: Math.round(100 * Math.min(1, Math.max(0, (today - (c.start ?? today)) / Math.max(1, (c.end ?? today) - (c.start ?? today)))))
  };
}

/**
 * Begin building a facility on a site (GM): roll the weeks, set the dates, tell the table and, privately, the GM.
 * @param {Actor} guild
 * @param {{facility: string, site?: string}} choice
 */
export async function startConstruction(guild, { facility, site }) {
  const d = defs(guild);
  const f = d.facilities.find(x => x.id === facility);
  const s = d.sites.find(x => x.id === site) ?? null;
  if ( !f ) return null;
  const roll = await new Roll(d.formula).evaluate();
  if ( game.dice3d ) await game.dice3d.showForRoll(roll, game.user, true);
  const weeks = roll.total;
  const days = constructionDays(weeks, s);
  const start = calendar.now().absDay;
  const end = start + days;
  await guild.update({ "system.construction": { facility, site: s?.id ?? "", weeks, start, end } });
  const where = s ? ` on the ${esc(s.name)}` : "";
  const mod = s?.time?.factor ? ` (the site halves it)` : s?.time?.weeks ? ` (the site adds ${s.time.weeks} ${s.time.weeks === 1 ? "week" : "weeks"})` : "";
  await post(guild, `Construction of the <b>${esc(f.name)}</b> begins${where}: ${weeks} ${weeks === 1 ? "week" : "weeks"}${mod}. It should be finished on the ${esc(dayLabel(end))}.`,
    { icon: "fa-solid fa-trowel-bricks", title: "The Guildhall" });
  const secret = [s?.notes, ...(s?.events ?? []).filter(e => e.when === "start").map(e => e.text)].filter(Boolean);
  if ( secret.length ) await post(guild, secret.map(t => esc(t)).join("<br>"), { icon: "fa-solid fa-eye-slash", title: `The ${s.name}`, gm: true });
  return { weeks, days, end };
}

/** Shorten (or lengthen) the construction under way by some days. */
export async function shiftConstruction(guild, days) {
  const c = guild.system.construction;
  if ( !c?.facility ) return;
  const end = Math.max(calendar.now().absDay, (c.end ?? 0) + days);
  await guild.update({ "system.construction.end": end });
  return end;
}

/** Give up the construction under way. */
export async function cancelConstruction(guild) {
  await guild.update({ "system.construction": { facility: "", site: "", weeks: null, start: null, end: null } });
}

/** Finish the construction under way: the facility joins the Guildhall. */
export async function completeConstruction(guild) {
  const c = guild.system.construction;
  if ( !c?.facility ) return null;
  const d = defs(guild);
  const f = d.facilities.find(x => x.id === c.facility);
  const facilities = [...guild._source.system.facilities.filter(x => x.id !== c.facility),
    { id: c.facility, site: c.site, day: calendar.now().absDay }];
  await guild.update({ "system.facilities": facilities, "system.construction": { facility: "", site: "", weeks: null, start: null, end: null } });
  return f ?? { id: c.facility, name: c.facility };
}

/** Pull down a facility (GM), freeing its site. */
export async function removeFacility(guild, id) {
  await guild.update({ "system.facilities": guild._source.system.facilities.filter(x => x.id !== id) });
}

/**
 * What the Guildhall brings at a dawn: constructions finished, and the sites' surprises that fall since the last dawn.
 * @param {number} today      The absolute day dawning.
 * @param {number} lastDawn   The last absolute day whose dawn was resolved.
 * @returns {{completions: object[], events: object[]}}
 */
export function dawnNews(today, lastDawn) {
  const completions = [];
  const events = [];
  const due = day => Number.isFinite(day) && (day > lastDawn) && (day <= today);
  for ( const guild of guilds() ) {
    const d = defs(guild);
    if ( !d.facilities.length ) continue;
    const c = guild.system.construction;
    if ( c?.facility ) {
      const f = d.facilities.find(x => x.id === c.facility);
      const s = d.sites.find(x => x.id === c.site);
      if ( Number.isFinite(c.end) && (c.end <= today) ) completions.push({ guildId: guild.id, guild: guild.name, facility: f?.name ?? c.facility, apply: true });
      for ( const e of s?.events ?? [] ) {
        let day = null;
        if ( e.when === "during" ) day = c.start + Math.floor((c.end - c.start) / 2);
        else if ( e.when === "end" ) day = c.end + (e.offset ?? 0);
        if ( due(day) ) events.push({ guild: guild.name, site: s.name, facility: f?.name ?? c.facility, text: e.text });
      }
    }
    // After a construction: what a site does once its facility stands
    for ( const built of guild.system.facilities ) {
      const s = d.sites.find(x => x.id === built.site);
      for ( const e of s?.events ?? [] ) {
        if ( e.when !== "afterEnd" ) continue;
        if ( due((built.day ?? -Infinity) + (e.offset ?? 0)) ) {
          events.push({ guild: guild.name, site: s.name, facility: d.facilities.find(x => x.id === built.id)?.name ?? built.id, text: e.text });
        }
      }
    }
  }
  return { completions, events };
}

/* -------------------------------------------- */
/*  Offices (Guild Roles)                       */
/* -------------------------------------------- */

/** An office's record in a guild (a copy). */
export function record(guild, officeId) {
  const r = foundry.utils.deepClone(guild.system.offices?.[officeId] ?? {});
  return { holder: r.holder ?? "", npc: r.npc ?? "", abilities: r.abilities ?? {}, tasks: r.tasks ?? {}, lists: r.lists ?? {} };
}

/** Save an office's record. */
async function saveRecord(guild, officeId, rec) {
  return guild.update({ [`system.offices.${officeId}`]: rec });
}

/** The office a character holds, if any: {guild, office, record}. */
export function officeOf(actor) {
  for ( const guild of guilds() ) {
    for ( const office of defs(guild).offices ) {
      const rec = record(guild, office.id);
      if ( rec.holder && (rec.holder === actor.uuid) ) return { guild, office, record: rec };
    }
  }
  return null;
}

/** The holder of an office: an actor, an NPC's name, or nobody. */
export function holderOf(guild, officeId) {
  const rec = record(guild, officeId);
  const actor = rec.holder ? foundry.utils.fromUuidSync(rec.holder, { strict: false }) : null;
  return { actor, npc: actor ? "" : rec.npc, vacant: !actor && !rec.npc };
}

/** The abilities of an office and their levels: its starting abilities, and those its holders have gained. */
export function officeAbilities(office, rec) {
  const levels = { ...rec.abilities };
  for ( const name of office.start ?? [] ) levels[name] = Math.max(levels[name] ?? 0, 1);
  return Object.entries(levels).filter(([, lvl]) => lvl > 0).map(([name, level]) => ({ name, level }));
}

/** Can this character take the office? {ok, missing: [reasons]} */
export function eligibility(guild, office, actor) {
  const missing = [];
  if ( office.facility && !guild.system.hasFacility(office.facility) ) {
    const f = defs(guild).facilities.find(x => x.id === office.facility);
    missing.push(`the ${f?.name ?? office.facility}`);
  }
  if ( office.trait && actor && !actor.items.some(i => (i.type === "trait") && (i.name.toLowerCase() === office.trait.toLowerCase())) ) {
    missing.push(`the ${office.trait} trait`);
  }
  const other = actor ? officeOf(actor) : null;
  if ( other && (other.office.id !== office.id) ) missing.push(`to leave the ${other.office.name} role first`);
  return { ok: !missing.length, missing };
}

/** Item data for an office's ability at a level, from the compendia when it is there. */
async function abilityData(name, level, officeId) {
  const found = await catalog.findItem(["ability"], name);
  const data = found && !found.generic ? catalog.itemData(found.doc) : { type: "ability", name, system: { level: 1 } };
  foundry.utils.setProperty(data, "system.level", level);
  foundry.utils.setProperty(data, `flags.${SYSTEM_ID}.${FLAG_OFFICE}`, officeId);
  foundry.utils.setProperty(data, `flags.${SYSTEM_ID}.${FLAG_NO_DOWNTIME}`, true);
  return data;
}

/** Write the levels of a holder's office abilities back into the record (their progress stays with the guild). */
function snapshot(actor, officeId, rec) {
  for ( const item of actor.items ) {
    if ( item.getFlag(SYSTEM_ID, FLAG_OFFICE) === officeId ) rec.abilities[item.name] = item.system.level;
  }
  return rec;
}

/**
 * Give an office to a character (GM): they gain its abilities at the levels reached so far.
 * @param {Actor} guild
 * @param {string} officeId
 * @param {Actor} actor
 */
export async function assignOffice(guild, officeId, actor) {
  const office = defs(guild).offices.find(o => o.id === officeId);
  if ( !office || !actor ) return;
  // One office per character, one holder per office
  const other = officeOf(actor);
  if ( other && (other.office.id !== officeId || other.guild !== guild) ) await vacateOffice(other.guild, other.office.id);
  const current = holderOf(guild, officeId);
  if ( current.actor && (current.actor !== actor) ) await vacateOffice(guild, officeId);
  const rec = record(guild, officeId);
  rec.holder = actor.uuid;
  rec.npc = "";
  // Abilities the character already has from elsewhere are not doubled, nor taken away later
  const toCreate = [];
  for ( const { name, level } of officeAbilities(office, rec) ) {
    rec.abilities[name] = level;
    if ( actor.items.some(i => (i.type === "ability") && (i.name.toLowerCase() === name.toLowerCase())) ) continue;
    toCreate.push(await abilityData(name, level, officeId));
  }
  if ( toCreate.length ) await actor.createEmbeddedDocuments("Item", toCreate);
  await saveRecord(guild, officeId, rec);
  await post(guild, `<b>${esc(actor.name)}</b> becomes the ${esc(office.name)}`
    + (toCreate.length ? `, gaining ${toCreate.map(d => `<b>${esc(d.name)}</b>${d.system.level > 1 ? ` (level ${d.system.level})` : ""}`).join(", ")}.` : "."),
  { icon: office.icon ?? "fa-solid fa-user-tie", title: office.name });
}

/**
 * Leave an office empty (GM): its holder loses its abilities, whose levels the guild keeps for the next one.
 * @param {Actor} guild
 * @param {string} officeId
 */
export async function vacateOffice(guild, officeId) {
  const rec = record(guild, officeId);
  const { actor } = holderOf(guild, officeId);
  if ( actor ) {
    snapshot(actor, officeId, rec);
    const ids = actor.items.filter(i => i.getFlag(SYSTEM_ID, FLAG_OFFICE) === officeId).map(i => i.id);
    if ( ids.length ) await actor.deleteEmbeddedDocuments("Item", ids);
  }
  rec.holder = "";
  rec.npc = "";
  await saveRecord(guild, officeId, rec);
}

/** Give an office to an NPC, by name (GM). */
export async function setNpcHolder(guild, officeId, name) {
  if ( holderOf(guild, officeId).actor ) await vacateOffice(guild, officeId);
  const rec = record(guild, officeId);
  rec.holder = "";
  rec.npc = name?.trim() ?? "";
  await saveRecord(guild, officeId, rec);
}

/**
 * Gain an ability of an office, or a level of it, for free (Guild Role abilities are not bought with xp).
 * @returns {Promise<string>}  A line for the chat.
 */
async function gainOfficeAbility(guild, office, rec, name, delta = 1) {
  const { actor } = holderOf(guild, office.id);
  const item = actor?.items.find(i => (i.type === "ability") && (i.name.toLowerCase() === name.toLowerCase()));
  const before = item ? item.system.level : (rec.abilities[name] ?? 0);
  const max = item?.system.maxLevel ?? null;
  let level = Math.max(0, before + delta);
  if ( max && (level > max) ) level = max;
  rec.abilities[name] = level;
  if ( actor ) {
    if ( item && (level <= 0) && item.getFlag(SYSTEM_ID, FLAG_OFFICE) ) await item.delete();
    else if ( item ) await item.update({ "system.level": level });
    else if ( level > 0 ) await actor.createEmbeddedDocuments("Item", [await abilityData(name, level, office.id)]);
  }
  if ( delta < 0 ) return level > 0 ? `<b>${esc(name)}</b> falls to level ${level}` : `<b>${esc(name)}</b> is lost`;
  if ( level === before ) return `<b>${esc(name)}</b> is already at its highest level`;
  return before ? `<b>${esc(name)}</b> rises to level ${level}` : `Gains <b>${esc(name)}</b>`;
}

/**
 * The choices a task's outcome leaves (an ability among several, an entry of a list, one of several outcomes).
 * @returns {{options: object[], gainChoices: string[], list: object|null}}
 */
export function taskChoices(office, task) {
  const options = task.options ?? null;
  const gainChoices = Array.isArray(task.gain) ? task.gain : [];
  const list = task.list ? (office.lists ?? []).find(l => l.key === task.list) ?? { key: task.list, label: task.list } : null;
  return { options, gainChoices, list };
}

/**
 * Complete a task of an office (GM): count it, then apply its outcome.
 * @param {Actor} guild
 * @param {string} officeId
 * @param {string} taskId
 * @param {object} [choice]   {option: index, gain: name, entry: text}
 */
export async function completeTask(guild, officeId, taskId, choice = {}) {
  const office = defs(guild).offices.find(o => o.id === officeId);
  const task = office?.tasks?.find(t => t.id === taskId);
  if ( !task ) return;
  const rec = record(guild, officeId);
  if ( task.once && rec.tasks[taskId] ) return ui.notifications.warn("This task can only be completed once.");
  rec.tasks[taskId] = (rec.tasks[taskId] ?? 0) + 1;
  const outcome = task.options ? (task.options[choice.option ?? 0] ?? task.options[0]) : task;
  const lines = [];
  const { actor } = holderOf(guild, officeId);
  // Abilities
  const gain = Array.isArray(outcome.gain) ? (choice.gain ?? outcome.gain[0]) : outcome.gain;
  if ( gain ) lines.push(await gainOfficeAbility(guild, office, rec, gain, 1));
  if ( outcome.levelUp ) lines.push(await gainOfficeAbility(guild, office, rec, outcome.levelUp, 1));
  if ( outcome.levelDown ) lines.push(await gainOfficeAbility(guild, office, rec, outcome.levelDown, -1));
  // Xp
  if ( outcome.xp && actor ) {
    const res = await actor.modifyXp(outcome.xp);
    lines.push(`Gains ${outcome.xp}xp${res?.wasted ? ` (${res.wasted} wasted)` : ""}`);
  }
  // A list entry
  if ( outcome.list && choice.entry?.trim() ) {
    const entries = new Set(listEntries(office, rec, outcome.list));
    entries.add(choice.entry.trim());
    rec.lists[outcome.list] = [...entries];
    const label = (office.lists ?? []).find(l => l.key === outcome.list)?.label ?? outcome.list;
    lines.push(`${esc(label)}: <b>${esc(choice.entry.trim())}</b>`);
  }
  if ( outcome.reward && choice.entry ) lines.push(`Reward: <b>${esc(choice.entry)}</b>`);
  await saveRecord(guild, officeId, rec);
  const who = actor?.name ?? rec.npc ?? office.name;
  const text = outcome.outcome ?? task.outcome;
  await post(guild, `<b>${esc(who)}</b> completed a task: <em>${esc(task.label)}</em>.`
    + (text ? `<p>${esc(text)}</p>` : "") + (lines.length ? `<ul>${lines.map(l => `<li>${l}</li>`).join("")}</ul>` : ""),
  { icon: office.icon ?? "fa-solid fa-user-tie", title: office.name, secret: true, owner: actor });
}

/** Undo a completion count (GM), for mistakes: the outcome itself is not undone. */
export async function uncountTask(guild, officeId, taskId) {
  const rec = record(guild, officeId);
  if ( !rec.tasks[taskId] ) return;
  rec.tasks[taskId] -= 1;
  await saveRecord(guild, officeId, rec);
}

/** Add or remove an entry of an office's list (GM). */
export async function editList(guild, officeId, key, { add, remove } = {}) {
  const rec = record(guild, officeId);
  const office = defs(guild).offices.find(o => o.id === officeId);
  const entries = [...(office ? listEntries(office, rec, key) : (rec.lists[key] ?? []))];
  if ( add?.trim() && !entries.includes(add.trim()) ) entries.push(add.trim());
  if ( remove !== undefined ) entries.splice(Number(remove), 1);
  rec.lists[key] = entries;
  await saveRecord(guild, officeId, rec);
}

/** The entries of an office's list: those recorded, or its starting ones before any were. */
export function listEntries(office, rec, key) {
  if ( rec.lists[key] ) return rec.lists[key];
  return (office.lists ?? []).find(l => l.key === key)?.initial ?? [];
}

/* -------------------------------------------- */
/*  Chat                                        */
/* -------------------------------------------- */

/**
 * Post a Guildhall card. `gm`: only for the GM; `secret`: for the GM and the owners of `owner` (task outcomes are secret).
 */
async function post(guild, html, { icon = "fa-solid fa-landmark", title = "The Guildhall", gm = false, secret = false, owner = null } = {}) {
  let whisper = [];
  if ( gm ) whisper = game.users.filter(u => u.isGM).map(u => u.id);
  else if ( secret ) whisper = game.users.filter(u => u.isGM || owner?.testUserPermission(u, "OWNER")).map(u => u.id);
  return ChatMessage.create({
    whisper,
    speaker: { alias: guild.name },
    content: `<div class="doomsong ds-time-card ds-guildhall-card"><header><i class="${icon}"></i><span class="blackletter">${esc(title)}</span>`
      + `<small>${esc(guild.name)}</small></header><div class="ds-gh-body">${html}</div></div>`
  });
}

export { post as postGuildCard };
