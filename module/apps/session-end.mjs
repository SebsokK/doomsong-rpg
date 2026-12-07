import { SYSTEM_PATH } from "../config.mjs";
import { askUser } from "../helpers/queries.mjs";
import { guilds, party } from "../helpers/guilds.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));

/**
 * The end of a session (Doomsong p. 114): the GM marks who survived and who moved towards their goal,
 * every player (the GM included) gives Fortune's Blessing to someone else's character, then the xp is awarded.
 * Players choose their blessing on their own screen.
 */
export default class SessionEnd extends HandlebarsApplicationMixin(ApplicationV2) {
  constructor(options = {}) {
    super(options);
    const pcs = SessionEnd.characters();
    this.rows = new Map(pcs.map(a => [a.id, { survived: !a.statuses.has("dead"), step: false, achieved: false }]));
    this.guild = false;
    this.blessings = new Map(SessionEnd.givers(pcs).map(u => [u.id, { actorId: "", reason: "", status: "idle" }]));
  }

  static DEFAULT_OPTIONS = {
    id: "ds-session-end",
    tag: "form",
    classes: ["doomsong", "session-end"],
    window: { title: "End of Session", icon: "fa-solid fa-hourglass-end", resizable: true },
    position: { width: 760, height: "auto" },
    form: { handler: SessionEnd.#onChange, submitOnChange: true, closeOnSubmit: false },
    actions: {
      ask: SessionEnd.#onAsk,
      award: SessionEnd.#onAward
    }
  };

  static PARTS = {
    body: { template: `${SYSTEM_PATH}/templates/apps/session-end.hbs`, scrollable: [".se-scroll"] }
  };

  /** Open the window (GM only). */
  static open() {
    if ( !game.user.isGM ) return ui.notifications.warn("Only a Gamemaster can end the session.");
    const existing = foundry.applications.instances.get("ds-session-end");
    if ( existing ) return existing.render({ force: true });
    return new this().render({ force: true });
  }

  /**
   * The player characters: the active members of the guilds when their rosters name any; otherwise those with
   * a player owner, or every character when none has one.
   */
  static characters() {
    return party();
  }

  /** Who gives Fortune's Blessing: the connected users, and the players of these characters even if away. */
  static givers(pcs) {
    return game.users.filter(u => u.active || (!u.isGM && pcs.some(a => a.testUserPermission(u, "OWNER"))))
      .sort((a, b) => (b.isGM - a.isGM) || a.name.localeCompare(b.name));
  }

  /** The characters a user may bless: not their own. */
  static candidates(user, pcs) {
    return user.isGM ? pcs : pcs.filter(a => !a.testUserPermission(user, "OWNER"));
  }

  /** @override */
  async _prepareContext() {
    const pcs = SessionEnd.characters().filter(a => this.rows.has(a.id));
    const totals = this.#totals(pcs);
    const blessings = [...this.blessings].map(([userId, b]) => {
      const user = game.users.get(userId);
      const choices = SessionEnd.candidates(user, pcs);
      return {
        userId, name: user.name, color: user.color?.css, isGM: user.isGM, self: user.isSelf,
        active: user.active, ...b,
        choices: choices.map(a => ({ id: a.id, name: a.name, selected: a.id === b.actorId })),
        asking: b.status === "asking",
        canAsk: user.active && !user.isSelf,
        statusLabel: {
          idle: user.active ? (user.isSelf ? "" : "Not asked yet") : "Away: choose for them",
          asking: "Choosing…", answered: "Chosen", declined: "Passed", timeout: "No answer"
        }[b.status]
      };
    });
    return {
      pcs: pcs.map(a => {
        const row = this.rows.get(a.id);
        const t = totals.get(a.id);
        return {
          id: a.id, name: a.name, img: a.img, goal: a.system.details.goal, xp: a.system.xp,
          ...row, gain: t.gain, after: t.after, wasted: t.wasted, blessed: t.blessed
        };
      }),
      guild: this.guild,
      guildName: guilds().map(g => g.name).join(" or "),
      blessings,
      waiting: blessings.some(b => b.asking),
      canAskAny: blessings.some(b => b.canAsk && !b.asking && (b.status !== "answered"))
    };
  }

  /** What each character gains. */
  #totals(pcs) {
    const totals = new Map();
    for ( const a of pcs ) {
      const row = this.rows.get(a.id);
      const blessed = [...this.blessings.values()].filter(b => b.actorId === a.id).length;
      const gain = (row.survived ? 1 : 0) + (row.step ? 1 : 0) + (row.achieved ? 1 : 0) + (this.guild ? 1 : 0) + blessed;
      const raw = a.system.xp + gain;
      totals.set(a.id, { gain, blessed, after: Math.min(10, raw), wasted: Math.max(0, raw - 10) });
    }
    return totals;
  }

