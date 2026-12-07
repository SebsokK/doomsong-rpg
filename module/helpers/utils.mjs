/**
 * The actor the current user is acting as: the controlled token's actor, else the assigned character.
 * @returns {Actor|null}
 */
export function getSpeakerActor() {
  const token = canvas?.tokens?.controlled?.[0];
  return token?.actor ?? game.user.character ?? null;
}

/**
 * Format a signed number: +2, 0, −1.
 * @param {number} n
 * @returns {string}
 */
export function signed(n) {
  n = Number(n) || 0;
  if ( n > 0 ) return `+${n}`;
  if ( n < 0 ) return `−${Math.abs(n)}`;
  return "0";
}

/**
 * Draw (or hide) the Doomcoin marker on a token whose actor is doomed.
 * @param {foundry.canvas.placeables.Token} token
 */
export function drawDoomedMarker(token) {
  const doomed = doomsong.doomcoin.isDoomed(token.actor);
  let marker = token.doomsongMarker;
  if ( !doomed ) {
    if ( marker ) marker.visible = false;
    return;
  }
  if ( !marker || marker.destroyed ) {
    marker = token.doomsongMarker = new PIXI.Sprite();
    marker.eventMode = "none";
    token.addChild(marker);
    foundry.canvas.loadTexture(CONFIG.DOOMSONG.ASSETS.crest).then(tex => {
      if ( marker.destroyed ) return;
      marker.texture = tex;
      sizeMarker(token, marker);
    });
  }
  marker.visible = true;
  sizeMarker(token, marker);
}

function sizeMarker(token, marker) {
  const s = Math.round(Math.min(token.w, token.h) * 0.36);
  marker.width = marker.height = s;
  marker.position.set(token.w - (s * 0.8), token.h - (s * 0.8));
}

export { enrichChecks as enrichText } from "./enrichers.mjs";
