import { SYSTEM_PATH } from "../config.mjs";
import * as trackers from "./trackers.mjs";
import * as catalog from "../helpers/catalog.mjs";
import { enrichChecks } from "../helpers/enrichers.mjs";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

/**
 * A campaign tracker, for the GM (see campaign/trackers.mjs): its entries down the side, the chosen one in
 * full (where it is, how it ends, who touched it first, what ending it brings), and how far the campaign has got.
 */
export default class TrackerApp extends HandlebarsApplicationMixin(ApplicationV2) {
  constructor({ tracker, ...options } = {}) {
    super(options);
    this.tracker = tracker;
    const state = trackers.stateOf(tracker);
    // The first entry still open, or the first
    this.selected = (tracker.entries.find(e => !tracker.states.find(s => s.id === trackers.entryState(tracker, e, state).state)?.done)
      ?? tracker.entries[0])?.id ?? null;
    this.toucher = "";
  }

  static DEFAULT_OPTIONS = {
    classes: ["doomsong", "ds-tracker"],
    tag: "form",
    window: { resizable: true },
    position: { width: 920, height: 740 },
    form: { handler: TrackerApp.#onChange, submitOnChange: true, closeOnSubmit: false },
    actions: {
      select: TrackerApp.#onSelect,
      setState: TrackerApp.#onSetState,
      touch: TrackerApp.#onTouch,
      untouch: TrackerApp.#onUntouch,
      reset: TrackerApp.#onReset
    }
  };

  static PARTS = {
    body: { template: `${SYSTEM_PATH}/templates/campaign/tracker.hbs`, scrollable: [".tk-list", ".tk-detail"] }
  };

  /** Open a tracker by id (GM). */
  static open(id) {
    if ( !game.user.isGM ) return ui.notifications.warn("Only the GM can open the campaign trackers.");
    const tracker = trackers.get(id);
    if ( !tracker ) return ui.notifications.warn(`No campaign tracker "${id}": a content module must provide it.`);
    const appId = `ds-tracker-${tracker.id}`;
    const existing = foundry.applications.instances.get(appId);
    if ( existing ) return existing.render({ force: true });
    return new this({ tracker, id: appId, window: { icon: tracker.icon } }).render({ force: true });
  }

  /** @override */
  get title() {
    return this.tracker.title;
  }

  /** @override */
  async _prepareContext() {
    const t = this.tracker;
    const state = trackers.stateOf(t);
    const progress = trackers.progress(t, state);
    const stateDef = id => t.states.find(s => s.id === id) ?? t.states[0];
    const entries = t.entries.map(e => {
      const s = trackers.entryState(t, e, state);
      const def = stateDef(s.state);
      return { id: e.id, name: e.name, img: e.img, state: def.id, stateLabel: def.label, icon: def.icon, done: !!def.done, active: e.id === this.selected };
    });
    const doneState = t.states.find(s => s.done);
    const context = {
      tracker: {
        title: t.title, intro: enrichChecks(t.intro ?? ""), entryLabel: t.entryLabel, entryNoun: t.entryLabel.toLowerCase(),
        cite: t.book ? `${t.book}${t.page ? `, p. ${t.page}` : ""}` : "",
        doneLabel: (doneState?.label ?? "done").toLowerCase(),
        labels: { location: "Where", ritual: "How it ends", prophecy: "Vision", consequences: `Once ${(doneState?.label ?? "done").toLowerCase()}`, ...(t.labels ?? {}) }
      },
      entries,
      pips: entries.map(e => ({ done: e.done, name: e.name })),
      progress,
      complete: progress.complete ? { ...progress.complete, label: trackers.dayLabel(progress.complete.day), title: t.complete?.title ?? "", icon: t.complete?.icon ?? t.icon } : null,
      completeDef: t.complete ? { title: t.complete.title, text: enrichChecks(t.complete.text ?? ""), formula: t.complete.formula, unit: t.complete.unit } : null
    };
    const entry = t.entries.find(e => e.id === this.selected);
    if ( !entry ) return context;
    const s = trackers.entryState(t, entry, state);
    const def = stateDef(s.state);
    await catalog.loadCatalog();
    const ability = entry.ability ? catalog.lookup(["ability"], entry.ability)?.entry : null;
    const characters = game.actors.filter(a => a.type === "character").sort((a, b) => a.name.localeCompare(b.name));
    const holder = s.holder ? await foundry.utils.fromUuid(s.holder) : null;
    context.entry = {
      ...entry,
      text: enrichChecks(entry.text ?? ""),
      location: enrichChecks(entry.location ?? ""),
      ritual: enrichChecks(entry.ritual ?? ""),
      prophecy: entry.prophecy ?? "",
      states: t.states.map(x => ({ ...x, active: x.id === def.id })),
      state: def,
      day: s.day !== null ? trackers.dayLabel(s.day) : "",
      showHolder: !!def.holder,
      holder: s.holder,
      holderName: holder?.name ?? "",
      characters: characters.map(a => ({ uuid: a.uuid, name: a.name })),
      ability: entry.ability ? { name: entry.ability, link: ability ? await foundry.applications.ux.TextEditor.implementation.enrichHTML(`@UUID[${ability.uuid}]{${entry.ability}}`) : entry.ability, missing: !ability } : null,
      touched: s.touched,
      toucher: this.toucher,
      consequences: trackers.consequencesOf(t, entry),
      revealed: !!def.done
    };
    context.first = t.first ?? null;
    context.consequenceLabels = t.consequences;
    return context;
  }

  static #onChange(event, form, formData) {
    const data = formData.object;
    if ( "toucher" in data ) this.toucher = data.toucher ?? "";
    if ( (event.target?.name === "holder") && this.selected ) trackers.setHolder(this.tracker, this.selected, data.holder ?? "");
  }

  static #onSelect(event, target) {
    this.selected = target.dataset.entry;
    this.toucher = "";
    this.render();
  }

  static async #onSetState(event, target) {
    target.disabled = true;
    try {
      await trackers.setState(this.tracker, this.selected, target.dataset.state);
    } finally {
      target.disabled = false;
    }
  }

  static async #onTouch(event, target) {
    const actor = this.toucher ? await foundry.utils.fromUuid(this.toucher) : null;
    if ( !actor ) return ui.notifications.warn("Choose the character who touched it first.");
    target.disabled = true;
    await trackers.touch(this.tracker, this.selected, actor);
    this.toucher = "";
  }

  static async #onUntouch() {
    await trackers.untouch(this.tracker, this.selected);
  }

  static async #onReset() {
    const ok = await DialogV2.confirm({
      window: { title: `Start Over: ${this.tracker.title}` }, classes: ["doomsong"],
      content: `<p>Put every ${this.tracker.entryLabel.toLowerCase()} back in its first state and forget who touched them?</p>`
        + "<p class=\"ds-hint\">Abilities already gained stay on the sheets. A scheduled completion is taken off the calendar.</p>"
    });
    if ( ok ) await trackers.reset(this.tracker);
  }
}