  /** Keep the choices made in the form. */
  static async #onChange(event, form, formData) {
    const data = foundry.utils.expandObject(formData.object);
    for ( const [id, row] of this.rows ) {
      const d = data.pc?.[id];
      if ( !d ) continue;
      row.survived = !!d.survived;
      row.step = !!d.step || !!d.achieved;
      row.achieved = !!d.achieved;
    }
    this.guild = !!data.guild;
    for ( const [userId, b] of this.blessings ) {
      const d = data.bless?.[userId];
      if ( !d ) continue;
      if ( (d.actor ?? "") !== b.actorId ) {
        b.actorId = d.actor ?? "";
        b.status = b.actorId ? "answered" : "idle";
      }
      b.reason = d.reason ?? b.reason;
    }
    this.render();
  }

  /** Ask the connected players for their blessing, on their own screens. */
  static #onAsk() {
    const pcs = SessionEnd.characters().filter(a => this.rows.has(a.id));
    for ( const [userId, b] of this.blessings ) {
      const user = game.users.get(userId);
      if ( !user?.active || user.isSelf || (b.status === "asking") || (b.status === "answered") ) continue;
      const choices = SessionEnd.candidates(user, pcs).map(a => ({ id: a.id, name: a.name, img: a.img }));
      if ( !choices.length ) continue;
      b.status = "asking";
      askUser(user, "fortune", { pcs: choices }, { timeout: 5 * 60 * 1000 })
        .then(answer => {
          if ( this.#awarded ) return;
          if ( answer?.actorId ) Object.assign(b, { actorId: answer.actorId, reason: answer.reason ?? "", status: "answered" });
          else b.status = "declined";
        })
        .catch(() => { if ( !this.#awarded ) b.status = "timeout"; })
        .finally(() => { if ( !this.#awarded && this.rendered ) this.render(); });
    }
    this.render();
  }

  #awarded = false;

  /** Award the xp and tell the table. */
  static async #onAward() {
    const pcs = SessionEnd.characters().filter(a => this.rows.has(a.id));
    const totals = this.#totals(pcs);
    if ( ![...totals.values()].some(t => t.gain) ) return ui.notifications.warn("Nobody gains any xp.");
    this.#awarded = true;
    const lines = [];
    for ( const a of pcs ) {
      const row = this.rows.get(a.id);
      const t = totals.get(a.id);
      if ( !t.gain ) continue;
      const result = await a.modifyXp(t.gain);
      if ( row.achieved ) await a.update({ "system.details.goal": "" });
      const reasons = [
        row.survived && "Survival", row.step && "Goal", row.achieved && "Goal achieved",
        this.guild && "Guild Marches", t.blessed && `Fortune’s Blessing${t.blessed > 1 ? ` ×${t.blessed}` : ""}`
      ].filter(Boolean);
      lines.push(`<li><img src="${esc(a.img)}" alt=""><div><b>${esc(a.name)}</b> <span class="gain">+${t.gain}xp</span>`
        + `<small>${reasons.join(", ")}. Now ${result?.xp ?? t.after}/10${result?.wasted ? `, ${result.wasted} wasted` : ""}.</small></div></li>`);
    }
    const blessings = [...this.blessings].filter(([, b]) => b.actorId).map(([userId, b]) => {
      const user = game.users.get(userId);
      const actor = game.actors.get(b.actorId);
      return `<li><b>${esc(user?.name)}</b> blessed <b>${esc(actor?.name)}</b>${b.reason ? `: <em>“${esc(b.reason)}”</em>` : "."}</li>`;
    });
    const content = `<div class="doomsong ds-xp-card"><header><i class="fa-solid fa-hourglass-end"></i>`
      + `<span class="blackletter">End of Session</span></header>`
      + `<ul class="gains">${lines.join("")}</ul>`
      + `${blessings.length ? `<h4>Fortune’s Blessing</h4><ul class="blessings">${blessings.join("")}</ul>` : ""}</div>`;
    await ChatMessage.create({ content, speaker: { alias: "End of Session" } });
    await this.close();
  }
}

/* -------------------------------------------- */

/**
 * Shown to a player at the end of a session: which other character do they bless, and why?
 */
export class FortunePrompt extends HandlebarsApplicationMixin(ApplicationV2) {
  constructor({ pcs, timeout, resolve, ...options } = {}) {
    super(options);
    this.pcs = pcs;
    this.choice = null;
    this.reason = "";
    this.#resolve = resolve;
    this.#deadline = Date.now() + timeout;
  }

  static DEFAULT_OPTIONS = {
    classes: ["doomsong", "fortune-prompt"],
    window: { title: "Fortune’s Blessing", icon: "fa-solid fa-sun" },
    position: { width: 520, height: "auto" },
    actions: {
      choose: FortunePrompt.#onChoose,
      bless: FortunePrompt.#onBless,
      pass: FortunePrompt.#onPass
    }
  };

  static PARTS = {
    body: { template: `${SYSTEM_PATH}/templates/apps/fortune-prompt.hbs` }
  };

  #resolve;
  #deadline;
  #timer;
  #answer = null;

  /**
   * Query handler: ask this client's user to give their blessing.
   * @returns {Promise<{actorId: string, reason: string}|null>}
   */
  static async handle({ pcs }, { timeout } = {}) {
    return new Promise(resolve => {
      new this({ pcs, timeout: (timeout ?? 300000) - 5000, resolve }).render({ force: true });
    });
  }

  /** @override */
  async _prepareContext() {
    return {
      pcs: this.pcs.map(p => ({ ...p, chosen: p.id === this.choice })),
      reason: this.reason,
      ready: !!this.choice
    };
  }

  /** @override */
  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    foundry.audio.AudioHelper.play({ src: "sounds/notify.wav", volume: 0.8 }, false);
    this.#timer = setInterval(() => { if ( Date.now() > this.#deadline ) this.close(); }, 1000);
  }

  /** @override */
  _onRender(context, options) {
    super._onRender(context, options);
    const input = this.element.querySelector("textarea[name=reason]");
    input?.addEventListener("input", () => { this.reason = input.value; });
  }

  static #onChoose(event, target) {
    this.choice = target.dataset.id;
    this.render();
  }

  static async #onBless() {
    if ( !this.choice ) return;
    this.#answer = { actorId: this.choice, reason: this.reason.trim() };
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
