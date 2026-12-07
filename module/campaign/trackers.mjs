/**
 * Campaign trackers: things a campaign book asks the GM to follow across the whole campaign, such as seven
 * totems to find and cleanse. An extension describes them in a `trackers` JSON file (see EXTENSIONS.md); the
 * system keeps their state in a world setting and runs what they do:
 * - each entry moves through states (on its shrine, taken, cleansed…); a state may name who holds the entry;
 * - the first character to touch an entry may gain an ability;
 * - an entry that reaches a final state reveals its consequences to the GM;
 * - when every entry has, an event is rolled onto the calendar (D6 weeks later…).
 * Texts are the extension's HTML: check references ("[corruption]") become links.
 */
import { SYSTEM_ID } from "../config.mjs";
import * as extensions from "../helpers/extensions.mjs";
import * as calendar from "../time/calendar.mjs";
import * as catalog from "../helpers/catalog.mjs";
import { enrichChecks } from "../helpers/enrichers.mjs";

export const SETTING = "campaignTrackers";
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));

let data = [];

/* -------------------------------------------- */
/*  Definitions                                 */
/* -------------------------------------------- */

/** Load the trackers the extensions describe; a later file replaces the fields of a tracker of the same id. */
export async function loadTrackers() {
  const merged = new Map();
  for ( const url of extensions.all().map(e => e.trackers).filter(Boolean) ) {
    try {
      const json = await fetch(url, { cache: "no-cache" }).then(r => r.json());
      for ( const t of json.trackers ?? [] ) if ( t?.id ) merged.set(t.id, { ...(merged.get(t.id) ?? {}), ...t });
    } catch (err) {
      console.error(`${SYSTEM_ID} | Could not load the campaign trackers from ${url}`, err);
    }
  }
  data = [...merged.values()].map(t => ({
    icon: "fa-solid fa-list-check", entryLabel: "Entry", consequences: [], notes: [], entries: [],
    ...t,
    states: t.states?.length ? t.states : [{ id: "open", label: "Open" }, { id: "done", label: "Done", done: true }]
  }));
  return data;
}

/** Every campaign tracker. */
export function all() {
  return data;
}

/** A tracker by id. */
export function get(id) {
  return data.find(t => t.id === id) ?? null;
}

/* -------------------------------------------- */
/*  State                                       */
/* -------------------------------------------- */

/** Register the world setting that holds every tracker's state. */
export function registerSettings() {
  game.settings.register(SYSTEM_ID, SETTING, {
    scope: "world", config: false, type: Object, default: {},
    onChange: () => {
      for ( const t of data ) foundry.applications.instances.get(`ds-tracker-${t.id}`)?.render();
      // Statblocks whose actions or dice follow a tracker, and the Act Board that offers those actions
      for ( const app of foundry.applications.instances.values() ) {
        if ( app.document?.system?.followsTrackers || (app.id === "doomsong-act-board") ) app.render();
      }
    }
  });
}

/* -------------------------------------------- */
/*  Conditions                                  */
/* -------------------------------------------- */

/**
 * A condition on an entry, as NPC actions and dice carry it: `{tracker, entry, done}` is met while the entry is
 * in a final state (done: true) or while it is not (done: false). An unknown tracker or entry counts as met.
 * @param {{tracker: string, entry: string, done: boolean}} when
 */
export function whenMet(when) {
  const tracker = get(when?.tracker);
  const entry = tracker?.entries.find(e => e.id === when.entry);
  if ( !entry ) return true;
  return isDone(tracker, entryState(tracker, entry).state) === !!when.done;
}

/** "The Vial of Blood: cleansed" / "The Vial of Blood: not cleansed", or null for no (known) condition. */
export function whenLabel(when) {
  const tracker = get(when?.tracker);
  const entry = tracker?.entries.find(e => e.id === when.entry);
  if ( !entry ) return null;
  const final = (tracker.states.find(s => s.done)?.label ?? "Done").toLowerCase();
  return `${entry.name}: ${when.done ? final : `not ${final}`}`;
}

/** A tracker's saved state (a copy): {entries: {[id]: {state, holder, touched, day}}, complete: {day, roll}|null}. */
export function stateOf(tracker) {
  const s = foundry.utils.deepClone(game.settings.get(SYSTEM_ID, SETTING)?.[tracker.id] ?? {});
  return { entries: s.entries ?? {}, complete: s.complete ?? null };
}

