import { SYSTEM_ID, SYSTEM_PATH } from "../config.mjs";
import * as calendar from "./calendar.mjs";
import * as catalog from "../helpers/catalog.mjs";
import { party } from "../helpers/guilds.mjs";
import { enrichChecks } from "../helpers/enrichers.mjs";
import { askUser, responsibleUser } from "../helpers/queries.mjs";
import * as gods from "../heresy/gods.mjs";
import { familiarOf } from "../heresy/familiar.mjs";
import * as gh from "../guild/guildhall.mjs";
import * as diseases from "../helpers/diseases.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));

/**
 * The dawn of a new day (p. 104), reviewed by the GM before it is applied:
 * - injuries On the Mend come a day closer to healing (p. 103); those that reach 0 are Healed;
 * - the dying flip the Doomcoin: crest, they gain 1 toughness; skull, they die (p. 87);
 * - those who did not eat or sleep must [endure, difficulty 5];
 * - everything that lasted "until dawn" ends;
 * - the week's weather may be rolled, and the week and the day announced.
 * Then the dawn is marked off and a summary is posted.
 */
export default class DawnReview extends HandlebarsApplicationMixin(ApplicationV2) {
  constructor(options = {}) {
    super(options);
    this.#build();
  }

  static DEFAULT_OPTIONS = {
    id: "ds-dawn",
    tag: "form",
    classes: ["doomsong", "ds-dawn"],
    window: { title: "Dawn", icon: "fa-solid fa-cloud-sun", resizable: true },
    position: { width: 640, height: "auto" },
    form: { handler: DawnReview.#onChange, submitOnChange: true, closeOnSubmit: false },
    actions: { apply: DawnReview.#onApply }
  };

  static PARTS = {
    body: { template: `${SYSTEM_PATH}/templates/time/dawn.hbs`, scrollable: [".dw-scroll"] }
  };

  /** Open the review (GM). */
  static open() {
    if ( !game.user.isGM ) return;
    const existing = foundry.applications.instances.get("ds-dawn");
    if ( existing ) return existing.render({ force: true });
    return new this().render({ force: true });
  }

  /** What the dawn will do, as checked in the form. */
  #build() {
    const d = calendar.now();
    const pcs = party();
    const log = calendar.dayLog(d.absDay - 1);
    this.date = d;
    this.mending = pcs.flatMap(a => a.items.filter(i => (i.type === "condition") && i.system.onTheMend).map(i => ({
      key: `${a.id}.${i.id}`, actorId: a.id, itemId: i.id, actor: a.name, name: i.name,
      days: i.system.mendDays ?? 0, heals: (i.system.mendDays ?? 0) <= 1, permanent: i.system.kind === "permanent",
      injury: i.system.kind !== "condition", apply: true
    })));
    this.dying = pcs.filter(a => (a.system.toughness.value <= 0) && !a.statuses.has("dead"))
      .map(a => ({ actorId: a.id, name: a.name, img: a.img, apply: true }));
    this.meals = pcs.map(a => ({
      actorId: a.id, name: a.name, img: a.img,
      ate: log ? log.ate.includes(a.id) : true,
      slept: log ? log.slept.includes(a.id) : true,
      dead: a.statuses.has("dead")
    })).filter(m => !m.dead);
    this.logged = !!log;
    this.#buildHeresy(pcs);
    // Diseases (Lord Have Mercy Upon Us, p. 42): each stage's dawn, and the countdown to the next check
    this.diseases = diseases.dawnRows(pcs);
    // The Guildhall: constructions finished, and what their sites bring (see guild/guildhall.mjs)
    this.guildNews = gh.dawnNews(d.absDay, game.settings.get(SYSTEM_ID, calendar.SETTINGS.dawn) ?? (d.absDay - 1));
    // Scheduled events that fall since the last dawn (a campaign tracker's completion…)
    this.scheduled = calendar.eventsBetween(game.settings.get(SYSTEM_ID, calendar.SETTINGS.dawn) ?? (d.absDay - 1), d.absDay);
    const week = calendar.weekContent(d.week);
    const day = week.days?.[d.weekday] ?? {};
    this.week = week;
    this.day = day;
    // Weather that lasts "until the end of the week" is not rolled again
    const current = game.settings.get(SYSTEM_ID, calendar.SETTINGS.weather);
    this.weatherLasts = (current?.week === d.week) && (current.day < d.absDay) && /until the end of the week/i.test(current.text ?? "");
    this.rollWeather = !!week.weather?.length && !this.weatherLasts;
    this.announceWeek = (d.weekday === 0) && !!(week.sign || week.prayer);
    this.announceDay = false;
  }

  /**
   * What dawn means for wycces (p. 166-191): a familiar a mile or more from its wycce dies with them;
   * a god's counter that reached its end kills (Rot); some gods empower at dawn (Toil, Panic's bonfire).
   */
  #buildHeresy(pcs) {
    const living = pcs.filter(a => !a.statuses.has("dead"));
    this.familiars = living.map(a => ({ a, f: familiarOf(a) }))
      .filter(({ a, f }) => f && !f.statuses.has("dead") && !a.system.wycce.tattoo)
      .map(({ a, f }) => ({ actorId: a.id, name: a.name, familiar: f.name, img: f.img, together: true }));
    this.counters = [];
    this.godDawns = [];
    for ( const a of living ) {
      const god = gods.get(gods.godOf(a)?.id);
      if ( !god ) continue;
      if ( god.counter && (a.system.wycce.counter >= god.counter.max) ) {
        this.counters.push({ actorId: a.id, name: a.name, label: god.counter.label, value: a.system.wycce.counter, text: god.counter.text, apply: true });
      }
      if ( god.dawn && gods.isAvowed(a) && (god.dawn.must || a.system.wycce.dawn) ) {
        this.godDawns.push({ actorId: a.id, name: a.name, god: god.title, label: god.dawn.label, must: !!god.dawn.must, apply: true });
      }
    }
    this.pendingDawn = living.filter(a => a.system.wycce.dawn).map(a => a.id);
  }

