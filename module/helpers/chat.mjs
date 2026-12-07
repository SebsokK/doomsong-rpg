import { askGM } from "./queries.mjs";

/**
 * Listeners for the buttons of check cards: flip, force, re-flip, apply consequences.
 */
export function activateChatListeners() {
  Hooks.on("renderChatMessageHTML", (message, html) => {
    if ( message.type !== "check" ) return;
    html.querySelectorAll("[data-ds-action]").forEach(el => {
      el.addEventListener("click", event => onCardAction(event, message));
    });
  });
}

/**
 * @param {PointerEvent} event
 * @param {ChatMessage} message
 */
async function onCardAction(event, message) {
  event.preventDefault();
  event.stopPropagation();
  const el = event.currentTarget;
  if ( el.classList.contains("busy") ) return;
  el.classList.add("busy");
  try {
    switch ( el.dataset.dsAction ) {
      case "flip":
        await doomsong.doomcoin.flip(message);
        break;
      case "force":
        await doomsong.doomcoin.flip(message, { forced: true });
        break;
      case "reflip": {
        const ok = await foundry.applications.api.DialogV2.confirm({
          window: { title: "Re-flip the Doomcoin" },
          content: "<p>Flip the Doomcoin again? Only do this if an ability allows it.</p>"
        });
        if ( ok ) await doomsong.doomcoin.flip(message, { forced: message.system.coin.forced });
        break;
      }
      case "apply": {
        const id = el.dataset.id;
        if ( message.canUserModify(game.user, "update") ) await message.system.applyConsequence(id);
        else await askGM("applyConsequence", { messageId: message.id, id });
        break;
      }
    }
  }
  finally {
    el.classList.remove("busy");
  }
}
