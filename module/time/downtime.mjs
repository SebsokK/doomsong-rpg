import { SYSTEM_ID, SYSTEM_PATH } from "../config.mjs";
import * as calendar from "./calendar.mjs";
import { askUser, responsibleUser } from "../helpers/queries.mjs";
import { party } from "../helpers/guilds.mjs";
import { enrichChecks } from "../helpers/enrichers.mjs";
import * as catalog from "../helpers/catalog.mjs";
import { allFacilities, actorHasFacility, facilitiesOf } from "../guild/guildhall.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));
const FLAG_PROJECT = "project";

/* -------------------------------------------- */
/*  What a character can do                     */
/* -------------------------------------------- */

/** The rations a character carries, best first. */
export function rationsOf(actor) {
  return actor.items.filter(i => (i.type === "gear") && /\bration/i.test(i.name) && (i.system.quantity > 0))
    .sort((a, b) => (/\bfine\b/i.test(b.name) - /\bfine\b/i.test(a.name)) || a.name.localeCompare(b.name))
    .map(i => ({ id: i.id, name: i.name, quantity: i.system.quantity, fine: /\bfine\b/i.test(i.name) }));
}

/** The psychological conditions a Hobby can remove. */
export function psychologicalOf(actor) {
  const names = CONFIG.DOOMSONG.DOWNTIME_CONDITIONS.psychological.map(n => n.toLowerCase());
  return actor.items.filter(i => (i.type === "condition") && (i.system.kind === "condition")
    && names.includes(i.name.toLowerCase())).map(i => ({ id: i.id, name: i.name }));
}

/** The injuries surgery can treat: those not On the Mend. */
function injuriesOf(actor) {
  return actor.items.filter(i => (i.type === "condition") && ["injury", "permanent"].includes(i.system.kind));
}

/** A character's project: {name, days}, or null. */
function projectOf(actor) {
  const p = actor.getFlag(SYSTEM_ID, FLAG_PROJECT);
  return p?.name ? p : null;
}

/**
 * Can a character perform a task? `requires`: `{ability}` or `{trait}` they must have, `{lacksTrait}` they must not
 * have, `{facility}` built at their guild's Guildhall.
 */
function meetsRequirement(actor, requires) {
  if ( !requires ) return true;
  const has = (type, name) => actor.items.some(i => (i.type === type) && (i.name.toLowerCase() === name.toLowerCase()));
  return (!requires.ability || has("ability", requires.ability)) && (!requires.trait || has("trait", requires.trait))
    && (!requires.lacksTrait || !has("trait", requires.lacksTrait))
    && (!requires.facility || actorHasFacility(actor, requires.facility));
}

/**
 * Every downtime task: the system's (CONFIG.DOOMSONG.DOWNTIME_TASKS) and those the Guildhall's facilities offer
 * (`downtime` of a facility: `{id, label, hint, trait, xp}` gains a trait for xp, lh:69).
 */
export function allTasks() {
  const tasks = { ...CONFIG.DOOMSONG.DOWNTIME_TASKS };
  for ( const f of allFacilities() ) {
    (f.downtime ?? []).forEach((t, i) => {
      tasks[`fac-${f.id}-${t.id ?? i}`] = {
        label: t.label, icon: t.icon ?? f.icon ?? "fa-solid fa-landmark", hint: t.hint ?? "",
        effect: t.trait ? "gainTrait" : (t.effect ?? null), trait: t.trait, xp: t.xp ?? 0,
        requires: { facility: f.id, ...(t.trait ? { lacksTrait: t.trait } : {}), ...(t.requires ?? {}) }
      };
    });
  }
  return tasks;
}

/** The bonuses of the Guildhall's facilities while the party spends downtime there (`guildhall` of a facility). */
function guildhallBonuses(actor) {
  const built = facilitiesOf(actor);
  return allFacilities().filter(f => built.has(f.id) && f.guildhall)
    .map(f => ({ ...f.guildhall, facility: f, label: `${f.name}: ${f.guildhall.label ?? ""}`.replace(/: $/, "") }));
}

