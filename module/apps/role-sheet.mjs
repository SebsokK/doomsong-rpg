import { SYSTEM_PATH } from "../config.mjs";
import * as catalog from "../helpers/catalog.mjs";
import * as gh from "../guild/guildhall.mjs";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));

/**
 * A Role Sheet (Lord Have Mercy Upon Us, p. 26): one Guild Role of a guild, its holder, abilities, tasks and lists.
 * Players read it; the GM gives the role, marks tasks completed (their outcomes stay hidden until then) and keeps
 * its lists.
 */
export default class RoleSheet extends HandlebarsApplicationMixin(ApplicationV2) {
  constructor({ guild, officeId, ...options } = {}) {
    super(options);
    this.guild = guild;
    this.officeId = officeId;
  }

  static DEFAULT_OPTIONS = {
    classes: ["doomsong", "ds-role-sheet"],
    window: { icon: "fa-solid fa-user-tie", resizable: true },
    position: { width: 520, height: "auto" },
    actions: {
      assign: RoleSheet.#onAssign,
      setNpc: RoleSheet.#onSetNpc,
      vacate: RoleSheet.#onVacate,
      complete: RoleSheet.#onComplete,
      uncount: RoleSheet.#onUncount,
      listAdd: RoleSheet.#onListAdd,
      listRemove: RoleSheet.#onListRemove,
      openHolder: RoleSheet.#onOpenHolder
    }
  };

  static PARTS = {
    body: { template: `${SYSTEM_PATH}/templates/guild/role-sheet.hbs`, scrollable: [".rs-scroll"] }
  };

  /**
   * Open the sheet of a guild's office.
   * @param {Actor} guild
   * @param {string} officeId
   */
  static open(guild, officeId) {
    const id = `ds-role-${guild.id}-${officeId}`;
    const existing = foundry.applications.instances.get(id);
    if ( existing ) return existing.render({ force: true });
    return new this({ id, guild, officeId }).render({ force: true });
  }

  get office() {
    return gh.defs(this.guild).offices.find(o => o.id === this.officeId);
  }

  /** @override */
  get title() {
    return `${this.office?.name ?? "Guild Role"}: ${this.guild.name}`;
  }

  /** @override: follow the guild's changes. */
  _onFirstRender(context, options) {
    super._onFirstRender(context, options);
    this._hook = Hooks.on("updateActor", actor => {
      if ( (actor === this.guild) || (actor.uuid === gh.record(this.guild, this.officeId).holder) ) this.render();
    });
  }

  /** @override */
  _onClose(options) {
    super._onClose(options);
    Hooks.off("updateActor", this._hook);
  }

  /** @override */
  async _prepareContext() {
    const guild = this.guild;
    const office = this.office;
    if ( !office ) return { missing: true };
    const isGM = game.user.isGM;
    const rec = gh.record(guild, office.id);
    const holder = gh.holderOf(guild, office.id);
    await catalog.loadCatalog();
    const facility = office.facility ? gh.defs(guild).facilities.find(f => f.id === office.facility) : null;
    const abilities = gh.officeAbilities(office, rec).map(a => {
      const found = catalog.lookup(["ability"], a.name);
      return { ...a, uuid: found && !found.generic ? found.entry.uuid : null, start: (office.start ?? []).includes(a.name) };
    });
    const tasks = (office.tasks ?? []).map(t => {
      const count = rec.tasks[t.id] ?? 0;
      return {
        id: t.id, label: t.label, count, once: !!t.once, done: !!t.once && count > 0,
        outcome: (isGM || count) ? (t.outcome ?? describe(t)) : null,
        hidden: !count
      };
    });
    const lists = (office.lists ?? []).map(l => {
      const entries = gh.listEntries(office, rec, l.key);
      return {
        key: l.key, label: l.label, hint: l.hint ?? null,
        entries: entries.map((name, index) => ({ name, index, text: (l.options ?? []).find(o => o.name === name)?.text ?? "" })),
        options: (l.options ?? []).filter(o => !entries.includes(o.name)).map(o => o.name)
      };
    });
    const candidates = isGM ? game.actors.filter(a => a.type === "character")
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(a => {
        const e = gh.eligibility(guild, office, a);
        return { id: a.id, name: a.name, ok: e.ok, why: e.missing.join(", "), member: guild.system.members.some(m => m.actor === a.uuid) };
      })
      .sort((a, b) => (b.member - a.member) || (b.ok - a.ok)) : [];
    return {
      isGM, office, guildName: guild.name,
      text: office.text ?? "",
      notes: isGM ? (office.notes ?? "") : "",
      holder: holder.actor ? { name: holder.actor.name, img: holder.actor.img, actor: true } : holder.npc ? { name: holder.npc, npc: true } : null,
      requires: [
        facility ? { label: `the ${facility.name}`, met: guild.system.hasFacility(facility.id) } : null,
        office.trait ? { label: `the ${office.trait} trait` } : null,
        office.requires ? { label: office.requires } : null
      ].filter(Boolean),
      locked: !!facility && !guild.system.hasFacility(facility.id),
      abilities, tasks, lists, candidates
    };
  }

  /* -------------------------------------------- */

