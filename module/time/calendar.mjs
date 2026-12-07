/**
 * Time in Painyme (Doomsong p. 104): adventuring days of a dawn, a daylight and a nighttime, on a year of
 * 80 days in 16 weeks of 5 days and 4 seasons (p. 106). Time only moves when the party travels or spends
 * downtime: each step moves daylight to nighttime, or nighttime to the next dawn.
 *
 * The date is Foundry's world time, so that other modules reading it agree: the core calendar is configured
 * to Painyme's. Daylight starts at 06:00 and nighttime at 18:00. The year count starts in Assartum 541.
 *
 * What fills the weeks (houses, star signs, weather, holidays, moons) is book content: an extension provides
 * it as a `calendar` JSON file (see EXTENSIONS.md). Without one, weeks are only numbered.
 */
import { SYSTEM_ID } from "../config.mjs";
import * as extensions from "../helpers/extensions.mjs";

export const DAYS_PER_WEEK = 5;
export const WEEKS_PER_SEASON = 4;
export const SEASONS = ["Spring", "Summer", "Autumn", "Winter"];
export const WEEKS = WEEKS_PER_SEASON * SEASONS.length;
export const DAYS_PER_YEAR = DAYS_PER_WEEK * WEEKS;
export const FIRST_YEAR = 541;
const DAY = 86400;
const DAYLIGHT = 6 * 3600;
const NIGHTTIME = 18 * 3600;

/** World settings of the calendar. */
export const SETTINGS = {
  dawn: "dawnResolved",      // the absolute day whose dawn was last resolved
  weather: "weather",        // {day, week, index, name, text}
  log: "dayLog",             // {absDay, ate: [actor ids], slept: [actor ids]}: who ate and slept, from downtime
  events: "scheduledEvents", // {[id]: {id, day, title, text, icon, gm, source}}: dated events (see schedule)
  band: "showTimeBand"       // client: show the band
};

/** 1st, 2nd, 3rd, 4th… */
export function ordinal(n) {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
}

/* -------------------------------------------- */
/*  Content                                     */
/* -------------------------------------------- */

let content = { dayNames: [], weeks: [], recurring: [] };

/**
 * Load the week content the extensions provide (later files fill or replace earlier weeks).
 * A file may also list "recurring" events that come back every week:
 * {id, label, icon, gm, text, days: [{daylight, nighttime}, … one per weekday]}.
 * A later file replaces an event of the same id. With gm: true, only the GM sees it.
 */
export async function loadContent() {
  const sources = extensions.all().map(e => e.calendar).filter(Boolean);
  const merged = { dayNames: [], weeks: [], recurring: [] };
  for ( const url of sources ) {
    try {
      const data = await fetch(url, { cache: "no-cache" }).then(r => r.json());
      if ( data.dayNames?.length ) merged.dayNames = data.dayNames;
      (data.weeks ?? []).forEach((w, i) => { if ( w ) merged.weeks[i] = { ...(merged.weeks[i] ?? {}), ...w }; });
      for ( const r of data.recurring ?? [] ) {
        if ( !r?.id ) continue;
        merged.recurring = merged.recurring.filter(x => x.id !== r.id).concat(r);
      }
    } catch (err) {
      console.error(`${SYSTEM_ID} | Could not load the calendar ${url}`, err);
    }
  }
  // Headings end with their own punctuation: "Storms." but "Saive!"
  const heading = s => (/[.!?]$/.test(s ?? "") ? s : `${s ?? ""}.`);
  for ( const w of merged.weeks ) {
    if ( !w ) continue;
    for ( const x of w.weather ?? [] ) x.heading = heading(x.name);
    for ( const d of w.days ?? [] ) for ( const e of [...(d.day ?? []), ...(d.night ?? [])] ) e.heading = heading(e.title);
  }
  content = merged;
  return content;
}

/** The names of the days of the week. */
export function dayName(weekday) {
  return content.dayNames[weekday] || `${ordinal(weekday + 1)} day`;
}

/** The content of a week (0-15), or {}. */
export function weekContent(week) {
  return content.weeks[week] ?? {};
}

/**
 * The recurring events of a weekday and phase that the current user may see.
 * @param {number} weekday
 * @param {"daylight"|"nighttime"} phase
 * @returns {{id: string, label: string, icon: string, where: string, text: string, gm: boolean}[]}
 */
export function recurringOn(weekday, phase) {
  const isGM = game.user?.isGM;
  return content.recurring.flatMap(r => {
    if ( r.gm && !isGM ) return [];
    const where = r.days?.[weekday]?.[phase];
    if ( !where ) return [];
    return [{ id: r.id, label: r.label ?? r.id, icon: r.icon || "fa-solid fa-repeat", where, text: r.text ?? "", gm: !!r.gm }];
  });
}

/** Does any extension describe the weeks? */
export function hasContent() {
  return content.weeks.length > 0;
}

