import { SYSTEM_ID, SYSTEM_PATH } from "../config.mjs";
import * as calendar from "./calendar.mjs";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

/**
 * The year of Painyme (p. 106): 16 weeks in 4 seasons, a triangle for each dawn, coloured in as days pass.
 * Choosing a week shows what fills it: its house and star sign, the weather table, the week's prayer and the
 * events of each day and night. The GM may set the date from it.
 */
export default class CalendarApp extends HandlebarsApplicationMixin(ApplicationV2) {

  static DEFAULT_OPTIONS = {
    id: "ds-calendar",
    classes: ["doomsong", "ds-calendar"],
    window: { title: "The Calendar of Painyme", icon: "fa-solid fa-calendar-days", resizable: true },
    position: { width: 940, height: 720 },
    actions: {
      selectWeek: CalendarApp.#onSelectWeek,
      setDate: CalendarApp.#onSetDate,
      today: CalendarApp.#onToday
    }
  };

  static PARTS = {
    body: { template: `${SYSTEM_PATH}/templates/time/calendar.hbs`, scrollable: [".cal-detail"] }
  };

  /** The week shown in detail; the current one by default. */
  selected = null;

  static open() {
    const existing = foundry.applications.instances.get("ds-calendar");
    if ( existing ) return existing.render({ force: true });
    return new this().render({ force: true });
  }

  /** @override */
  async _prepareContext() {
    const d = calendar.now();
    const week = this.selected ?? d.week;
    const weather = game.settings.get(SYSTEM_ID, calendar.SETTINGS.weather);
    const today = d.dayOfYear;
    const seasons = calendar.SEASONS.map((name, s) => ({
      name,
      weeks: Array.from({ length: calendar.WEEKS_PER_SEASON }, (_, w) => {
        const n = (s * calendar.WEEKS_PER_SEASON) + w;
        const c = calendar.weekContent(n);
        return {
          n, label: calendar.weekLabel(n), sign: c.sign, house: c.house, rising: c.rising,
          selected: n === week, current: n === d.week,
          days: Array.from({ length: calendar.DAYS_PER_WEEK }, (_, i) => {
            const doy = (n * calendar.DAYS_PER_WEEK) + i;
            const events = calendar.eventsOn(calendar.absDayOf(d.year, doy));
            return { doy, past: doy < today, today: doy === today, holiday: !!c.days?.[i]?.holiday, event: !!events.length,
              tip: events.map(e => e.title).join(", ") };
          })
        };
      })
    }));

    const c = calendar.weekContent(week);
    const days = Array.from({ length: calendar.DAYS_PER_WEEK }, (_, i) => {
      const doy = (week * calendar.DAYS_PER_WEEK) + i;
      const content = c.days?.[i] ?? {};
      return {
        doy, n: doy + 1, name: content.name || calendar.dayName(i), holiday: !!content.holiday,
        today: doy === today, past: doy < today,
        day: content.day ?? [], night: content.night ?? [],
        scheduled: calendar.eventsOn(calendar.absDayOf(d.year, doy)),
        dayRecurring: calendar.recurringOn(i, "daylight"),
        nightRecurring: calendar.recurringOn(i, "nighttime")
      };
    });

    return {
      d, isGM: game.user.isGM, seasons,
      week: {
        n: week, label: calendar.weekLabel(week), ...c,
        weather: (c.weather ?? []).map((w, i) => ({ ...w, n: i + 1, current: (weather?.week === week) && (weather.index === i) })),
        days
      },
      hasContent: calendar.hasContent()
    };
  }

  static #onSelectWeek(event, target) {
    this.selected = Number(target.dataset.week);
    this.render();
  }

  static #onToday() {
    this.selected = null;
    this.render();
  }

  /** GM: move the date to a day, at daylight. */
  static async #onSetDate(event, target) {
    if ( !game.user.isGM ) return;
    const doy = Number(target.dataset.doy);
    const d = calendar.now();
    const label = `${calendar.dayName(doy % calendar.DAYS_PER_WEEK)}, ${calendar.weekLabel(Math.floor(doy / calendar.DAYS_PER_WEEK))}`;
    const content = `<p>Set the date to <b>${label}</b>, ${d.year}, at daylight?</p>`
      + "<p class=\"ds-hint\">Nothing is resolved for the days skipped: no dawn, no mending.</p>";
    const ok = await DialogV2.confirm({ window: { title: "Set the Date" }, classes: ["doomsong"], content });
    if ( ok ) await calendar.setDate({ year: d.year, dayOfYear: doy, phase: "daylight" });
  }
}