/** Everything a downtime row needs to offer a character, sent to the player's prompt too. */
export function choicesFor(actor, pcs) {
  const project = projectOf(actor);
  return {
    actorId: actor.id, name: actor.name, img: actor.img,
    tasks: Object.entries(allTasks()).filter(([, t]) => meetsRequirement(actor, t.requires))
      .map(([id, t]) => ({ id, label: t.label, icon: t.icon, hint: t.hint, detail: !!t.detail })),
    rations: rationsOf(actor),
    conditions: psychologicalOf(actor),
    patients: pcs.filter(a => injuriesOf(a).some(i => !i.system.onTheMend)).map(a => ({ id: a.id, name: a.name })),
    project: project ? { name: project.name, days: project.days } : null,
    exhausted: actor.hasCondition(CONFIG.DOOMSONG.DOWNTIME_CONDITIONS.exhausted),
    ateToday: (calendar.dayLog(calendar.now().absDay)?.ate ?? []).includes(actor.id),
    endureLoss: actor.system.endureLoss ?? 0
  };
}

/** A fresh choice: no task yet, eating the first ration if there is one (unless they ate earlier today). */
function blankChoice(actor) {
  const ate = (calendar.dayLog(calendar.now().absDay)?.ate ?? []).includes(actor.id);
  return { task: "", detail: "", forgo: false, eat: ate ? "" : (rationsOf(actor)[0]?.id ?? ""), conditionId: "", patientId: "", projectName: "", projectDays: null };
}

/* -------------------------------------------- */

/**
 * Downtime (p. 105), run by the GM: every character sleeps (or not) and performs one task, then time passes
 * from daylight to nighttime or nighttime to dawn. Players choose their task on their own screen.
 */
export default class Downtime extends HandlebarsApplicationMixin(ApplicationV2) {
  constructor(options = {}) {
    super(options);
    const pcs = party().filter(a => !a.statuses.has("dead"));
    this.rows = new Map(pcs.map(a => [a.id, { ...blankChoice(a), status: "idle" }]));
    this.host = false;
    this.guildhall = false;
    this.advance = true;
  }

  static DEFAULT_OPTIONS = {
    id: "ds-downtime",
    tag: "form",
    classes: ["doomsong", "ds-downtime"],
    window: { title: "Downtime", icon: "fa-solid fa-campground", resizable: true },
    position: { width: 820, height: "auto" },
    form: { handler: Downtime.#onChange, submitOnChange: true, closeOnSubmit: false },
    actions: {
      ask: Downtime.#onAsk,
      resolve: Downtime.#onResolve
    }
  };

  static PARTS = {
    body: { template: `${SYSTEM_PATH}/templates/time/downtime.hbs`, scrollable: [".dt-scroll"] }
  };

  /** Open the window (GM only). */
  static open() {
    if ( !game.user.isGM ) return ui.notifications.warn("Only a Gamemaster can run downtime.");
    const existing = foundry.applications.instances.get("ds-downtime");
    if ( existing ) return existing.render({ force: true });
    return new this().render({ force: true });
  }

  #resolved = false;

  /** The characters still in the window. */
  get characters() {
    return [...this.rows.keys()].map(id => game.actors.get(id)).filter(Boolean);
  }

  /** @override */
  async _prepareContext() {
    const pcs = this.characters;
    const d = calendar.now();
    const tasks = allTasks();
    const rows = pcs.map(a => {
      const row = this.rows.get(a.id);
      const c = choicesFor(a, pcs);
      const user = responsibleUser(a);
      const task = tasks[row.task];
      return {
        ...c, ...row,
        taskLabel: task?.label, taskIcon: task?.icon, taskHint: task?.hint, hasDetail: !!task?.detail,
        tasks: c.tasks.map(t => ({ ...t, sel: t.id === row.task })),
        rations: c.rations.map(r => ({ ...r, sel: r.id === row.eat })),
        conditions: c.conditions.map(x => ({ ...x, sel: x.id === row.conditionId })),
        patients: c.patients.map(x => ({ ...x, sel: x.id === row.patientId })),
        isHobby: row.task === "hobby", isSurgery: row.task === "surgery", isProject: row.task === "project",
        player: (user && !user.isGM) ? { name: user.name, color: user.color?.css } : null,
        canAsk: !!(user && !user.isGM && user.active),
        asking: row.status === "asking",
        statusLabel: { asking: "Choosing…", answered: "Chosen", declined: "Left to the GM", timeout: "No answer" }[row.status] ?? ""
      };
    });
    return {
      d,
      phaseLabel: d.phase === "daylight" ? "Daylight" : "Nighttime",
      nextLabel: d.phase === "daylight" ? "nighttime" : "the next dawn",
      rows,
      host: this.host,
      guildhall: this.guildhall,
      guildhallBonuses: [...new Set(pcs.flatMap(a => guildhallBonuses(a).map(b => b.label)))],
      hasGuildhall: pcs.some(a => facilitiesOf(a).size),
      advance: this.advance,
      waiting: rows.some(r => r.asking),
      canAskAny: rows.some(r => r.canAsk && !r.asking && (r.status !== "answered")),
      ready: rows.length && rows.every(r => r.task),
      cooks: rows.filter(r => r.task === "cook").length,
      camp: rows.some(r => r.task === "makeCamp")
    };
  }

  /** Keep the choices made in the form. */
  static #onChange(event, form, formData) {
    const data = foundry.utils.expandObject(formData.object);
    for ( const [id, row] of this.rows ) {
      const d = data.pc?.[id];
      if ( !d ) continue;
      const changed = (d.task ?? "") !== row.task;
      Object.assign(row, {
        task: d.task ?? "", detail: d.detail ?? "", forgo: !!d.forgo, eat: d.eat ?? row.eat,
        conditionId: d.conditionId ?? "", patientId: d.patientId ?? "",
        projectName: d.projectName ?? row.projectName,
        projectDays: ((d.projectDays ?? "") !== "") && Number.isFinite(Number(d.projectDays)) ? Number(d.projectDays) : null
      });
      if ( changed && (row.status === "asking") ) row.status = "answered";
    }
    this.host = !!data.host;
    this.guildhall = !!data.guildhall;
    this.advance = !!data.advance;
    this.render();
  }