/* -------------------------------------------- */
/*  Core calendar                               */
/* -------------------------------------------- */

/** Configure Foundry's world calendar as Painyme's (during setup, once extensions are known). */
export function configureCoreCalendar() {
  const weekNames = Array.from({ length: WEEKS }, (_, w) => weekLabel(w));
  CONFIG.time.worldCalendarConfig = {
    name: "Painyme",
    description: "The calendar of Painyme: 80 days in 16 weeks of 5 days.",
    years: { yearZero: FIRST_YEAR, firstWeekday: 0, leapYear: null },
    months: {
      values: weekNames.map((name, i) => ({ name, abbreviation: `W${i + 1}`, ordinal: i + 1, days: DAYS_PER_WEEK }))
    },
    days: {
      values: Array.from({ length: DAYS_PER_WEEK }, (_, i) => ({ name: dayName(i), abbreviation: `D${i + 1}`, ordinal: i + 1 })),
      daysPerYear: DAYS_PER_YEAR, hoursPerDay: 24, minutesPerHour: 60, secondsPerMinute: 60
    },
    seasons: {
      values: SEASONS.map((name, i) => ({
        name, monthStart: (i * WEEKS_PER_SEASON) + 1, monthEnd: (i + 1) * WEEKS_PER_SEASON, dayStart: null, dayEnd: null
      }))
    }
  };
  game.time?.initializeCalendar();
}

/* -------------------------------------------- */
/*  The date                                    */
/* -------------------------------------------- */

/** "1st Week of Spring". */
export function weekLabel(week) {
  return content.weeks[week]?.label
    || `${ordinal((week % WEEKS_PER_SEASON) + 1)} Week of ${SEASONS[Math.floor(week / WEEKS_PER_SEASON)]}`;
}

/**
 * The date at a world time.
 * @param {number} [time]
 * @returns {object}  {absDay, year, dayOfYear, week, season, weekday, weekOfSeason, phase, dawnPending, ...}
 */
export function dateAt(time = game.time.worldTime) {
  const calendarDay = Math.floor(time / DAY);
  const second = time - (calendarDay * DAY);
  const phase = (second >= DAYLIGHT) && (second < NIGHTTIME) ? "daylight" : "nighttime";
  // Before daylight, the nighttime belongs to the previous adventuring day
  const absDay = (second < DAYLIGHT) ? calendarDay - 1 : calendarDay;
  const year = FIRST_YEAR + Math.floor(absDay / DAYS_PER_YEAR);
  const dayOfYear = ((absDay % DAYS_PER_YEAR) + DAYS_PER_YEAR) % DAYS_PER_YEAR;
  const week = Math.floor(dayOfYear / DAYS_PER_WEEK);
  const weekday = dayOfYear % DAYS_PER_WEEK;
  const season = Math.floor(week / WEEKS_PER_SEASON);
  return {
    time, absDay, year, dayOfYear, week, weekday, season, phase,
    weekOfSeason: week % WEEKS_PER_SEASON,
    seasonName: SEASONS[season],
    weekLabel: weekLabel(week),
    dayName: content.weeks[week]?.days?.[weekday]?.name || dayName(weekday),
    dayLabel: `${ordinal(weekday + 1)} day of the ${weekLabel(week)}`,
    dawnPending: (phase === "daylight") && (game.settings.get(SYSTEM_ID, SETTINGS.dawn) < absDay)
  };
}

/** The current date. */
export function now() {
  return dateAt();
}

/** The world time of a day's daylight or nighttime. */
export function timeOf(absDay, phase = "daylight") {
  return (absDay * DAY) + (phase === "daylight" ? DAYLIGHT : NIGHTTIME);
}

/* -------------------------------------------- */
/*  Moving time (GM)                            */
/* -------------------------------------------- */

/**
 * Move to the next phase: daylight to nighttime, nighttime to the next dawn.
 * @param {object} [options]
 * @param {string} [options.reason]   Why time passes ("downtime", "travel"…), passed to the updateWorldTime hook.
 * @returns {Promise<object>}  The new date.
 */
export async function advancePhase({ reason = "time" } = {}) {
  if ( !game.user.isGM ) throw new Error("Only a Gamemaster can move time.");
  const d = now();
  const target = d.phase === "daylight" ? timeOf(d.absDay, "nighttime") : timeOf(d.absDay + 1, "daylight");
  await game.time.set(target, { doomsong: { reason } });
  return now();
}

/** Set the date: a day of a year, at daylight or nighttime. The dawn of that day counts as resolved. */
export async function setDate({ year = now().year, dayOfYear = 0, phase = "daylight" } = {}) {
  if ( !game.user.isGM ) throw new Error("Only a Gamemaster can set the date.");
  const absDay = ((year - FIRST_YEAR) * DAYS_PER_YEAR) + dayOfYear;
  await game.settings.set(SYSTEM_ID, SETTINGS.dawn, absDay);
  await game.time.set(timeOf(absDay, phase), { doomsong: { reason: "set" } });
  return now();
}