/** An entry's state, with its defaults. */
export function entryState(tracker, entry, state = stateOf(tracker)) {
  const s = state.entries[entry.id] ?? {};
  return { state: s.state ?? tracker.states[0].id, holder: s.holder ?? "", touched: s.touched ?? null, day: s.day ?? null };
}

async function save(tracker, state) {
  const all = foundry.utils.deepClone(game.settings.get(SYSTEM_ID, SETTING) ?? {});
  all[tracker.id] = state;
  await game.settings.set(SYSTEM_ID, SETTING, all);
}

/** The states that end an entry ("cleansed"). */
const isDone = (tracker, stateId) => !!tracker.states.find(s => s.id === stateId)?.done;

/**
 * Where a tracker stands: entries done, left, and its notes with {done}, {left} and {total} filled in.
 * @returns {{done: number, left: number, total: number, notes: string[], complete: object|null}}
 */
export function progress(tracker, state = stateOf(tracker)) {
  const total = tracker.entries.length;
  const done = tracker.entries.filter(e => isDone(tracker, entryState(tracker, e, state).state)).length;
  const fill = s => String(s).replace(/\{done\}/g, done).replace(/\{left\}/g, total - done).replace(/\{total\}/g, total);
  return { done, left: total - done, total, notes: tracker.notes.map(n => enrichChecks(fill(n))), complete: state.complete };
}

/* -------------------------------------------- */
/*  Changes (GM)                                */
/* -------------------------------------------- */

/** The GM's whisper. */
const gmIds = () => game.users.filter(u => u.isGM).map(u => u.id);

/** Post a card about a tracker. */
async function post(tracker, { icon, title, sub, body, whisper = gmIds() }) {
  return ChatMessage.create({
    whisper, speaker: { alias: tracker.title },
    content: `<div class="doomsong ds-time-card ds-tracker-card"><header><i class="${icon ?? tracker.icon}"></i><span class="blackletter">${esc(title)}</span>`
      + `${sub ? `<small>${esc(sub)}</small>` : ""}</header>${body}</div>`
  });
}

/**
 * Move an entry to a state. Reaching a final state reveals the entry's consequences to the GM; when every entry
 * is done, the tracker's completion is rolled onto the calendar. Leaving a final state undoes the completion.
 * @param {object} tracker
 * @param {string} entryId
 * @param {string} stateId
 */
export async function setState(tracker, entryId, stateId) {
  if ( !game.user.isGM ) throw new Error("Only the GM can change a campaign tracker.");
  const entry = tracker.entries.find(e => e.id === entryId);
  const def = tracker.states.find(s => s.id === stateId);
  if ( !entry || !def ) return;
  const state = stateOf(tracker);
  const current = entryState(tracker, entry, state);
  if ( current.state === stateId ) return;
  const wasDone = isDone(tracker, current.state);
  state.entries[entry.id] = { ...current, state: stateId, day: def.done ? calendar.now().absDay : null };
  if ( def.done && !wasDone ) {
    await save(tracker, state);
    await revealConsequences(tracker, entry, def);
    if ( progress(tracker, state).left === 0 ) await complete(tracker);
    return;
  }
  // Undone: the completion no longer stands
  if ( wasDone && !def.done && state.complete ) {
    state.complete = null;
    await calendar.unschedule(eventId(tracker));
    ui.notifications.info(`${tracker.title}: ${tracker.complete?.title ?? "the completion"} is taken off the calendar.`);
  }
  await save(tracker, state);
}

/** The consequences of an entry, as HTML list items. */
export function consequencesOf(tracker, entry) {
  return tracker.consequences.flatMap(c => {
    const x = entry.consequences?.[c.id];
    if ( !x ) return [];
    return [{ ...c, name: x.name ?? "", text: enrichChecks(x.text ?? "") }];
  });
}

/** Tell the GM what an entry's final state brings. */
async function revealConsequences(tracker, entry, def) {
  const items = consequencesOf(tracker, entry);
  const { done, total } = progress(tracker);
  const body = (items.length ? `<ul class="consequences">${items.map(c => `<li><i class="${c.icon ?? "fa-solid fa-circle"}"></i>`
    + `<span class="sc">${esc(c.label)}.</span> <b>${esc(c.name)}.</b> ${c.text}</li>`).join("")}</ul>` : "")
    + `<footer>${done} of ${total} ${esc(def.label.toLowerCase())}</footer>`;
  await post(tracker, { icon: def.icon, title: entry.name, sub: `${def.label}: for the GM`, body });
}

