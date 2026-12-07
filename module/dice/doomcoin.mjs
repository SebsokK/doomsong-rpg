import { SYSTEM_ID } from "../config.mjs";
import { askGM } from "../helpers/queries.mjs";

/**
 * The Doomcoin: who holds it (is doomed), who may flip it on a check, and the flip itself.
 * The coin is a real `1dc` Coin roll so Dice So Nice can show it in 3D (crest = heads, skull = tails).
 */
export default class Doomcoin {

  static SETTING = "doomcoinHolder";

  /** UUID of the actor currently holding the Doomcoin, or "" when the GM has it. */
  get holderUuid() {
    return game.settings.get(SYSTEM_ID, Doomcoin.SETTING) || "";
  }

  /** The actor currently holding the Doomcoin. */
  get holder() {
    const uuid = this.holderUuid;
    return uuid ? foundry.utils.fromUuidSync(uuid) : null;
  }

  /**
   * Is this actor doomed?
   * @param {Actor} actor
   */
  isDoomed(actor) {
    if ( !actor ) return false;
    const uuid = this.holderUuid;
    return !!uuid && ((uuid === actor.uuid) || (uuid === actor.baseActor?.uuid));
  }

  /* -------------------------------------------- */

  /**
   * What the current user may do with the Doomcoin on a check message.
   * @param {ChatMessage} message
   * @returns {{canFlip: boolean, canForce: boolean, canReflip: boolean, flipLabel: string, note: string}}
   */
  permissions(message) {
    const sys = message.system;
    const user = game.user;
    const out = { canFlip: false, canForce: false, canReflip: false, flipLabel: "Flip the Doomcoin", note: "" };
    if ( sys.coin.face ) {
      out.canReflip = user.isGM || (sys.coin.userId === user.id);
      return out;
    }
    if ( sys.npc ) {
      // NPCs flip only when the check directly affects a doomed PC.
      const target = sys.target;
      if ( target && this.isDoomed(target) ) {
        out.canFlip = user.isGM;
        out.flipLabel = `Flip against ${target.name} (doomed)`;
      }
      else out.note = "NPCs do not flip the Doomcoin unless a doomed PC is affected.";
      return out;
    }
    // The roller, any of their allies (players with a character), or the GM on their behalf.
    out.canFlip = user.isGM || message.isAuthor || !!user.character;
    const actor = sys.actor;
    if ( user.isGM && this.isDoomed(actor) && !sys.mustFlip ) out.canForce = true;
    return out;
  }

  /* -------------------------------------------- */

  /**
   * Flip the Doomcoin for a check message.
   * @param {ChatMessage} message
   * @param {object} [options]
   * @param {boolean} [options.forced=false]  The GM forces a doomed player to flip.
   */
  async flip(message, { forced = false } = {}) {
    const roll = await new Roll("1dc").evaluate();
    const face = roll.total === 1 ? "crest" : "skull";
    if ( game.dice3d ) {
      await game.dice3d.showForRoll(roll, game.user, true, null, false, message.id, message.speaker);
    }
    else foundry.audio.AudioHelper.play({ src: CONFIG.sounds.dice, volume: 0.6 }, true);
    return askGM("applyFlip", { messageId: message.id, face, userId: game.user.id, forced });
  }

  /**
   * GM side: record a flip on the message and move the coin.
   * @param {object} data
   * @param {string} data.messageId
   * @param {"crest"|"skull"} data.face
   * @param {string} data.userId      The user who flipped.
   * @param {boolean} data.forced
   */
  async applyFlip({ messageId, face, userId, forced }) {
    const message = game.messages.get(messageId);
    if ( !message || (message.type !== "check") ) return false;
    const sys = message.system;
    const user = game.users.get(userId);
    const flipper = user?.isGM ? null : user?.character;
    await message.update({
      "system.coin": {
        face,
        flips: sys.coin.flips + 1,
        userId,
        name: user?.isGM ? (sys.npc ? "the GM" : (sys.actor?.name ?? "the GM")) : (flipper?.name ?? user?.name),
        forced,
        time: Date.now()
      }
    });

    // Who holds the coin now?
    let holder = "";
    if ( !forced && !sys.npc ) {
      if ( flipper ) holder = flipper.uuid;
      else holder = sys.actor?.uuid ?? "";
    }
    await this.setHolder(holder);
    return true;
  }

  /**
   * Give the Doomcoin to an actor (or back to the GM with an empty string).
   * @param {string} uuid
   */
  async setHolder(uuid) {
    if ( !game.user.isGM ) return askGM("setHolder", { uuid });
    if ( uuid === this.holderUuid ) return true;
    await game.settings.set(SYSTEM_ID, Doomcoin.SETTING, uuid);
    return true;
  }

  /** Re-render everything that shows who is doomed. */
  static onHolderChange() {
    for ( const app of foundry.applications.instances.values() ) {
      if ( app.document?.documentName === "Actor" ) app.render();
      else if ( app.constructor.name === "ActBoard" ) app.render();
    }
    for ( const token of canvas?.tokens?.placeables ?? [] ) token.renderFlags.set({ refreshEffects: true });
  }
}