/** Mark today's dawn as resolved. */
export async function resolveDawn() {
  await game.settings.set(SYSTEM_ID, SETTINGS.dawn, now().absDay);
}

/**
 * Record that characters ate or slept during the current adventuring day (downtime does), for the next dawn.
 * @param {{ate?: string[], slept?: string[]}} entries   Actor ids.
 */
export async function logDay({ ate = [], slept = [] } = {}) {
  const day = now().absDay;
  const log = foundry.utils.deepClone(game.settings.get(SYSTEM_ID, SETTINGS.log) ?? {});
  const current = log.absDay === day ? log : { absDay: day, ate: [], slept: [] };
  current.ate = [...new Set([...current.ate, ...ate])];
  current.slept = [...new Set([...current.slept, ...slept])];
  await game.settings.set(SYSTEM_ID, SETTINGS.log, current);
}

/** Who ate and slept during an adventuring day, or null if downtime recorded nothing that day. */
export function dayLog(absDay) {
  const log = game.settings.get(SYSTEM_ID, SETTINGS.log);
  return log?.absDay === absDay ? log : null;
}

/* -------------------------------------------- */
/*  Scheduled events                            */
/* -------------------------------------------- */

/**
 * @typedef {object} ScheduledEvent
 * @property {string} id         Unique: scheduling the same id again moves the event.
 * @property {number} day        The absolute day it falls on.
 * @property {string} title
 * @property {string} [text]
 * @property {string} [icon]     A Font Awesome class.
 * @property {boolean} [gm]      Only the GM sees it.
 * @property {string} [source]   What scheduled it (a campaign tracker's id…).
 */

/** Every scheduled event, by day. @returns {ScheduledEvent[]} */
export function scheduled() {
  return Object.values(game.settings.get(SYSTEM_ID, SETTINGS.events) ?? {}).filter(e => e?.id).sort((a, b) => a.day - b.day);
}

/** Schedule an event (GM), replacing any of the same id. */
export async function schedule(event) {
  if ( !event?.id || !Number.isFinite(event.day) ) throw new Error("A scheduled event needs an id and a day.");
  const all = Object.fromEntries(scheduled().map(e => [e.id, e]));
  all[event.id] = { icon: "fa-solid fa-hourglass-half", gm: false, text: "", source: "", ...event };
  await game.settings.set(SYSTEM_ID, SETTINGS.events, all);
}

/** Remove a scheduled event (GM). */
export async function unschedule(id) {
  const list = scheduled();
  if ( !list.some(e => e.id === id) ) return;
  await game.settings.set(SYSTEM_ID, SETTINGS.events, Object.fromEntries(list.filter(e => e.id !== id).map(e => [e.id, e])));
}

/** The scheduled events of a day that the current user may see. */
export function eventsOn(absDay) {
  const isGM = game.user?.isGM;
  return scheduled().filter(e => (e.day === absDay) && (isGM || !e.gm));
}

/** The scheduled events that fall after one day and up to another (a dawn's news). */
export function eventsBetween(after, upto) {
  return scheduled().filter(e => (e.day > after) && (e.day <= upto));
}

/** The absolute day of a day of the year. */
export function absDayOf(year, dayOfYear) {
  return ((year - FIRST_YEAR) * DAYS_PER_YEAR) + dayOfYear;
}

/** Register the calendar's settings. */
export function registerSettings() {
  game.settings.register(SYSTEM_ID, SETTINGS.events, {
    scope: "world", config: false, type: Object, default: {},
    onChange: () => Hooks.callAll("doomsong.timeChanged")
  });
  game.settings.register(SYSTEM_ID, SETTINGS.dawn, {
    scope: "world", config: false, type: Number, default: 0,
    onChange: () => Hooks.callAll("doomsong.timeChanged")
  });
  game.settings.register(SYSTEM_ID, SETTINGS.weather, {
    scope: "world", config: false, type: Object, default: {},
    onChange: () => Hooks.callAll("doomsong.timeChanged")
  });
  game.settings.register(SYSTEM_ID, SETTINGS.log, { scope: "world", config: false, type: Object, default: {} });
  game.settings.register(SYSTEM_ID, SETTINGS.band, {
    name: "Show the date band",
    hint: "Show the day, the phase, the star sign and the weather at the top of the screen.",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: () => Hooks.callAll("doomsong.timeChanged")
  });
}

/** On a new world, start at the first daylight of spring, Assartum 541. */
export async function initWorldTime() {
  if ( !game.user.isActiveGM ) return;
  if ( game.time.worldTime === 0 ) await game.time.set(timeOf(0, "daylight"), { doomsong: { reason: "set" } });
}
