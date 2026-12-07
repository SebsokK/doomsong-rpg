import { SYSTEM_ID, SYSTEM_PATH } from "../config.mjs";
import { usePcAction, useReadiedDie, useMove, postNote } from "../helpers/actions.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const ROMAN = ["", "I", "II", "III", "IV", "V", "VI"];
const BOARD_WIDTH = 1000;

/**
 * The Act Board: a floating combat HUD with one row per combatant and one column per act.
 * During Set Dice, dice are dragged (or clicked) from hand onto acts; during the Acts, the current
 * column lights up and each die offers that act's actions.
 */
export default class ActBoard extends HandlebarsApplicationMixin(ApplicationV2) {

  static DEFAULT_OPTIONS = {
    id: "doomsong-act-board",
    classes: ["doomsong", "act-board"],
    window: { title: "Act Board", icon: "fa-solid fa-dice-six", resizable: false, minimizable: true },
    position: { width: BOARD_WIDTH, height: "auto" },
    actions: {
      advance: ActBoard.#onAdvance,
      back: ActBoard.#onBack,
      startCombat: ActBoard.#onStartCombat,
      endCombat: ActBoard.#onEndCombat,
      rollFoeDice: ActBoard.#onRollFoeDice,
      selectDie: ActBoard.#onSelectDie,
      placeDie: ActBoard.#onPlaceDie,
      confirmPlans: ActBoard.#onConfirmPlans,
      pcAction: ActBoard.#onPcAction,
      npcMove: ActBoard.#onNpcMove,
      spendDie: ActBoard.#onSpendDie,
      useReadied: ActBoard.#onUseReadied,
      retreat: ActBoard.#onRetreat,
      surrender: ActBoard.#onSurrender,
      opportunity: ActBoard.#onOpportunity,
      openSheet: ActBoard.#onOpenSheet,
      pingToken: ActBoard.#onPingToken,
      addTimer: ActBoard.#onAddTimer,
      editTimer: ActBoard.#onEditTimer
    }
  };

  static PARTS = {
    board: { template: `${SYSTEM_PATH}/templates/apps/act-board.hbs` }
  };

  /** The single board instance. */
  static get instance() {
    return this.#instance ??= new this();
  }

  static #instance;

  /** The die picked up for placing: {combatantId, dieId}. */
  #selected = null;

  /** The combat shown on the board. */
  get combat() {
    return game.combats.viewed ?? null;
  }

  /** @override */
  get title() {
    const c = this.combat;
    if ( !c?.started ) return "Act Board";
    const phase = c.phase === "acts" ? `Act ${ROMAN[c.act]}` : CONFIG.DOOMSONG.COMBAT_PHASES[c.phase]?.label;
    return `Round ${c.round} · ${phase}`;
  }

