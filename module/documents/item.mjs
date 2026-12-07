/**
 * The Doomsong Item document.
 */
export default class DoomsongItem extends Item {

  /** @inheritDoc */
  async _preCreate(data, options, user) {
    if ( (await super._preCreate(data, options, user)) === false ) return false;
    if ( !data.img || (data.img === this.constructor.DEFAULT_ICON) ) {
      const img = CONFIG.DOOMSONG.ITEM_ICONS[this.type];
      if ( img ) this.updateSource({ img });
    }
  }

  /**
   * Use the item: weapons attack, everything else posts its description to chat.
   * @param {object} [options]
   * @param {string} [options.strike]   Preferred strike for a weapon.
   */
  async use({ strike } = {}) {
    if ( (this.type === "weapon") && this.actor ) {
      return doomsong.rollCheck({ actor: this.actor, kind: "attack", weapon: this, strike });
    }
    return this.toChat();
  }

  /** Post the item's description to chat. */
  async toChat() {
    const description = await foundry.applications.ux.TextEditor.implementation.enrichHTML(this.system.description, {
      relativeTo: this, secrets: this.isOwner
    });
    const content = await foundry.applications.handlebars.renderTemplate(
      `${CONFIG.DOOMSONG.SYSTEM_PATH}/templates/chat/item-card.hbs`,
      { item: this, summary: this.system.summary, description }
    );
    return ChatMessage.implementation.create({
      speaker: ChatMessage.implementation.getSpeaker({ actor: this.actor }),
      content
    });
  }
}