  /** Ask the connected players to choose their characters' tasks. */
  static #onAsk() {
    const pcs = this.characters;
    for ( const actor of pcs ) {
      const row = this.rows.get(actor.id);
      const user = responsibleUser(actor);
      if ( !user?.active || user.isGM || (row.status === "asking") || (row.status === "answered") ) continue;
      row.status = "asking";
      const current = { task: row.task, detail: row.detail, forgo: row.forgo, eat: row.eat, conditionId: row.conditionId, patientId: row.patientId };
      askUser(user, "downtime", { choices: choicesFor(actor, pcs), current, host: this.host }, { timeout: 5 * 60 * 1000 })
        .then(answer => {
          if ( this.#resolved ) return;
          if ( answer?.task ) Object.assign(row, Downtime.#clean(answer), { status: "answered" });
          else row.status = "declined";
        })
        .catch(() => { if ( !this.#resolved ) row.status = "timeout"; })
        .finally(() => { if ( !this.#resolved && this.rendered ) this.render(); });
    }
    this.render();
  }

  /** Keep only the expected fields of a player's answer. */
  static #clean(a) {
    return {
      task: String(a.task ?? ""), detail: String(a.detail ?? ""), forgo: !!a.forgo, eat: String(a.eat ?? ""),
      conditionId: String(a.conditionId ?? ""), patientId: String(a.patientId ?? ""),
      projectName: String(a.projectName ?? ""), projectDays: Number.isFinite(a.projectDays) ? a.projectDays : null
    };
  }

  /* -------------------------------------------- */
  /*  Resolution                                  */
  /* -------------------------------------------- */

  /** Resolve every task, record who ate and slept, tell the table, and let time pass. */
  static async #onResolve(event, target) {
    const pcs = this.characters;
    const rows = pcs.map(a => ({ actor: a, row: this.rows.get(a.id) }));
    if ( rows.some(r => !r.row.task) ) return ui.notifications.warn("Every character needs a task.");
    this.#resolved = true;
    target.disabled = true;
    const tasks = allTasks();
    const notes = new Map(pcs.map(a => [a.id, []]));
    const note = (actor, text) => notes.get(actor.id).push(text);
    const { starving, exhausted } = CONFIG.DOOMSONG.DOWNTIME_CONDITIONS;

    // Who eats, and who sleeps
    const eaters = [];
    for ( const { actor, row } of rows ) {
      if ( this.host || (row.eat === "host") ) { eaters.push(actor); note(actor, "Eats a meal provided."); }
      else if ( row.eat ) {
        const item = actor.items.get(row.eat);
        if ( !item ) continue;
        const left = item.system.quantity - 1;
        if ( left > 0 ) await item.update({ "system.quantity": left });
        else await item.delete();
        eaters.push(actor);
        note(actor, `Eats a ration (${esc(item.name)}${left > 0 ? `, ${left} left` : ", the last one"}).`
          + (/\bfine\b/i.test(item.name) ? " Fine rations may remove a psychological condition." : ""));
      }
    }
    for ( const actor of eaters ) {
      if ( await actor.regainMaxToughness() ) note(actor, "Regains 1 max toughness lost to hunger.");
      else if ( await actor.removeCondition(starving) ) note(actor, `No longer ${starving}.`);
    }
    const sleepers = rows.filter(r => !r.row.forgo).map(r => r.actor);
    for ( const { actor, row } of rows ) if ( row.forgo ) note(actor, "Forgoes sleep: their checks are focused.");

    // The tasks
    const links = [];
    for ( const { actor, row } of rows ) {
      const task = tasks[row.task];
      switch ( task?.effect ) {
        case "rest":
          if ( await actor.regainMaxToughness() ) note(actor, "Rests and regains 1 max toughness.");
          else if ( await actor.removeCondition(exhausted) ) note(actor, `Rests: no longer ${exhausted}.`);
          else {
            await actor.modifyResource("toughness", 1);
            note(actor, "Rests: +1 toughness.");
          }
          break;
        case "hobby": {
          const item = actor.items.get(row.conditionId ?? "") ?? actor.items.get(psychologicalOf(actor)[0]?.id ?? "");
          if ( item ) {
            await item.delete();
            note(actor, `Takes their mind off things: no longer ${esc(item.name)}.`);
          }
          break;
        }
        case "project": {
          const current = projectOf(actor);
          const name = row.projectName?.trim() || current?.name || row.detail || "Project";
          const total = row.projectDays ?? current?.days ?? null;
          if ( total === null ) {
            note(actor, `Works on <b>${esc(name)}</b>.`);
            break;
          }
          const days = Math.max(0, total - 1);
          if ( days > 0 ) {
            await actor.setFlag(SYSTEM_ID, FLAG_PROJECT, { name, days });
            note(actor, `Works on <b>${esc(name)}</b>: ${days} ${days === 1 ? "day" : "days"} left.`);
          }
          else {
            await actor.unsetFlag(SYSTEM_ID, FLAG_PROJECT);
            note(actor, `Completes <b>${esc(name)}</b>!`);
          }
          break;
        }
        case "forage": {
          const difficulty = 3 + Math.max(0, pcs.length - 1);
          links.push({ actor, html: `forages: ${enrichChecks(`[forage ${difficulty}]`)}` });
          break;
        }
        case "surgery": {
          const patient = game.actors.get(row.patientId || choicesFor(actor, pcs).patients[0]?.id || "");
          const others = patient ? Math.max(0, injuriesOf(patient).length - 1) : 0;
          links.push({ actor, html: `operates${patient ? ` on <b>${esc(patient.name)}</b>` : ""}: ${enrichChecks(`[surgery ${5 + others}]`)}` });
          break;
        }
        case "advancement":
          this.#openAdvancement(actor);
          break;
        case "hex":
          this.#openHex(actor);
          note(actor, "Weaves a hex.");
          break;
        case "gainTrait": {
          if ( actor.items.some(i => (i.type === "trait") && (i.name.toLowerCase() === task.trait.toLowerCase())) ) break;
          if ( (actor.system.xp ?? 0) < task.xp ) {
            note(actor, `Lacks the ${task.xp}xp to gain the ${esc(task.trait)} trait.`);
            break;
          }
          if ( task.xp ) await actor.modifyXp(-task.xp);
          const found = await catalog.findItem(["trait"], task.trait);
          await actor.createEmbeddedDocuments("Item", [found && !found.generic ? catalog.itemData(found.doc) : { type: "trait", name: task.trait }]);
          note(actor, `Gains the <b>${esc(task.trait)}</b> trait${task.xp ? ` (−${task.xp}xp)` : ""}.`);
          break;
        }
      }
      // At the Guildhall: what its facilities offer besides the task (the Tavern eases the mind, lh:69)
      if ( this.guildhall ) {
        for ( const bonus of guildhallBonuses(actor) ) {
          if ( bonus.removeCondition === "psychological" ) {
            const kept = row.task === "hobby" ? (row.conditionId || psychologicalOf(actor)[0]?.id) : null;
            const item = psychologicalOf(actor).map(c => actor.items.get(c.id)).find(i => i && (i.id !== kept));
            if ( item ) {
              await item.delete();
              note(actor, `${esc(bonus.facility.name)}: no longer ${esc(item.name)}.`);
            }
          }
        }
      }
    }

    // Shared benefits: the cook's meal and the camp
    const cooks = rows.filter(r => tasks[r.row.task]?.effect === "cook").map(r => r.actor);
    if ( cooks.length ) {
      const skilled = cooks.some(c => c.items.some(i => (i.type === "trait") && /^cook\b/i.test(i.name)));
      const gain = skilled ? 2 : 1;
      for ( const actor of eaters ) {
        await actor.modifyResource("toughness", gain);
        note(actor, `Enjoys ${esc(cooks.map(c => c.name).join(" and "))}’s cooking: +${gain} toughness.`);
      }
    }
    if ( rows.some(r => tasks[r.row.task]?.effect === "makeCamp") ) {
      for ( const actor of sleepers ) {
        await actor.modifyResource("toughness", 1);
        note(actor, "Sleeps in a good camp: +1 toughness.");
      }
    }

    // Record the day for the next dawn (an earlier downtime the same day may already have fed someone)
    await calendar.logDay({ ate: eaters.map(a => a.id), slept: sleepers.map(a => a.id) });
    const fed = calendar.dayLog(calendar.now().absDay)?.ate ?? [];

    // Tell the table
    const d = calendar.now();
    const items = rows.map(({ actor, row }) => {
      const task = tasks[row.task];
      const detail = row.detail?.trim() ? `: <em>${esc(row.detail.trim())}</em>` : "";
      const link = links.find(l => l.actor === actor);
      const extra = [...notes.get(actor.id), ...(link ? [`${esc(actor.name)} ${link.html}`] : [])];
      return `<li data-actor-uuid="${actor.uuid}"><img src="${esc(actor.img)}" alt=""><div>`
        + `<b>${esc(actor.name)}</b> <span class="task"><i class="${task?.icon ?? "fa-solid fa-circle"}"></i> ${esc(task?.label ?? row.task)}</span>${detail}`
        + (extra.length ? `<small>${extra.join(" ")}</small>` : "") + `</div></li>`;
    });
    const hungry = rows.filter(r => !fed.includes(r.actor.id)).map(r => esc(r.actor.name));
    const content = `<div class="doomsong ds-time-card ds-downtime-card"><header><i class="fa-solid fa-campground"></i>`
      + `<span class="blackletter">Downtime</span><small>${esc(d.dayName)}, ${d.phase === "daylight" ? "daylight" : "nighttime"}</small></header>`
      + `<ul class="tasks">${items.join("")}</ul>`
      + (hungry.length ? `<p class="dw-warn">Not eating today: ${hungry.join(", ")}. They must endure at dawn unless they eat.</p>` : "")
      + "</div>";
    await ChatMessage.create({ content, speaker: { alias: "Downtime" } });

    if ( this.advance ) await calendar.advancePhase({ reason: "downtime" });
    await this.close();
  }

  /** Open the Advancement window on the screen of the character's player (or here). */
  #openAdvancement(actor) {
    const user = responsibleUser(actor);
    if ( !user || user.isSelf ) return doomsong.apps.Advancement.open(actor);
    askUser(user, "openAdvancement", { uuid: actor.uuid }, { timeout: 10000 }).catch(() => {
      ui.notifications.warn(`${user.name} did not open the Advancement window for ${actor.name}: open it from their sheet.`);
    });
  }

  /** Open the hex crafting window on the screen of the character's player (or here). */
  #openHex(actor) {
    const user = responsibleUser(actor);
    if ( !user || user.isSelf ) return doomsong.apps.HexCrafter.open(actor);
    askUser(user, "openHex", { uuid: actor.uuid }, { timeout: 10000 }).catch(() => {
      ui.notifications.warn(`${user.name} did not open the hex window for ${actor.name}: open it from the Hex ability on their sheet.`);
    });
  }
}

/* -------------------------------------------- */

/**
 * Shown to a player during downtime: what does their character do?
 */
export class DowntimePrompt extends HandlebarsApplicationMixin(ApplicationV2) {
  constructor({ choices, current, host, timeout, resolve, ...options } = {}) {
    super(options);
    this.choices = choices;
    this.host = host;
    this.choice = { ...blankChoiceData(choices), ...Object.fromEntries(Object.entries(current ?? {}).filter(([, v]) => v !== "" && v !== null)) };
    this.#resolve = resolve;
    this.#deadline = Date.now() + timeout;
  }

  static DEFAULT_OPTIONS = {
    tag: "form",
    classes: ["doomsong", "ds-downtime-prompt"],
    window: { title: "Downtime", icon: "fa-solid fa-campground" },
    position: { width: 560, height: "auto" },
    form: { handler: DowntimePrompt.#onChange, submitOnChange: true, closeOnSubmit: false },
    actions: {
      task: DowntimePrompt.#onTask,
      confirm: DowntimePrompt.#onConfirm,
      pass: DowntimePrompt.#onPass
    }
  };

  static PARTS = {
    body: { template: `${SYSTEM_PATH}/templates/time/downtime-prompt.hbs` }
  };

  #resolve;
  #deadline;
  #timer;
  #answer = null;

  /**
   * Query handler: ask this client's user what their character does.
   * @returns {Promise<object|null>}
   */
  static async handle({ choices, current, host }, { timeout } = {}) {
    return new Promise(resolve => {
      new this({ choices, current, host, timeout: (timeout ?? 300000) - 5000, resolve }).render({ force: true });
    });
  }

  /** @override */
  get title() {
    return `Downtime: ${this.choices.name}`;
  }

  /** @override */
  async _prepareContext() {
    const c = this.choices;
    const ch = this.choice;
    const task = allTasks()[ch.task];
    return {
      c, ch, host: this.host,
      tasks: c.tasks.map(t => ({ ...t, sel: t.id === ch.task })),
      rations: c.rations.map(r => ({ ...r, sel: r.id === ch.eat })),
      conditions: c.conditions.map(x => ({ ...x, sel: x.id === ch.conditionId })),
      patients: c.patients.map(x => ({ ...x, sel: x.id === ch.patientId })),
      task, hasDetail: !!task?.detail,
      isHobby: ch.task === "hobby", isSurgery: ch.task === "surgery", isProject: ch.task === "project",
      ready: !!ch.task
    };
  }

  /** @override */
  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    foundry.audio.AudioHelper.play({ src: "sounds/notify.wav", volume: 0.8 }, false);
    this.#timer = setInterval(() => { if ( Date.now() > this.#deadline ) this.close(); }, 1000);
  }

  static #onChange(event, form, formData) {
    const d = formData.object;
    Object.assign(this.choice, {
      detail: d.detail ?? this.choice.detail, forgo: !!d.forgo, eat: d.eat ?? this.choice.eat,
      conditionId: d.conditionId ?? this.choice.conditionId, patientId: d.patientId ?? this.choice.patientId,
      projectName: d.projectName ?? this.choice.projectName,
      projectDays: (d.projectDays !== undefined) && (d.projectDays !== "") && (d.projectDays !== null) ? Number(d.projectDays) : this.choice.projectDays
    });
    if ( event.target?.type === "checkbox" || event.target?.tagName === "SELECT" ) this.render();
  }

  static #onTask(event, target) {
    this.choice.task = target.dataset.task;
    this.render();
  }

  static async #onConfirm() {
    if ( !this.choice.task ) return;
    this.#answer = { ...this.choice };
    await this.close();
  }

  static async #onPass() {
    await this.close();
  }

  /** @override */
  _onClose(options) {
    super._onClose(options);
    clearInterval(this.#timer);
    this.#resolve?.(this.#answer);
  }
}

/** The blank choice of a prompt, from the choices it received. */
function blankChoiceData(choices) {
  return {
    task: "", detail: "", forgo: false, eat: choices.ateToday ? "" : (choices.rations[0]?.id ?? ""), conditionId: choices.conditions[0]?.id ?? "",
    patientId: choices.patients[0]?.id ?? "", projectName: choices.project?.name ?? "", projectDays: choices.project?.days ?? null
  };
}
