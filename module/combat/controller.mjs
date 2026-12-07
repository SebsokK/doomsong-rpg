import { SYSTEM_ID } from "../config.mjs";
import ActBoard from "../apps/act-board.mjs";

const ROMAN = ["", "I", "II", "III", "IV", "V", "VI"];

/**
 * Glue between combat documents and the Act Board: re-rendering, the act banner, token markers.
 * Exposed as `doomsong.combat`.
 */
export default class CombatController {

  /** Open (or bring forward) the Act Board. */
  open() {
    const board = ActBoard.instance;
    if ( board.rendered ) {
      if ( board.minimized ) board.maximize();
      board.bringToFront();
      return board.render();
    }
    return board.render({ force: true });
  }

  close() {
    const board = ActBoard.instance;
    if ( board.rendered ) return board.close();
  }

  /** Re-render what shows combat state, once per animation frame at most. */
  refresh(combat, { deleted = false } = {}) {
    if ( combat && !combat.isView && !deleted ) return;
    if ( this.#pending ) return;
    this.#pending = true;
    setTimeout(() => {
      this.#pending = false;
      const board = ActBoard.instance;
      if ( board.rendered ) board.render();
      if ( canvas.ready ) for ( const t of canvas.tokens.placeables ) drawActingMarker(t);
    }, 20);
  }

  #pending = false;

  /**
   * After an action was used from a sheet, spend the matching die if the actor acts in the current act.
   * @param {Actor} actor
   * @param {number} act
   * @param {{status: string, note?: string}|null} result
   * @param {string} [action]
   */
  async spendForAct(actor, act, result, action = "") {
    const combat = game.combats.viewed;
    if ( !result || !combat?.started || (combat.phase !== "acts") || (combat.act !== act) ) return;
    const combatant = combat.combatants.find(c => (c.actor === actor) || (actor.isToken ? false : c.actorId === actor.id));
    const die = combatant?.system.dice.find(d => (d.status === "set") && (d.value === act));
    if ( die && combatant.isOwner ) await combatant.markDie(die.id, result.status, { action, note: result.note ?? "" });
  }

  /**
   * React to a new phase or act: the banner and its drum, and opening the board when a fight begins.
   * @param {Combat} combat
   * @param {object} changed
   */
  onPhaseChange(combat, changed) {
    if ( !combat.isView || !combat.started ) return;
    const sys = changed.system ?? {};
    const autoOpen = game.settings.get(SYSTEM_ID, "autoOpenBoard");
    if ( autoOpen && (("round" in changed) || ("phase" in sys)) ) this.open();

    const phase = combat.phase;
    if ( phase === "acts" ) {
      const acting = combat.actingNow.filter(c => !c.hidden || game.user.isGM);
      const party = acting.filter(c => c.system.isParty).map(c => c.name);
      const foes = acting.filter(c => !c.system.isParty);
      const sub = [party.length ? party.join(" · ") : null, foes.length ? `then ${foes.length} ${foes.length === 1 ? "foe" : "foes"}` : null]
        .filter(Boolean).join(", ");
      const mine = acting.some(c => c.isOwner && !game.user.isGM);
      showBanner(`Act ${ROMAN[combat.act]}`, mine ? `${sub} — your dice are up` : sub, { die: combat.act });
      if ( mine ) foundry.audio.AudioHelper.play({ src: "sounds/notify.wav", volume: 0.6 }, false);
    }
    else if ( ("phase" in sys) || ("round" in changed) ) {
      const titles = {
        set: [`Round ${combat.round}`, "Set your action dice"],
        retreat: ["Retreat", "Surrender or flee"],
        end: ["End of Round", combat.visibleTimers.length ? "Timers tick down · footing drops back" : "Footing drops back to its maximum"]
      };
      const t = titles[phase];
      if ( t ) showBanner(...t);
      if ( (phase === "set") && ("round" in changed) && game.user.isGM ) {
        foundry.audio.AudioHelper.play({ src: "sounds/drums.wav", volume: 0.5 }, true);
      }
    }
  }
}

/* -------------------------------------------- */
/*  Banner                                      */
/* -------------------------------------------- */

/**
 * Show a short banner at the top of the canvas.
 * @param {string} title
 * @param {string} [subtitle]
 * @param {object} [options]
 * @param {number} [options.die]    Show this act's die beside the title.
 */
export function showBanner(title, subtitle = "", { die } = {}) {
  document.getElementById("ds-banner")?.remove();
  const el = document.createElement("div");
  el.id = "ds-banner";
  el.className = "doomsong ds-banner";
  const img = die ? `<img src="${CONFIG.DOOMSONG.ASSETS.die(die)}" alt="">` : "";
  el.innerHTML = `<div class="t">${img}<span class="blackletter">${foundry.utils.escapeHTML(title)}</span>${img}</div>`
    + (subtitle ? `<small>${foundry.utils.escapeHTML(subtitle)}</small>` : "");
  document.body.append(el);
  void el.offsetWidth; // Start the transition from the hidden state
  el.classList.add("in");
  setTimeout(() => {
    el.classList.remove("in");
    el.classList.add("out");
    setTimeout(() => el.remove(), 600);
  }, 2800);
}

/* -------------------------------------------- */
/*  Token markers                               */
/* -------------------------------------------- */

/**
 * Turn the Sign of the Crossroads slowly beneath every token whose combatant acts in the current act.
 * @param {foundry.canvas.placeables.Token} token
 */
export function drawActingMarker(token) {
  const combat = game.combats?.viewed;
  const combatant = combat?.started ? combat.combatants.find(c => c.tokenId === token.id) : null;
  const acting = !!combatant && (!combatant.hidden || game.user.isGM) && combatant.system.actsIn(combat.act) && (combat.phase === "acts");
  let marker = token.doomsongActing;
  if ( !acting ) {
    if ( marker && !marker.destroyed ) marker.visible = false;
    return;
  }
  if ( !marker || marker.destroyed ) {
    marker = token.doomsongActing = new PIXI.Sprite();
    marker.eventMode = "none";
    marker.anchor.set(0.5);
    marker.alpha = 0.85;
    token.addChildAt(marker, 0);
    foundry.canvas.loadTexture(CONFIG.DOOMSONG.ASSETS.crossroadsMarker).then(tex => {
      if ( marker.destroyed ) return;
      marker.texture = tex;
      sizeActing(token, marker);
    });
    const spin = () => {
      if ( marker.destroyed ) return canvas.app.ticker.remove(spin);
      if ( marker.visible ) marker.rotation += 0.004 * canvas.app.ticker.deltaTime;
    };
    canvas.app.ticker.add(spin);
  }
  marker.tint = combatant.system.isParty ? 0xf3ead8 : 0xd23a2a;
  marker.visible = true;
  sizeActing(token, marker);
}

function sizeActing(token, marker) {
  const s = Math.max(token.w, token.h) * 1.55;
  marker.width = marker.height = s;
  marker.position.set(token.w / 2, token.h / 2);
}
