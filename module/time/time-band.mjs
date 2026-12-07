import { SYSTEM_ID, SYSTEM_PATH } from "../config.mjs";
import * as calendar from "./calendar.mjs";
import { enrichChecks } from "../helpers/enrichers.mjs";
import * as trackers from "../campaign/trackers.mjs";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

/**
 * The band at the top of the screen: the day, the phase, the week's star sign and house, tonight's moon or
 * event, and the weather. The GM moves time from it: resolve the dawn, spend downtime, travel, pass time.
 */
export default class TimeBand extends HandlebarsApplicationMixin(ApplicationV2) {

  static DEFAULT_OPTIONS = {
    id: "ds-time-band",
    classes: ["doomsong", "ds-time-band"],
    window: { frame: false, positioned: false },
    actions: {
      openCalendar: TimeBand.#onOpenCalendar,
      dawn: TimeBand.#onDawn,
      downtime: TimeBand.#onDowntime,
      travel: TimeBand.#onTravel,
      passTime: TimeBand.#onPassTime,
      openTracker: TimeBand.#onOpenTracker
    }
  };

  static PARTS = {
    band: { template: `${SYSTEM_PATH}/templates/time/band.hbs` }
  };

  /** The band, once shown. */
  static instance = null;

  /** Show, refresh or hide the band, as the setting says. */
  static refresh() {
    const show = game.settings.get(SYSTEM_ID, calendar.SETTINGS.band);
    if ( !show ) return this.instance?.close();
    this.instance ??= new this();
    return this.instance.render({ force: true });
  }

  /** @override: sit at the top of the interface, above the scene navigation. */
  _insertElement(element) {
    const top = document.getElementById("ui-top");
    if ( top ) top.prepend(element);
    else document.body.append(element);
  }

  /** @override */
  _onClose(options) {
    super._onClose(options);
    if ( TimeBand.instance === this ) TimeBand.instance = null;
  }

  /** @override */
  async _prepareContext() {
    const d = calendar.now();
    const week = calendar.weekContent(d.week);
    const day = week.days?.[d.weekday] ?? {};
    const weather = game.settings.get(SYSTEM_ID, calendar.SETTINGS.weather);
    const tonight = (day.night ?? [])[0];
    const isGM = game.user.isGM;
    return {
      d,
      isGM,
      phaseIcon: d.dawnPending ? "fa-cloud-sun" : (d.phase === "daylight" ? "fa-sun" : "fa-moon"),
      phaseLabel: d.dawnPending ? "Dawn" : (d.phase === "daylight" ? "Daylight" : "Nighttime"),
      sign: week.sign ? { name: week.sign, tip: week.signText ?? "" } : null,
      house: week.house ? `House of ${week.house}${week.rising ? ` ${week.rising}` : ""}` : null,
      tonight: tonight ? { title: tonight.title, tip: tonight.text } : null,
      recurring: d.dawnPending ? [] : calendar.recurringOn(d.weekday, d.phase),
      weather: (weather?.week === d.week) && weather.name ? { name: weather.name, tip: weather.text } : null,
      events: calendar.eventsOn(d.absDay),
      trackers: isGM ? trackers.all().map(t => ({ id: t.id, title: t.title, icon: t.icon })) : [],
      nextLabel: d.phase === "daylight" ? "To nighttime" : "To the next dawn"
    };
  }

  static #onOpenTracker(event, target) {
    return doomsong.apps.TrackerApp.open(target.dataset.tracker);
  }

  static #onOpenCalendar() {
    return doomsong.apps.CalendarApp.open();
  }

  static #onDawn() {
    return doomsong.apps.DawnReview.open();
  }

  static #onDowntime() {
    return doomsong.apps.Downtime.open();
  }

  /** A day's travel (p. 120): time passes; a [navigate] may be needed through the wilderness. */
  static async #onTravel() {
    if ( !game.user.isGM ) return;
    const d = calendar.now();
    const ok = await DialogV2.confirm({
      window: { title: "Travel", icon: "fa-solid fa-route" },
      classes: ["doomsong"],
      content: `<p>The party travels through the ${d.phase}. Time moves on to ${d.phase === "daylight" ? "nighttime" : "the next dawn"}.</p>`
        + "<p class=\"ds-hint\">Through unmarked wilderness, the GM may ask for a [navigate] check (difficulty 5, +2 on a first visit).</p>"
    });
    if ( !ok ) return;
    await ChatMessage.create({
      content: `<div class="doomsong ds-time-card"><header><i class="fa-solid fa-route"></i><span class="blackletter">Travel</span>`
        + `<small>${d.dayName}, ${d.phase}</small></header><p>The party travels on. ${enrichChecks("[navigate]")}</p></div>`,
      speaker: { alias: "Travel" }
    });
    await calendar.advancePhase({ reason: "travel" });
  }

  static async #onPassTime() {
    if ( !game.user.isGM ) return;
    await calendar.advancePhase({ reason: "time" });
  }
}