/** The id of the calendar event a tracker's completion schedules. */
const eventId = tracker => `tracker.${tracker.id}`;

/** Every entry is done: roll when the completion falls and put it on the calendar. */
async function complete(tracker) {
  const c = tracker.complete;
  if ( !c ) return;
  const state = stateOf(tracker);
  const roll = await new Roll(c.formula ?? "0").evaluate();
  if ( game.dice3d ) await game.dice3d.showForRoll(roll, game.user, true);
  const perUnit = { weeks: calendar.DAYS_PER_WEEK, week: calendar.DAYS_PER_WEEK, days: 1, day: 1 }[c.unit ?? "days"] ?? 1;
  const day = calendar.now().absDay + (roll.total * perUnit);
  state.complete = { day, roll: roll.total };
  await save(tracker, state);
  await calendar.schedule({ id: eventId(tracker), day, title: c.title ?? tracker.title, text: c.text ?? "", icon: c.icon ?? tracker.icon, gm: c.gm ?? true, source: tracker.id });
  const when = `${roll.total} ${c.unit ?? "days"}`;
  await post(tracker, {
    icon: c.icon, title: c.title ?? tracker.title, sub: "for the GM",
    body: `<p>${enrichChecks(c.text ?? "")}</p><p><b>${esc(c.formula)} = ${roll.total}</b>: in ${esc(when)}, on the ${esc(dayLabel(day))}. It is on the calendar.</p>`
  });
}

/** "4th day of the 2nd Week of Spring, 541". */
export function dayLabel(absDay) {
  if ( !Number.isFinite(absDay) ) return "";
  const d = calendar.dateAt(calendar.timeOf(absDay));
  return `${d.dayLabel}, ${d.year}`;
}

/** Name who holds an entry: an actor's uuid, or nobody. */
export async function setHolder(tracker, entryId, holder) {
  const entry = tracker.entries.find(e => e.id === entryId);
  if ( !entry ) return;
  const state = stateOf(tracker);
  state.entries[entry.id] = { ...entryState(tracker, entry, state), holder: holder ?? "" };
  await save(tracker, state);
}

/**
 * The first character to touch an entry: they gain its ability (at level 1, unless they have it), and the GM
 * and their players are told.
 * @param {object} tracker
 * @param {string} entryId
 * @param {Actor} actor
 */
export async function touch(tracker, entryId, actor) {
  const entry = tracker.entries.find(e => e.id === entryId);
  if ( !entry || !actor ) return;
  const state = stateOf(tracker);
  state.entries[entry.id] = { ...entryState(tracker, entry, state), touched: { uuid: actor.uuid, name: actor.name } };
  await save(tracker, state);
  // "The Last Meal" inside a sentence: "the Last Meal"
  const lines = [`<b>${esc(actor.name)}</b> is the first to touch ${esc(entry.name.replace(/^The\b/, "the"))}.`];
  if ( entry.ability ) {
    const owned = actor.items.some(i => (i.type === "ability") && (catalog.normName(i.name) === catalog.normName(entry.ability)));
    const found = owned ? null : await catalog.findItem(["ability"], entry.ability);
    if ( owned ) lines.push(`They already have the <b>${esc(entry.ability)}</b> ability.`);
    else if ( found && !found.generic ) {
      await actor.createEmbeddedDocuments("Item", [catalog.itemData(found.doc, { system: { level: 1 } })]);
      lines.push(`They gain the <b>${esc(entry.ability)}</b> ability.`);
    }
    else ui.notifications.warn(`The ${entry.ability} ability was not found in the compendia.`);
  }
  const whisper = game.users.filter(u => u.isGM || actor.testUserPermission(u, "OWNER")).map(u => u.id);
  await post(tracker, { icon: "fa-solid fa-hand", title: entry.name, sub: tracker.first?.label ?? "First touch",
    body: `<ul>${lines.map(l => `<li>${l}</li>`).join("")}</ul>`, whisper });
}

/** Forget who touched an entry first (the ability stays on their sheet). */
export async function untouch(tracker, entryId) {
  const entry = tracker.entries.find(e => e.id === entryId);
  if ( !entry ) return;
  const state = stateOf(tracker);
  state.entries[entry.id] = { ...entryState(tracker, entry, state), touched: null };
  await save(tracker, state);
}

/** Start a tracker over (GM): every entry back to its first state, the completion off the calendar. */
export async function reset(tracker) {
  await save(tracker, { entries: {}, complete: null });
  await calendar.unschedule(eventId(tracker));
}
