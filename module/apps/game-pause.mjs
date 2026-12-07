/**
 * The "Game Paused" banner, with the Doomcoin flipping slowly in place of the clockwork.
 * With the Doomsong Dice module active, the coin uses its pewter textures; otherwise the system's ink glyphs.
 */
export default class DoomsongPause extends foundry.applications.ui.GamePause {

  /** The two faces of the coin. */
  static get faces() {
    const dice = game.modules.get("doomsong-dice");
    if ( dice?.active ) {
      const root = `modules/doomsong-dice/textures/lhmuu_coin`;
      return { crest: `${root}/doomcoin-crown.webp`, skull: `${root}/doomcoin-skull.webp`, metal: true };
    }
    return { crest: CONFIG.DOOMSONG.ASSETS.crest, skull: CONFIG.DOOMSONG.ASSETS.skull, metal: false };
  }

  /** @override */
  async _renderHTML(context, options) {
    const { crest, skull, metal } = this.constructor.faces;
    const coin = document.createElement("div");
    coin.className = `ds-pause-coin${metal ? " metal" : ""}`;
    coin.innerHTML = `<div class="spin"><div class="face crest"><img src="${crest}" alt=""></div>`
      + `<div class="face skull"><img src="${skull}" alt=""></div></div>`;
    const caption = document.createElement("figcaption");
    caption.innerText = context.text;
    return [coin, caption];
  }

  /** @override */
  _replaceHTML(result, content, options) {
    super._replaceHTML(result, content, options);
    content.classList.add("doomsong");
  }
}