  /** @override */
  async _prepareContext() {
    const d = this.date;
    const weather = game.settings.get(SYSTEM_ID, calendar.SETTINGS.weather);
    return {
      d,
      mending: this.mending,
      dying: this.dying,
      meals: this.meals,
      logged: this.logged,
      hungry: this.meals.filter(m => !m.ate || !m.slept).length,
      week: this.week,
      day: { events: [...(this.day.day ?? []), ...(this.day.night ?? []).map(e => ({ ...e, night: true }))] },
      canWeather: !!this.week.weather?.length,
      weather: (weather?.week === d.week) ? weather : null,
      rollWeather: this.rollWeather,
      weatherLasts: this.weatherLasts,
      announceWeek: this.announceWeek,
      announceDay: this.announceDay,
      newWeek: d.weekday === 0,
      diseases: this.diseases,
      familiars: this.familiars,
      counters: this.counters,
      godDawns: this.godDawns,
      heresy: !!(this.familiars.length || this.counters.length || this.godDawns.length),
      scheduled: this.scheduled,
      guildNews: this.guildNews,
      hasGuildNews: !!(this.guildNews.completions.length || this.guildNews.events.length)
    };
  }

  static #onChange(event, form, formData) {
    const data = foundry.utils.expandObject(formData.object);
    for ( const m of this.mending ) m.apply = !!data.mend?.[m.actorId]?.[m.itemId];
    for ( const x of this.dying ) x.apply = !!data.dying?.[x.actorId];
    for ( const m of this.meals ) {
      m.ate = !!data.meal?.[m.actorId]?.ate;
      m.slept = !!data.meal?.[m.actorId]?.slept;
    }
    for ( const r of this.diseases ) r.apply = !!data.disease?.[r.actorId]?.[r.itemId];
    for ( const f of this.familiars ) f.together = !!data.familiar?.[f.actorId];
    for ( const c of this.counters ) c.apply = !!data.counter?.[c.actorId];
    for ( const g of this.godDawns ) g.apply = g.must || !!data.godDawn?.[g.actorId];
    for ( const c of this.guildNews.completions ) c.apply = !!data.guildDone?.[c.guildId];
    this.rollWeather = !!data.rollWeather;
    this.announceWeek = !!data.announceWeek;
    this.announceDay = !!data.announceDay;
    this.render();
  }

  /** Apply the dawn and post its summary. */
  static async #onApply(event, target) {
    target.disabled = true;
    const d = this.date;
    const sections = [];

    // Mending
    const mended = [];
    for ( const m of this.mending.filter(m => m.apply) ) {
      const actor = game.actors.get(m.actorId);
      const item = actor?.items.get(m.itemId);
      if ( !item ) continue;
      const left = Math.max(0, (item.system.mendDays ?? 0) - 1);
      const injury = item.system.kind !== "condition";
      if ( left > 0 ) {
        await item.update({ "system.mendDays": left });
        mended.push(`${esc(actor.name)}: <b>${esc(item.name)}</b> ${injury ? "heals" : "ends"} in ${left} ${left === 1 ? "day" : "days"}.`);
        continue;
      }
      await item.delete();
      if ( !injury ) mended.push(`${esc(actor.name)}: <b>${esc(item.name)}</b> ends.`);
      else if ( item.system.kind === "permanent" ) {
        const found = await catalog.findItem(["trait"], item.name);
        const data = found && !found.generic ? catalog.itemData(found.doc) : { type: "trait", name: item.name };
        await actor.createEmbeddedDocuments("Item", [data]);
        mended.push(`${esc(actor.name)}: <b>${esc(item.name)}</b> is Healed and becomes a trait.`);
      }
      else mended.push(`${esc(actor.name)}: <b>${esc(item.name)}</b> is Healed.`);
    }
    if ( mended.length ) sections.push(`<h4>On the Mend</h4><ul>${mended.map(l => `<li>${l}</li>`).join("")}</ul>`);

    // The dying flip the Doomcoin
    const flips = [];
    for ( const x of this.dying.filter(x => x.apply) ) {
      const actor = game.actors.get(x.actorId);
      if ( !actor ) continue;
      const roll = await new Roll("1dc").evaluate();
      if ( game.dice3d ) await game.dice3d.showForRoll(roll, game.user, true);
      if ( roll.total === 1 ) {
        await actor.modifyResource("toughness", 1);
        flips.push(`${esc(actor.name)} flips <b>crest</b> and clings to life (+1 toughness).`);
      }
      else {
        await actor.toggleStatusEffect("dead", { active: true });
        flips.push(`${esc(actor.name)} flips <b>skull</b> and dies in the night.`);
      }
    }
    if ( flips.length ) sections.push(`<h4>The Dying</h4><ul>${flips.map(l => `<li>${l}</li>`).join("")}</ul>`);

    await this.#applyHeresy();

    // Diseases
    const sick = await diseases.applyDawn(this.diseases);
    if ( sick.length ) sections.push(`<h4>Diseases</h4><ul>${sick.map(l => `<li>${l}</li>`).join("")}</ul>`);

    // The Guildhall: finished facilities are news for everyone; the sites' surprises are for the GM
    const built = [];
    for ( const c of this.guildNews.completions.filter(c => c.apply) ) {
      const guild = game.actors.get(c.guildId);
      const f = guild ? await gh.completeConstruction(guild) : null;
      if ( f ) built.push(`${esc(guild.name)}: the <b>${esc(f.name)}</b> is finished.`);
    }
    if ( built.length ) sections.push(`<h4>The Guildhall</h4><ul>${built.map(l => `<li>${l}</li>`).join("")}</ul>`);
    if ( this.guildNews.events.length ) {
      await ChatMessage.create({
        whisper: game.users.filter(u => u.isGM).map(u => u.id), speaker: { alias: "Dawn" },
        content: `<div class="doomsong ds-time-card ds-guildhall-card"><header><i class="fa-solid fa-eye-slash"></i><span class="blackletter">The Guildhall</span><small>for the GM</small></header>`
          + `<ul>${this.guildNews.events.map(e => `<li><b>${esc(e.site)}</b> (${esc(e.facility)}): ${esc(e.text)}</li>`).join("")}</ul></div>`
      });
    }

    // Scheduled events: the public ones in the summary, the GM's told to them alone
    const told = this.scheduled.filter(e => !e.gm);
    if ( told.length ) sections.unshift(`<h4>Come to Pass</h4><ul>${told.map(e => `<li class="event"><i class="${esc(e.icon)}"></i> <b>${esc(e.title)}.</b> ${enrichChecks(esc(e.text))}</li>`).join("")}</ul>`);
    const secret = this.scheduled.filter(e => e.gm);
    if ( secret.length ) {
      await ChatMessage.create({
        whisper: game.users.filter(u => u.isGM).map(u => u.id), speaker: { alias: "Dawn" },
        content: `<div class="doomsong ds-time-card ds-scheduled-card"><header><i class="fa-solid fa-eye-slash"></i><span class="blackletter">Come to Pass</span><small>for the GM</small></header>`
          + `<ul>${secret.map(e => `<li><i class="${esc(e.icon)}"></i> <b>${esc(e.title)}.</b> ${enrichChecks(esc(e.text))}</li>`).join("")}</ul></div>`
      });
    }

    // Those who did not eat or sleep must endure
    const endure = this.meals.filter(m => !m.ate || !m.slept).map(m => {
      const why = [!m.ate && "did not eat", !m.slept && "did not sleep"].filter(Boolean).join(" and ");
      const uuid = game.actors.get(m.actorId)?.uuid ?? "";
      return `<li data-actor-uuid="${uuid}"><b>${esc(m.name)}</b> ${why}: ${enrichChecks("[endure 5]")}</li>`;
    });
    if ( endure.length ) sections.push(`<h4>Hunger and Weariness</h4><ul>${endure.join("")}</ul>`);

    // Until dawn: the marks of death checks and healing since the last dawn
    for ( const actor of game.actors.filter(a => a.type === "character") ) {
      const dawn = actor.system.dawn;
      if ( dawn.resistedDeath || dawn.holdOut || dawn.healed ) {
        await actor.update({ "system.dawn": { resistedDeath: false, holdOut: false, healed: false } });
      }
    }

    // Weather
    if ( this.rollWeather && this.week.weather?.length ) {
      const roll = await new Roll(`1d${this.week.weather.length}`).evaluate();
      if ( game.dice3d ) await game.dice3d.showForRoll(roll, game.user, true);
      // Weather that "continues until a N is rolled" only ends on that result
      const current = game.settings.get(SYSTEM_ID, calendar.SETTINGS.weather);
      const until = (current?.week === d.week) && /until an? (\d) is rolled/i.exec(current.text ?? "");
      if ( until && (roll.total !== Number(until[1])) ) {
        await game.settings.set(SYSTEM_ID, calendar.SETTINGS.weather, { ...current, day: d.absDay });
        sections.unshift(`<p class="weather"><b>Weather (${roll.total}): ${esc(current.name)} continues.</b> ${esc(current.text)}</p>`);
      }
      else {
        const index = roll.total - 1;
        const w = this.week.weather[index];
        await game.settings.set(SYSTEM_ID, calendar.SETTINGS.weather, { day: d.absDay, week: d.week, index, name: w.name, text: w.text });
        sections.unshift(`<p class="weather"><b>Weather (${roll.total}): ${esc(w.heading)}</b> ${esc(w.text)}</p>`);
      }
    }

    // The week and the day
    if ( this.announceWeek ) {
      const w = this.week;
      const lines = [];
      if ( w.house || w.sign ) lines.push(`<p class="event"><b>${w.house ? `In the House of ${esc(w.house)} ${esc(w.rising ?? "")}` : ""}${w.house && w.sign ? ", " : ""}${w.sign ? `under the Sign of ${esc(w.sign)}` : ""}.</b></p>`);
      if ( w.prayer ) lines.push(`<p class="event"><em>${esc(w.prayer)}</em></p>`);
      sections.unshift(...lines);
    }
    if ( this.announceDay ) {
      const events = [...(this.day.day ?? []), ...(this.day.night ?? [])];
      if ( events.length ) sections.push(`<h4>Today</h4><ul>${events.map(e => `<li class="event"><b>${esc(e.heading)}</b> ${esc(e.text)}</li>`).join("")}</ul>`);
    }

    await calendar.resolveDawn();
    const content = `<div class="doomsong ds-time-card"><header><i class="fa-solid fa-cloud-sun"></i><span class="blackletter">Dawn</span>`
      + `<small>${esc(d.dayName)}, ${esc(d.dayLabel)}, ${d.year}</small></header>`
      + (sections.length ? sections.join("") : "<p>A new day begins.</p>") + "</div>";
    await ChatMessage.create({ content, speaker: { alias: "Dawn" } });
    await this.close();
  }

  /** The wycces' dawn: told only to the GM and their players, for heresy is a secret. */
  async #applyHeresy() {
    const lines = [];
    const told = new Set();
    // Separated from their familiar: both die
    for ( const f of this.familiars.filter(f => !f.together) ) {
      const actor = game.actors.get(f.actorId);
      if ( !actor ) continue;
      told.add(actor);
      // The bond takes the familiar with them (see heresy/familiar.mjs)
      await actor.toggleStatusEffect("dead", { active: true, overlay: true });
      lines.push(`<b>${esc(actor.name)}</b> and ${esc(f.familiar)} were a mile or more apart at dawn: both die.`);
    }
    // A counter at its end
    for ( const c of this.counters.filter(c => c.apply) ) {
      const actor = game.actors.get(c.actorId);
      if ( !actor || actor.statuses.has("dead") ) continue;
      told.add(actor);
      await actor.toggleStatusEffect("dead", { active: true, overlay: true });
      lines.push(`<b>${esc(actor.name)}</b> (${esc(c.label)} ${c.value}): ${esc(c.text)}`);
    }
    // Gods who empower at dawn: the Advancement window opens on the player's screen
    for ( const g of this.godDawns.filter(g => g.apply) ) {
      const actor = game.actors.get(g.actorId);
      if ( !actor || actor.statuses.has("dead") ) continue;
      told.add(actor);
      lines.push(`<b>${esc(actor.name)}</b>: ${esc(g.label)} (${esc(g.god)}).`);
      const user = responsibleUser(actor);
      if ( !user || user.isSelf ) doomsong.apps.Advancement.open(actor, { dawn: true });
      else askUser(user, "openAdvancement", { uuid: actor.uuid, dawn: true }, { timeout: 10000 }).catch(() => {
        ui.notifications.warn(`${user.name} did not open the Advancement window for ${actor.name}.`);
      });
    }
    for ( const id of this.pendingDawn ) await game.actors.get(id)?.update({ "system.wycce.dawn": "" });
    if ( !lines.length ) return;
    const whisper = game.users.filter(u => u.isGM || [...told].some(a => a.testUserPermission(u, "OWNER"))).map(u => u.id);
    await ChatMessage.create({
      whisper, speaker: { alias: "Dawn" },
      content: `<div class="doomsong ds-time-card ds-heresy-card"><header><i class="fa-solid fa-eye"></i><span class="blackletter">Heresy</span><small>at dawn</small></header>`
        + `<ul>${lines.map(l => `<li>${l}</li>`).join("")}</ul></div>`
    });
  }
}