  /** Can the current user act for this combatant? */
  #canControl(combatant) {
    return game.user.isGM || combatant.isOwner;
  }

  /** Are this foe's unrevealed dice hidden from the current user? */
  #hidesDice(combatant) {
    return !game.user.isGM && !combatant.system.isParty && !combatant.isOwner
      && game.settings.get(SYSTEM_ID, "hideFoeDice");
  }

  /* -------------------------------------------- */
  /*  Rendering                                   */
  /* -------------------------------------------- */

  /** @override */
  async _prepareContext() {
    const cfg = CONFIG.DOOMSONG;
    const combat = this.combat;
    const context = { cfg, isGM: game.user.isGM, combat: !!combat };
    if ( !combat ) return context;

    const started = combat.started;
    const { phase, act } = combat;
    const inActs = started && (phase === "acts");
    const order = ["begin", "set", "acts", "retreat", "end"];
    const phaseIndex = started ? order.indexOf(phase) : -1;
    const live = combat.system.liveActs;

    // Phase track
    const track = order.filter(p => p !== "acts").map(p => ({
      id: p,
      label: cfg.COMBAT_PHASES[p].label,
      on: phase === p && started,
      done: order.indexOf(p) < phaseIndex
    }));
    const actState = n => {
      if ( !started || (phaseIndex < 2) ) return "future";
      if ( phaseIndex > 2 ) return "past";
      return n < act ? "past" : (n === act ? "cur" : "future");
    };
    const acts = cfg.ACTS.map(n => ({
      n, roman: ROMAN[n], img: cfg.ASSETS.die(n), state: actState(n), live: live.includes(n)
    }));

    // Rows
    const canPlace = c => this.#canControl(c) && started && ((phase === "set") || game.user.isGM) && (phase !== "end");
    const rows = [];
    for ( const c of combat.boardCombatants ) {
      if ( c.hidden && !game.user.isGM ) continue;
      rows.push(await this.#prepareRow(c, { combat, acts, actState, canPlace: canPlace(c), inActs }));
    }
    const party = rows.filter(r => r.isParty);
    const foes = rows.filter(r => !r.isParty);

    // Footer guidance
    const actingNames = combat.actingNow.filter(c => !c.hidden || game.user.isGM).map(c => c.name);
    const hint = {
      begin: "Dice return to hand.",
      set: game.user.isGM
        ? "Set or roll the foes' dice first, then let the players set theirs. Advance when every plan is sealed."
        : "Drag your dice onto the acts you want, or click a die then an act. Seal your plans when ready.",
      acts: "Move a short distance, then spend the die. Moving away from a foe costs 1 footing or opens an opportunity action.",
      retreat: "Foes first: surrender or [retreat]. Then the party may surrender or [retreat]. Withdraw dice are spent here.",
      end: "Effects due “in 1 round” have resolved and the other timers came 1 round closer. Footing above its maximum drops back. Characters outside the fight may move a long distance."
    }[phase];

    const myRows = party.filter(r => r.canControl && r.active && !game.user.isGM);
    Object.assign(context, {
      started,
      round: combat.round,
      phase, act,
      phaseLabel: inActs ? `Act ${ROMAN[act]}` : cfg.COMBAT_PHASES[phase]?.label,
      track, acts, party, foes,
      hasFoes: foes.length > 0,
      inSet: started && (phase === "set"),
      inActs,
      inRetreat: started && (phase === "retreat"),
      actingNames: actingNames.join(" · "),
      hint: hint ? doomsong.utils.enrichText(hint) : "",
      selected: !!this.#selected,
      pending: party.filter(r => r.active && !r.confirmed).map(r => r.name),
      canConfirm: (phase === "set") && myRows.length > 0,
      confirmed: myRows.length > 0 && myRows.every(r => r.confirmed),
      foesInHand: foes.some(r => r.handCount > 0),
      empty: rows.length === 0,
      timers: started ? this.#prepareTimers(combat) : []
    });
    return context;
  }

  /** The "in X rounds" timers shown under the grid. */
  #prepareTimers(combat) {
    const afterEnd = combat.phase === "end"; // This round's effects have already resolved
    return combat.visibleTimers.map(t => {
      const c = combat.combatants.get(t.combatantId);
      const shown = c && (!c.hidden || game.user.isGM);
      const when = t.rounds === 1 ? `at the end of ${afterEnd ? "next" : "this"} round` : `in ${t.rounds} rounds`;
      return {
        ...t,
        who: shown ? c.name : "",
        img: shown ? (c.img ?? c.actor?.img) : null,
        soon: (t.rounds === 1) && !afterEnd,
        when,
        tooltip: [t.text, shown ? c.name : null, when].filter(Boolean).join(" — ")
      };
    });
  }

  async #prepareRow(c, { combat, acts, actState, canPlace, inActs }) {
    const cfg = CONFIG.DOOMSONG;
    const sys = c.system;
    const actor = c.actor;
    const a = actor?.system;
    const canControl = this.#canControl(c);
    const hides = this.#hidesDice(c);
    const sel = this.#selected;
    const isSel = d => (sel?.combatantId === c.id) && (sel?.dieId === d.id);

    // Dice still in hand, and foe dice that stay face down until their act
    const revealed = d => !hides || (d.status !== "set") || (actState(d.value) !== "future");
    const hand = sys.dice.filter(d => d.status === "pool").map(d => ({ ...d, selected: isSel(d), draggable: canPlace }));
    const faceDown = sys.dice.filter(d => !revealed(d)).length;

    // Meters
    const pips = (value, max) => Array.from({ length: Math.max(max, value) }, (_, i) => ({ f: i < value, over: i >= max }));

    // Subtitle
    const parts = [];
    if ( actor?.isDoomed ) parts.push("doomed");
    if ( !sys.isParty ) parts.push(a?.major ? "major" : "minor");
    parts.push(`${sys.baseDice} ${sys.baseDice === 1 ? "die" : "dice"}`);
    if ( sys.lost.length ) parts.push(`${sys.lost.length} lost`);
    if ( sys.retreat ) parts.unshift(sys.retreat);
    if ( c.isDefeated ) parts.unshift("defeated");

    // Cells, one per act
    const cells = acts.map(({ n, state }) => {
      const dice = sys.dice.filter(d => (d.value === n) && ["set", "spent"].includes(d.status) && revealed(d)).map(d => {
        const live = inActs && (state === "cur") && (d.status === "set") && canControl && sys.isActive;
        return {
          ...d,
          img: cfg.ASSETS.die(n),
          spent: d.status === "spent",
          selected: isSel(d),
          draggable: canPlace && (d.status === "set"),
          chips: live ? this.#chipsFor(c, n) : null
        };
      });
      return { n, state, dice, placeable: canPlace && (state !== "past"), hasChips: dice.some(d => d.chips?.length) };
    });

    const readied = sys.readied;
    const readiedAction = readied ? CONFIG.DOOMSONG.PC_ACTIONS[readied.value]?.find(x => x.id === readied.action) : null;

    return {
      id: c.id,
      name: c.name,
      img: c.img ?? actor?.img,
      isParty: sys.isParty,
      hidden: c.hidden,
      defeated: c.isDefeated,
      active: sys.isActive,
      retreat: sys.retreat,
      doomed: actor?.isDoomed,
      canControl,
      confirmed: sys.confirmed,
      subtitle: parts.join(" · "),
      toughness: a?.toughness ? pips(a.toughness.value, a.toughness.max) : [],
      footing: a?.footing ? pips(a.footing.value, a.footing.max) : [],
      hand, faceDown,
      handCount: hand.length,
      lost: sys.lost,
      readied: readied ? {
        ...readied,
        img: readied.value ? cfg.ASSETS.die(readied.value) : null,
        label: readiedAction?.label ?? "Readied",
        canUse: canControl
      } : null,
      cells,
      canOpportunity: game.user.isGM && !sys.isParty && sys.isActive && (actor?.system.moves?.length > 0),
      retreatOptions: combatRetreat(combat, c, canControl)
    };
  }

  /** The action buttons offered by a die in the current act. */
  #chipsFor(combatant, act) {
    const actor = combatant.actor;
    if ( !actor ) return [];
    if ( actor.type === "character" ) {
      return CONFIG.DOOMSONG.PC_ACTIONS[act].map(a => ({
        action: "pcAction", id: a.id, label: a.label, tooltip: a.text.replace(/[[\]]/g, ""),
        icon: a.type === "strike" ? "fa-solid fa-khanda" : (a.type === "ready" ? "fa-solid fa-hourglass-half" : "")
      }));
    }
    const moves = (actor.system.moves ?? []).map((m, index) => ({ ...m, index }))
      .filter(m => (m.act === act) && (actor.system.isMoveActive?.(m) ?? true));
    const chips = moves.map(m => ({
      action: "npcMove", id: m.index, label: m.name, tooltip: (m.text ?? "").replace(/<[^>]+>/g, "").replace(/[[\]]/g, ""),
      icon: /\[(attack|impair)/i.test(m.text) ? "fa-solid fa-khanda" : ""
    }));
    if ( !chips.length ) chips.push({ action: "spendDie", label: "Spend", tooltip: "Nothing in this act's segment: spend the die.", icon: "" });
    return chips;
  }

  /** @override */
  _onFirstRender(context, options) {
    super._onFirstRender(context, options);
    this.#createContextMenus();
  }

  /** @override */
  _onRender(context, options) {
    super._onRender(context, options);
    this.#activateDragDrop();
    if ( this.window.title ) this.window.title.textContent = this.title;
    // Keep the board docked above the hotbar as it grows or shrinks
    if ( !this.#moved && !this.minimized ) {
      const sidebar = document.getElementById("sidebar")?.offsetWidth ?? 0;
      const left = Math.max(10, Math.round((window.innerWidth - sidebar - BOARD_WIDTH) / 2));
      const top = Math.max(10, window.innerHeight - this.element.offsetHeight - 96);
      this.setPosition({ left, top });
    }
  }

  /**
   * Foundry restores a minimized window to the pixel size it had, which would freeze the board's height while
   * rows and dice come and go: return to an automatic height instead.
   * @override
   */
  async maximize() {
    await super.maximize();
    this.setPosition({ height: "auto" });
  }

  /** Has the user dragged the board somewhere? Then it stays there. */
  #moved = false;

  /** @override */
  setPosition(position = {}) {
    if ( this.rendered && ((position.left !== undefined) || (position.top !== undefined)) && this.#dragging ) this.#moved = true;
    return super.setPosition(position);
  }

  #dragging = false;

  /** @override */
  _attachFrameListeners() {
    super._attachFrameListeners();
    const header = this.element.querySelector(".window-header");
    header?.addEventListener("pointerdown", () => { this.#dragging = true; });
    window.addEventListener("pointerup", () => { this.#dragging = false; });
  }

  /* -------------------------------------------- */
  /*  Drag and drop                               */
  /* -------------------------------------------- */

  #activateDragDrop() {
    const el = this.element;
    for ( const die of el.querySelectorAll("[data-die-id][draggable=true]") ) {
      die.addEventListener("dragstart", event => {
        event.dataTransfer.setData("text/plain", JSON.stringify({
          type: "doomsongDie", combatantId: die.closest("[data-combatant-id]").dataset.combatantId, dieId: die.dataset.dieId
        }));
        event.dataTransfer.effectAllowed = "move";
        die.closest(".ab-row")?.classList.add("dragging");
      });
      die.addEventListener("dragend", () => el.querySelectorAll(".dragging, .drop-over").forEach(n => n.classList.remove("dragging", "drop-over")));
    }
    for ( const zone of el.querySelectorAll("[data-drop]") ) {
      zone.addEventListener("dragover", event => {
        event.preventDefault();
        zone.classList.add("drop-over");
      });
      zone.addEventListener("dragleave", () => zone.classList.remove("drop-over"));
      zone.addEventListener("drop", event => this.#onDrop(event, zone));
    }
  }

  async #onDrop(event, zone) {
    event.preventDefault();
    zone.classList.remove("drop-over");
    let data;
    try { data = JSON.parse(event.dataTransfer.getData("text/plain")); } catch { return; }
    if ( data?.type !== "doomsongDie" ) return;
    const rowId = zone.closest("[data-combatant-id]")?.dataset.combatantId;
    if ( rowId !== data.combatantId ) return ui.notifications.warn("A die can only be set on its own combatant's row.");
    const combatant = this.combat?.combatants.get(data.combatantId);
    if ( !combatant ) return;
    const act = zone.dataset.drop === "hand" ? null : Number(zone.dataset.drop);
    this.#selected = null;
    await combatant.setDie(data.dieId, act);
  }

  /* -------------------------------------------- */
  /*  Context menus                               */
  /* -------------------------------------------- */

  #createContextMenus() {
    const ContextMenu = foundry.applications.ux.ContextMenu.implementation;
    const resolve = target => {
      const combatant = this.combat?.combatants.get(target.closest("[data-combatant-id]")?.dataset.combatantId);
      const die = combatant?.system.dice.find(d => d.id === target.dataset.dieId);
      return { combatant, die };
    };
    const can = (target, test) => {
      const { combatant, die } = resolve(target);
      return !!combatant && !!die && this.#canControl(combatant) && test(die, combatant);
    };
    const mark = status => (event, target) => {
      const { combatant, die } = resolve(target);
      return combatant?.markDie(die.id, status);
    };
    new ContextMenu(this.element, "[data-die-id]", [
      { label: "Spend", icon: "<i class=\"fa-solid fa-check\"></i>", visible: t => can(t, d => ["set", "pool", "ready"].includes(d.status)), onClick: mark("spent") },
      { label: "Discard", icon: "<i class=\"fa-solid fa-trash\"></i>", visible: t => can(t, d => ["set", "pool", "ready"].includes(d.status)), onClick: mark("discarded") },
      { label: "Ready", icon: "<i class=\"fa-solid fa-hourglass-half\"></i>", visible: t => can(t, d => ["set", "pool"].includes(d.status)), onClick: mark("ready") },
      { label: "Lose (until the end of combat)", icon: "<i class=\"fa-solid fa-skull\"></i>", visible: t => can(t, d => d.status !== "lost"), onClick: mark("lost") },
      { label: "Restore", icon: "<i class=\"fa-solid fa-rotate-left\"></i>", visible: t => can(t, d => ["spent", "discarded", "lost", "ready"].includes(d.status)), onClick: mark("set") },
      { label: "Back to hand", icon: "<i class=\"fa-solid fa-hand\"></i>", visible: t => can(t, d => d.status !== "pool"), onClick: mark("pool") },
      { label: "Remove this die", icon: "<i class=\"fa-solid fa-xmark\"></i>", visible: t => game.user.isGM && can(t, () => true),
        onClick: (event, target) => { const { combatant, die } = resolve(target); return combatant?.removeDie(die.id); } }
    ], { jQuery: false, fixed: true });

    new ContextMenu(this.element, ".ab-who", [
      { label: "Open sheet", icon: "<i class=\"fa-solid fa-user\"></i>", visible: t => !!this.#rowCombatant(t)?.actor?.testUserPermission(game.user, "LIMITED"),
        onClick: (e, t) => this.#rowCombatant(t)?.actor?.sheet.render({ force: true }) },
      { label: "Add a die", icon: "<i class=\"fa-solid fa-plus\"></i>", visible: () => game.user.isGM, onClick: (e, t) => this.#rowCombatant(t)?.addDie() },
      { label: "Start a timer…", icon: "<i class=\"fa-solid fa-hourglass-start\"></i>", visible: () => game.user.isGM && !!this.combat?.started,
        onClick: (e, t) => this.#timerDialog({ combatantId: this.#rowCombatant(t)?.id ?? "" }) },
      { label: "Clear retreat / surrender", icon: "<i class=\"fa-solid fa-person-walking-arrow-loop-left\"></i>", visible: t => game.user.isGM && !!this.#rowCombatant(t)?.system.retreat,
        onClick: (e, t) => this.#rowCombatant(t)?.update({ "system.retreat": "" }) },
      { label: "Toggle defeated", icon: "<i class=\"fa-solid fa-skull\"></i>", visible: () => game.user.isGM,
        onClick: (e, t) => { const c = this.#rowCombatant(t); return c?.update({ defeated: !c.defeated }); } },
      { label: "Toggle hidden", icon: "<i class=\"fa-solid fa-eye-slash\"></i>", visible: () => game.user.isGM,
        onClick: (e, t) => { const c = this.#rowCombatant(t); return c?.update({ hidden: !c.hidden }); } },
      { label: "Remove from combat", icon: "<i class=\"fa-solid fa-trash\"></i>", visible: () => game.user.isGM,
        onClick: (e, t) => this.#rowCombatant(t)?.delete() }
    ], { jQuery: false, fixed: true });

    const timer = t => this.combat?.system.timers.find(x => x.id === t.closest("[data-timer-id]")?.dataset.timerId);
    const gm = () => game.user.isGM;
    const edit = changes => (e, t) => {
      const x = timer(t);
      if ( x ) return this.combat.updateTimer(x.id, typeof changes === "function" ? changes(x) : changes);
    };
    new ContextMenu(this.element, ".ab-timer", [
      { label: "Edit…", icon: "<i class=\"fa-solid fa-pen\"></i>", visible: gm, onClick: (e, t) => this.#timerDialog(timer(t)) },
      { label: "One round more", icon: "<i class=\"fa-solid fa-plus\"></i>", visible: gm, onClick: edit(x => ({ rounds: x.rounds + 1 })) },
      { label: "One round less", icon: "<i class=\"fa-solid fa-minus\"></i>", visible: t => gm() && (timer(t)?.rounds > 1), onClick: edit(x => ({ rounds: x.rounds - 1 })) },
      { label: "Show to the players", icon: "<i class=\"fa-solid fa-eye\"></i>", visible: t => gm() && !!timer(t)?.hidden, onClick: edit({ hidden: false }) },
      { label: "Hide from the players", icon: "<i class=\"fa-solid fa-eye-slash\"></i>", visible: t => gm() && !timer(t)?.hidden, onClick: edit({ hidden: true }) },
      { label: "Resolve now", icon: "<i class=\"fa-solid fa-hourglass-end\"></i>", visible: gm, onClick: (e, t) => this.combat.resolveTimerNow(timer(t)?.id) },
      { label: "Cancel", icon: "<i class=\"fa-solid fa-trash\"></i>", visible: gm, onClick: (e, t) => this.combat.removeTimer(timer(t)?.id) }
    ], { jQuery: false, fixed: true });
  }

  /**
   * Create or edit a timer. GM only.
   * @param {object} [timer]    An existing timer, or defaults for a new one.
   */
  async #timerDialog(timer = {}) {
    const combat = this.combat;
    if ( !combat?.started || !game.user.isGM ) return;
    const esc = foundry.utils.escapeHTML;
    const existing = !!timer.id;
    const options = combat.boardCombatants.map(c => `<option value="${c.id}" ${c.id === timer.combatantId ? "selected" : ""}>${esc(c.name)}</option>`);
    const content = `<div class="ds-timer-form">
      <label class="wide"><span>What happens</span><input type="text" name="label" value="${esc(timer.label ?? "")}" placeholder="Reinforcements arrive" autofocus></label>
      <label><span>In</span><input type="text" name="rounds" value="${timer.rounds ?? 1}" placeholder="1, 3 or D6"><em>round(s)</em></label>
      <label><span>Concerns</span><select name="combatantId"><option value="">—</option>${options.join("")}</select></label>
      <label class="wide"><span>Details</span><input type="text" name="text" value="${esc(timer.text ?? "")}" placeholder="Shown on the board and when time is up"></label>
      <label class="check"><input type="checkbox" name="hidden" ${timer.hidden ? "checked" : ""}> Hidden from the players</label>
      <p class="hint">1 round resolves at the End of this Round; each End of Round brings the others 1 round closer. Type D6 to roll it.</p>
    </div>`;
    const data = await foundry.applications.api.DialogV2.input({
      window: { title: existing ? "Edit timer" : "New timer", icon: "fa-solid fa-hourglass-half" },
      classes: ["doomsong", "ds-timer-dialog"],
      position: { width: 420 },
      content,
      ok: { label: existing ? "Save" : "Start", icon: "fa-solid fa-hourglass-start" },
      rejectClose: false
    });
    if ( !data ) return;
    let rounds = String(data.rounds ?? "1").trim();
    if ( /d/i.test(rounds) ) {
      try {
        const roll = await new Roll(rounds).evaluate();
        if ( game.dice3d ) await game.dice3d.showForRoll(roll, game.user, true);
        rounds = roll.total;
      } catch { return ui.notifications.warn(`"${rounds}" is not a number of rounds or a dice formula.`); }
    }
    rounds = Math.max(1, Math.round(Number(rounds)) || 1);
    const changes = { label: data.label?.trim() || "Timer", rounds, text: data.text?.trim() ?? "", combatantId: data.combatantId ?? "", hidden: !!data.hidden };
    if ( existing ) return combat.updateTimer(timer.id, changes);
    return combat.addTimer(changes);
  }

  #rowCombatant(target) {
    return this.combat?.combatants.get(target.closest("[data-combatant-id]")?.dataset.combatantId) ?? null;
  }

  /* -------------------------------------------- */
  /*  Actions                                     */
  /* -------------------------------------------- */

  /** Resolve the combatant and die an action button belongs to. */
  #resolve(target) {
    const combatant = this.#rowCombatant(target);
    const dieId = target.closest("[data-die-id]")?.dataset.dieId;
    const die = combatant?.system.dice.find(d => d.id === dieId) ?? null;
    return { combatant, die };
  }

  static #onAdvance() { return this.combat?.advance(); }

  static #onBack() { return this.combat?.retreatPhase(); }

  static async #onStartCombat() {
    const combat = this.combat;
    if ( !combat ) return;
    if ( !combat.combatants.size ) return ui.notifications.warn("Add combatants first: select tokens and toggle their combat state.");
    return combat.startCombat();
  }

  static async #onEndCombat() {
    return this.combat?.endCombat();
  }

  static #onRollFoeDice() { return this.combat?.rollFoeDice(); }

  /** Pick up a die from hand (or a set die) to place it with the next click. */
  static async #onSelectDie(event, target) {
    event.stopPropagation();
    const { combatant, die } = this.#resolve(target);
    if ( !combatant || !die ) return;
    const canPlace = this.#canControl(combatant) && ((this.combat.phase === "set") || game.user.isGM);
    if ( !canPlace ) return;
    const same = (this.#selected?.combatantId === combatant.id) && (this.#selected?.dieId === die.id);
    // Clicking a set die that is already picked up sends it back to hand
    if ( same && (die.status === "set") ) {
      this.#selected = null;
      return combatant.setDie(die.id, null);
    }
    this.#selected = same ? null : { combatantId: combatant.id, dieId: die.id };
    this.render();
  }

  /** Put the picked-up die on the clicked act. */
  static async #onPlaceDie(event, target) {
    const sel = this.#selected;
    const rowId = target.closest("[data-combatant-id]")?.dataset.combatantId;
    if ( !sel ) {
      // Shortcut: with a single die in hand, a click on an act sets it
      const combatant = this.combat?.combatants.get(rowId);
      const hand = combatant?.system.pool ?? [];
      if ( (hand.length >= 1) && this.#canControl(combatant) ) return combatant.setDie(hand[0].id, Number(target.dataset.drop));
      return;
    }
    if ( sel.combatantId !== rowId ) return;
    const combatant = this.combat?.combatants.get(sel.combatantId);
    this.#selected = null;
    const act = target.dataset.drop === "hand" ? null : Number(target.dataset.drop);
    return combatant?.setDie(sel.dieId, act);
  }

  /** Seal (or unseal) the current user's plans. */
  static async #onConfirmPlans() {
    const mine = this.combat.combatants.filter(c => c.system.isParty && c.isOwner && c.system.isActive);
    const value = !mine.every(c => c.system.confirmed);
    if ( value && mine.some(c => c.system.pool.length) ) {
      const ok = await foundry.applications.api.DialogV2.confirm({
        window: { title: "Seal your plans" },
        classes: ["doomsong"],
        content: "<p>Some of your dice are still in hand and will not act this round. Seal anyway?</p>",
        rejectClose: false
      });
      if ( !ok ) return;
    }
    return Promise.all(mine.map(c => c.update({ "system.confirmed": value })));
  }

  /** Use an action of the PC action block with a die of the current act. */
  static async #onPcAction(event, target) {
    const { combatant, die } = this.#resolve(target);
    if ( !combatant?.actor || !die ) return;
    const result = await usePcAction(combatant.actor, target.dataset.id);
    if ( !result ) return;
    return combatant.markDie(die.id, result.status, { action: target.dataset.id, note: result.note ?? "" });
  }

  /** Use a move of an NPC statblock with a die of the current act. */
  static async #onNpcMove(event, target) {
    const { combatant, die } = this.#resolve(target);
    if ( !combatant?.actor || !die ) return;
    const result = await useMove(combatant.actor, Number(target.dataset.id));
    if ( result ) return combatant.markDie(die.id, result.status);
  }

  static async #onSpendDie(event, target) {
    const { combatant, die } = this.#resolve(target);
    if ( !combatant || !die ) return;
    return combatant.markDie(die.id, "spent");
  }

  /** Spend the readied die for what it was readied for. */
  static async #onUseReadied(event, target) {
    const { combatant, die } = this.#resolve(target);
    if ( !combatant?.actor || !die ) return;
    const result = await useReadiedDie(combatant.actor, die);
    if ( result ) return combatant.markDie(die.id, "spent", { action: die.action });
  }

  static async #onRetreat(event, target) {
    const combatant = this.#rowCombatant(target);
    if ( !combatant?.actor ) return;
    const withdraw = combatant.system.readied?.action === "withdraw" ? combatant.system.readied : null;
    const message = await combatant.actor.rollCheck("retreat", withdraw ? { mode: "focused" } : {});
    if ( !message ) return;
    if ( withdraw ) await combatant.markDie(withdraw.id, "spent", { action: "withdraw" });
    if ( ["over", "crit"].includes(message.system.result) ) await combatant.update({ "system.retreat": "retreated" });
  }

  static async #onSurrender(event, target) {
    const combatant = this.#rowCombatant(target);
    if ( !combatant ) return;
    const ok = await foundry.applications.api.DialogV2.confirm({
      window: { title: "Surrender" }, classes: ["doomsong"],
      content: `<p><b>${foundry.utils.escapeHTML(combatant.name)}</b> throws down their arms and surrenders?</p>`,
      rejectClose: false
    });
    if ( !ok ) return;
    await combatant.update({ "system.retreat": "surrendered" });
    postNote(combatant.actor, { img: CONFIG.DOOMSONG.ASSETS.skull, title: "Surrender", text: `${combatant.name} surrenders.` });
  }

  /** A foe spends 1 footing to play an action of the current or an earlier act. */
  static async #onOpportunity(event, target) {
    const combatant = this.#rowCombatant(target);
    const actor = combatant?.actor;
    if ( !actor ) return;
    if ( actor.system.footing.value < 1 ) return ui.notifications.warn(`${actor.name} has no footing to spend.`);
    const limit = (this.combat.phase === "acts") ? this.combat.act : 6;
    const moves = actor.system.moves.map((m, index) => ({ ...m, index }))
      .filter(m => (m.act <= limit) && (actor.system.isMoveActive?.(m) ?? true));
    if ( !moves.length ) return ui.notifications.warn(`${actor.name} has no action available in Act ${ROMAN[limit]} or earlier.`);
    const buttons = moves.map(m => ({ action: String(m.index), label: `${ROMAN[m.act]} · ${m.name}` }));
    const choice = await foundry.applications.api.DialogV2.wait({
      window: { title: `Opportunity: ${actor.name}`, icon: "fa-solid fa-bolt" },
      classes: ["doomsong", "ds-opportunity"],
      position: { width: 440 },
      content: `<p>Spend <b>1 footing</b> to resolve an action of Act ${ROMAN[limit]} or earlier. It cannot move or gain footing, and must target the foe that created the opportunity.</p>`,
      buttons,
      rejectClose: false
    });
    if ( choice === null || choice === undefined ) return;
    await actor.modifyResource("footing", -1);
    return useMove(actor, Number(choice), { opportunity: true });
  }

  static #onOpenSheet(event, target) {
    const actor = this.#rowCombatant(target)?.actor;
    if ( actor?.testUserPermission(game.user, "LIMITED") ) actor.sheet.render({ force: true });
  }

  static #onAddTimer() { return this.#timerDialog(); }

  static #onEditTimer(event, target) {
    const timer = this.combat?.system.timers.find(t => t.id === target.closest("[data-timer-id]")?.dataset.timerId);
    if ( timer ) return this.#timerDialog(timer);
  }

  static #onPingToken(event, target) {
    const token = this.#rowCombatant(target)?.token?.object;
    if ( token ) canvas.animatePan({ x: token.center.x, y: token.center.y, duration: 250 });
  }
}

/** Retreat-phase buttons for a row. */
function combatRetreat(combat, combatant, canControl) {
  if ( !combat.started || (combat.phase !== "retreat") || !canControl || !combatant.system.isActive ) return null;
  return { withdraw: combatant.system.readied?.action === "withdraw" };
}
