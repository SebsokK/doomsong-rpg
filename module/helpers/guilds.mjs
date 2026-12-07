/**
 * Finding the world's guilds, and signing a guild's contract on behalf of a character.
 */

const { DialogV2 } = foundry.applications.api;
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));

/** Every guild of the world. */
export function guilds() {
  return game.actors.filter(a => a.type === "guild");
}

/**
 * The party: the active characters of the guilds' rosters when they name any; otherwise the characters with
 * a player owner, or every character when none has one.
 * @returns {Actor[]}
 */
export function party() {
  const members = [...new Set(guilds().flatMap(g => g.system.activeCharacters))];
  if ( members.length ) return members.sort((a, b) => a.name.localeCompare(b.name));
  const all = game.actors.filter(a => a.type === "character");
  const played = all.filter(a => a.hasPlayerOwner);
  return (played.length ? played : all).sort((a, b) => a.name.localeCompare(b.name));
}

/** The guilds a character is a member of (in any standing). */
export function guildsOf(actor) {
  return guilds().filter(g => g.system.members.some(m => m.actor === actor.uuid));
}

/**
 * The guild a character joins: theirs if they are already on a roster, the only one if there is one,
 * otherwise the user chooses.
 * @param {Actor} character
 * @returns {Promise<Actor|null>}
 */
export async function chooseGuild(character) {
  const all = guilds();
  const mine = guildsOf(character);
  if ( mine.length === 1 ) return mine[0];
  if ( all.length <= 1 ) return all[0] ?? null;
  const options = all.map(g => `<option value="${g.id}">${esc(g.name)}</option>`).join("");
  const id = await DialogV2.prompt({
    window: { title: "Join a Guild", icon: "fa-solid fa-file-signature" },
    classes: ["doomsong"],
    content: `<p>Which guild does <b>${esc(character.name)}</b> join?</p><select name="guild" autofocus>${options}</select>`,
    ok: { label: "Sign", icon: "fa-solid fa-file-signature", callback: (event, button) => button.form.elements.guild.value },
    rejectClose: false
  });
  return id ? game.actors.get(id) : null;
}

/**
 * Sign a character up to a guild, telling the user what happened.
 * @param {Actor} character
 * @param {Actor} [guild]    Chosen with chooseGuild when not given.
 * @returns {Promise<Actor|null>}  The guild signed, if any.
 */
export async function sign(character, guild) {
  guild ??= await chooseGuild(character);
  if ( !guild ) {
    if ( !guilds().length ) ui.notifications.info("There is no guild yet: the Gamemaster can create one in the Actors tab, then you can sign its contract from its sheet.");
    return null;
  }
  const added = await guild.signContract(character);
  if ( added ) ui.notifications.info(`${character.name} signed the contract of ${guild.name}.`);
  return guild;
}