  static async #onAssign() {
    const id = this.element.querySelector("select[name=candidate]")?.value;
    const actor = game.actors.get(id);
    if ( !actor ) return;
    const office = this.office;
    const e = gh.eligibility(this.guild, office, actor);
    if ( !e.ok ) {
      const ok = await DialogV2.confirm({
        window: { title: office.name }, classes: ["doomsong"],
        content: `<p><b>${esc(actor.name)}</b> needs ${esc(e.missing.join(" and "))}. Give them the role anyway?</p>`
      });
      if ( !ok ) return;
    }
    await gh.assignOffice(this.guild, office.id, actor);
  }

  static async #onSetNpc() {
    const name = this.element.querySelector("input[name=npc]")?.value;
    await gh.setNpcHolder(this.guild, this.officeId, name);
  }

  static async #onVacate() {
    const holder = gh.holderOf(this.guild, this.officeId);
    const who = holder.actor?.name ?? holder.npc;
    const ok = await DialogV2.confirm({
      window: { title: this.office.name }, classes: ["doomsong"],
      content: `<p><b>${esc(who)}</b> gives up the role of ${esc(this.office.name)}${holder.actor ? " and its abilities, whose levels the guild keeps for the next holder" : ""}?</p>`
    });
    if ( ok ) await gh.vacateOffice(this.guild, this.officeId);
  }

  static #onOpenHolder() {
    gh.holderOf(this.guild, this.officeId).actor?.sheet.render({ force: true });
  }

  /** Mark a task completed, asking first what its outcome leaves to choose. */
  static async #onComplete(event, target) {
    const office = this.office;
    const task = office.tasks.find(t => t.id === target.closest("[data-task]").dataset.task);
    if ( !task ) return;
    const choice = await chooseOutcome(office, task, gh.record(this.guild, office.id));
    if ( choice === null ) return;
    await gh.completeTask(this.guild, office.id, task.id, choice);
  }

  static async #onUncount(event, target) {
    await gh.uncountTask(this.guild, this.officeId, target.closest("[data-task]").dataset.task);
  }

  static async #onListAdd(event, target) {
    const key = target.closest("[data-list]").dataset.list;
    const box = target.closest("[data-list]");
    const value = box.querySelector("select")?.value || box.querySelector("input")?.value;
    if ( value?.trim() ) await gh.editList(this.guild, this.officeId, key, { add: value });
  }

  static async #onListRemove(event, target) {
    const key = target.closest("[data-list]").dataset.list;
    await gh.editList(this.guild, this.officeId, key, { remove: target.closest("[data-index]").dataset.index });
  }
}

/** A short description of what a task does, when the data gives no outcome text. */
function describe(t) {
  const o = t.options ? t.options.map(x => x.label).join(", or ") : null;
  if ( o ) return o;
  const parts = [];
  if ( t.gain ) parts.push(`Gain or level up ${[].concat(t.gain).join(" or ")}`);
  if ( t.levelUp ) parts.push(`Level up ${t.levelUp}`);
  if ( t.levelDown ) parts.push(`Lose a level of ${t.levelDown}`);
  if ( t.xp ) parts.push(`Gain ${t.xp}xp`);
  return parts.join(". ");
}

/**
 * Ask the GM what a task's outcome leaves open: one of its options, an ability among several, a list entry, a reward.
 * @returns {Promise<object|null>}  The choice, or null if cancelled.
 */
async function chooseOutcome(office, task, rec) {
  const fields = [];
  if ( task.options ) {
    fields.push(`<fieldset><legend>Outcome</legend>${task.options.map((o, i) =>
      `<label class="rs-opt"><input type="radio" name="option" value="${i}" ${i ? "" : "checked"}> ${esc(o.label)}</label>`).join("")}</fieldset>`);
  }
  const outcomes = task.options ?? [task];
  const gains = [...new Set(outcomes.flatMap(o => (Array.isArray(o.gain) ? o.gain : [])))];
  if ( gains.length ) fields.push(`<label>Ability <select name="gain">${gains.map(g => `<option>${esc(g)}</option>`).join("")}</select></label>`);
  const listKey = outcomes.find(o => o.list)?.list;
  if ( listKey ) {
    const list = (office.lists ?? []).find(l => l.key === listKey) ?? { label: listKey, options: [] };
    const taken = gh.listEntries(office, rec, listKey);
    const opts = (list.options ?? []).filter(o => !taken.includes(o.name));
    fields.push(`<label>${esc(list.label)} ${opts.length ? `<select name="entry">${opts.map(o => `<option>${esc(o.name)}</option>`).join("")}<option value="">Other…</option></select>` : ""}`
      + `<input type="text" name="other" placeholder="${opts.length ? "or another" : "Name it"}"></label>`);
  }
  const rewards = outcomes.find(o => o.reward)?.reward;
  if ( rewards?.length ) {
    fields.push(`<label>Reward <select name="reward">${rewards.map(r => `<option value="${esc(r.name)}: ${esc(r.text)}">${esc(r.name)}: ${esc(r.text)}</option>`).join("")}</select></label>`);
  }
  if ( !fields.length ) return {};
  return DialogV2.prompt({
    window: { title: task.label, icon: office.icon ?? "fa-solid fa-user-tie" },
    classes: ["doomsong", "ds-role-choice"],
    content: `<p>${esc(task.outcome ?? "")}</p>${fields.join("")}`,
    ok: {
      label: "Completed", icon: "fa-solid fa-check",
      callback: (event, button) => {
        const f = button.form.elements;
        const option = f.option ? Number([...button.form.querySelectorAll("input[name=option]")].find(r => r.checked)?.value ?? 0) : 0;
        const chosen = (task.options ?? [task])[option];
        let entry = null;
        if ( chosen.list ) entry = (f.entry?.value || f.other?.value || "").trim() || null;
        if ( chosen.reward ) entry = f.reward?.value ?? null;
        return { option, gain: f.gain?.value, entry };
      }
    },
    rejectClose: false
  }).then(r => r ?? null);
}
