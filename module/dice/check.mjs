/**
 * The check engine: step 3 to 5 of a Doomsong check, producing a "check" chat message.
 * Step 1-2 (difficulty and modifiers) are gathered by the CheckDialog, step 6 (the Doomcoin) happens on the card.
 */

/**
 * Is a check daunting or trivial?
 * An [attack] is never trivial: how far over it rolls matters, so it is always rolled (the designer, on the
 * official Discord). It can be daunting.
 * @param {number} difficulty
 * @param {number} modifier
 * @param {string} [kind]   Key of CONFIG.DOOMSONG.CHECKS
 * @returns {""|"daunting"|"trivial"}
 */
export function autoResult(difficulty, modifier, kind) {
  if ( (6 + modifier) < difficulty ) return "daunting";
  if ( (difficulty <= modifier) && (kind !== "attack") ) return "trivial";
  return "";
}

/**
 * Roll a check and post its card.
 * @param {object} data
 * @param {Actor|null} data.actor
 * @param {string} data.kind                    Key of CONFIG.DOOMSONG.CHECKS
 * @param {string} [data.title]
 * @param {string} [data.subtitle]
 * @param {number} data.difficulty
 * @param {{label: string, value: number}[]} [data.difficultyParts]
 * @param {{label: string, value: number}[]} [data.modifierParts]
 * @param {number} data.modifier                Total modifier
 * @param {"hasty"|"standard"|"focused"} data.mode
 * @param {Actor|null} [data.target]
 * @param {object} [data.attack]                Attack details (weapon, damageType, strike, heavy, unarmed, blocked…)
 * @param {string} [data.messageMode]           Message visibility mode
 * @param {object} [data.extra]                 More check data, such as a hex being resisted ({hex: {effect, crafter, item}}).
 * @returns {Promise<ChatMessage>}
 */
export async function performCheck({ actor = null, kind = "standard", title, subtitle, difficulty, difficultyParts = [],
  modifierParts = [], modifier = 0, mode = "standard", target = null, attack = {}, messageMode, extra = {} } = {}) {
  const cfg = CONFIG.DOOMSONG;
  const auto = autoResult(difficulty, modifier, kind);
  const rolls = [];
  let dice = [];
  let kept = null;
  if ( !auto ) {
    const roll = await new Roll(cfg.ROLL_MODES[mode]?.formula ?? "1d6").evaluate();
    rolls.push(roll);
    dice = roll.dice[0].results.map(r => r.result);
    kept = roll.total;
  }

  const messageData = {
    type: "check",
    author: game.user.id,
    speaker: ChatMessage.implementation.getSpeaker({ actor }),
    rolls,
    sound: auto ? null : CONFIG.sounds.dice,
    system: {
      actorUuid: actor?.uuid ?? "",
      targetUuid: target?.uuid ?? "",
      kind,
      title: title ?? "",
      subtitle: subtitle ?? "",
      difficulty,
      difficultyParts,
      modifierParts,
      modifier,
      mode,
      dice,
      kept,
      auto,
      npc: actor?.type === "npc",
      attack,
      ...extra
    }
  };
  ChatMessage.implementation.applyMode(messageData, messageMode);
  return ChatMessage.implementation.create(messageData);
}

/**
 * Open the check dialog (steps 1-2), then roll.
 * @param {object} options        See CheckDialog options.
 * @returns {Promise<ChatMessage|null>}
 */
export async function rollCheck(options = {}) {
  const { default: CheckDialog } = await import("../apps/check-dialog.mjs");
  return CheckDialog.prompt(options);
}
