import { SYSTEM_PATH } from "../config.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * Shown to the defender's player when they are attacked or impaired:
 * how much footing do they spend to dodge, and do they block with a shield?
 */
export default class DefensePrompt extends HandlebarsApplicationMixin(ApplicationV2) {
  constructor({ attacker, target, kind, weapon, strike, timeout = 55000, resolve, ...options } = {}) {
    super(options);
    this.attacker = attacker;
    this.target = target;
    this.kind = kind;
    this.weapon = weapon;
    this.strike = strike;
    this.timeout = timeout;
    this.#resolve = resolve;
    this.setup = { footing: 0, block: false };
    this.#deadline = Date.now() + timeout;
  }

  static DEFAULT_OPTIONS = {
    classes: ["doomsong", "defense-prompt"],
    window: { title: "Defend!", icon: "fa-solid fa-shield-halved" },
    position: { width: 440, height: "auto" },
    actions: {
      setFooting: DefensePrompt.#onSetFooting,
      toggleBlock: DefensePrompt.#onToggleBlock,
      take: DefensePrompt.#onTake,
      defend: DefensePrompt.#onDefend
    }
  };

  static PARTS = {
    body: { template: `${SYSTEM_PATH}/templates/apps/defense-prompt.hbs` }
  };

  #resolve;
  #deadline;
  #timer;
  #answer = null;

  /**
   * Query handler: ask this client's user to defend.
   * @param {object} data
   * @returns {Promise<{footing: number, block: boolean}|null>}
   */
  static async handle({ attackerUuid, targetUuid, kind, weapon, strike }, { timeout } = {}) {
    const target = await foundry.utils.fromUuid(targetUuid);
    if ( !target ) return null;
    const attacker = attackerUuid ? await foundry.utils.fromUuid(attackerUuid) : null;
    return new Promise(resolve => {
      const app = new this({ attacker, target, kind, weapon, strike, timeout: (timeout ?? 60000) - 5000, resolve });
      app.render({ force: true });
    });
  }

  /** @override */
  async _prepareContext() {
    const cfg = CONFIG.DOOMSONG;
    const t = this.target.system;
    const isAttack = this.kind === "attack";
    const prot = t.protection ?? 0;
    const block = (this.setup.block && isAttack) ? 1 : 0;
    const strikeLabel = { light: "Light Strike", standard: "Standard Strike", heavy: "Heavy Strike" }[this.strike];
    return {
      cfg,
      attacker: this.attacker ? { name: this.attacker.name, img: this.attacker.img } : { name: "Unknown foe", img: "icons/svg/mystery-man.svg" },
      target: { name: this.target.name, img: this.target.img },
      action: [strikeLabel ?? (isAttack ? "Attack" : "Impair"), this.weapon].filter(Boolean).join(" · "),
      isAttack,
      footing: Array.from({ length: t.footing.value }, (_, i) => ({ n: i + 1, spent: i < this.setup.footing })),
      canBlock: isAttack && t.canBlock,
      block: this.setup.block,
      calc: [
        { label: "Toughness", value: t.toughness.value },
        { label: "Protection", value: prot },
        { label: "Footing", value: this.setup.footing },
        { label: "Block", value: block }
      ],
      total: t.toughness.value + prot + this.setup.footing + block,
      seconds: Math.max(0, Math.round((this.#deadline - Date.now()) / 1000))
    };
  }

  /** @override */
  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    foundry.audio.AudioHelper.play({ src: "sounds/notify.wav", volume: 0.8 }, false);
    this.#timer = setInterval(() => {
      const el = this.element?.querySelector(".def-timer b");
      const left = Math.round((this.#deadline - Date.now()) / 1000);
      if ( el ) el.textContent = Math.max(0, left);
      if ( left <= 0 ) this.close();
    }, 1000);
  }

  static #onSetFooting(event, target) {
    const n = Number(target.dataset.n);
    this.setup.footing = this.setup.footing === n ? n - 1 : n;
    this.render();
  }

  static #onToggleBlock() {
    this.setup.block = !this.setup.block;
    this.render();
  }

  static async #onTake() {
    this.#answer = { footing: 0, block: false };
    await this.close();
  }

  static async #onDefend() {
    const { footing, block } = this.setup;
    if ( footing ) await this.target.modifyResource("footing", -footing);
    this.#answer = { footing, block };
    await this.close();
  }

  /** @override */
  _onClose(options) {
    super._onClose(options);
    clearInterval(this.#timer);
    this.#resolve?.(this.#answer ?? { footing: 0, block: false });
  }
}
