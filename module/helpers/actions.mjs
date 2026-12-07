import { enrichChecks } from "./enrichers.mjs";

/**
 * Combat actions shared by the sheets and the Act Board.
 * Each returns what to do with the action die that paid for it: {status: "spent"|"ready", note},
 * or null when the user cancelled.
 */

const TextEditor = () => foundry.applications.ux.TextEditor.implementation;

/** Find a PC action of the action block by id. */
export function findPcAction(id) {
  for ( const [act, list] of Object.entries(CONFIG.DOOMSONG.PC_ACTIONS) ) {
    const action = list.find(a => a.id === id);
    if ( action ) return { ...action, act: Number(act) };
  }
  return null;
}

/** A small chat note about something a combatant did. */
export function postNote(actor, { act, title, text, img } = {}) {
  const icon = img ?? CONFIG.DOOMSONG.ASSETS.die(act ?? 1);
  return ChatMessage.implementation.create({
    speaker: ChatMessage.implementation.getSpeaker({ actor }),
    content: `<div class="doomsong ds-note-card"><img src="${icon}" alt=""><span><b>${foundry.utils.escapeHTML(title)}.</b> ${text ? enrichChecks(text) : ""}</span></div>`
  });
}

/**
 * Perform one action of the PC action block.
 * @param {Actor} actor
 * @param {string} id               The action id, e.g. "lightStrike".
 * @returns {Promise<{status: string, note?: string}|null>}
 */
export async function usePcAction(actor, id) {
  const action = findPcAction(id);
  if ( !action ) return null;
  switch ( action.type ) {
    case "strike": {
      const weapons = actor.items.filter(i => (i.type === "weapon") && i.system.strikes[action.strike]);
      const weapon = weapons.find(i => i.system.location === "ready") ?? weapons[0];
      const message = await actor.rollCheck("attack", { weapon, strike: action.strike });
      return message ? { status: "spent" } : null;
    }
    case "action":
      postNote(actor, { act: action.act, title: action.label, text: action.text });
      actor.rollCheck("standard", { mode: action.mode });
      return { status: "spent" };
    case "recover": {
      const gain = await foundry.applications.api.DialogV2.wait({
        window: { title: "Recover", icon: "fa-solid fa-person-praying" },
        classes: ["doomsong"],
        content: "<p>Gain <b>+2 footing</b>. Then +1 if you are not adjacent to an enemy, and +1/+2 for a helpful/perfect trait.</p>",
        buttons: [
          { action: "2", label: "+2", default: true },
          { action: "3", label: "+3" },
          { action: "4", label: "+4" },
          { action: "5", label: "+5" }
        ],
        rejectClose: false
      });
      if ( !gain ) return null;
      await actor.modifyResource("footing", Number(gain));
      postNote(actor, { act: action.act, title: "Recover", text: `${actor.name} gains ${gain} footing.` });
      return { status: "spent" };
    }
    case "ready": {
      let note = "";
      if ( action.id === "setUp" ) {
        note = await foundry.applications.api.DialogV2.prompt({
          window: { title: "Set Up", icon: "fa-solid fa-hourglass-half" },
          classes: ["doomsong"],
          content: `<p>State a simple trigger and what you will do, e.g. <i>“When they come around the corner, I shoot.”</i></p>
            <input type="text" name="note" placeholder="When…" autofocus>`,
          ok: { label: "Ready the die", callback: (event, button) => button.form.elements.note.value.trim() },
          rejectClose: false
        });
        if ( note === null || note === undefined ) return null;
      }
      const text = note ? `${action.text}<br><i>“${foundry.utils.escapeHTML(note)}”</i>` : action.text;
      postNote(actor, { act: action.act, title: action.label, text });
      return { status: "ready", note };
    }
    default:
      postNote(actor, { act: action.act, title: action.label, text: action.text });
      return { status: "spent" };
  }
}

/**
 * Spend a readied die for the action it was readied for.
 * @param {Actor} actor
 * @param {object} die              The die data, with its `action` id and `note`.
 * @returns {Promise<{status: string}|null>}
 */
export async function useReadiedDie(actor, die) {
  switch ( die.action ) {
    case "aid":
      postNote(actor, { act: 1, title: "Aid", text: `${actor.name} spends a readied die to count as an ally on a check: <b>+1</b>.` });
      return { status: "spent" };
    case "setUp": {
      const choice = await foundry.applications.api.DialogV2.wait({
        window: { title: "Set Up triggered", icon: "fa-solid fa-hourglass-half" },
        classes: ["doomsong"],
        content: `<p>${die.note ? `<i>“${foundry.utils.escapeHTML(die.note)}”</i><br>` : ""}The trigger is met: spend the die for a Standard Strike or a Standard Action.</p>`,
        buttons: [
          { action: "standardStrike", label: "Standard Strike", icon: "fa-solid fa-khanda", default: true },
          { action: "standardAction", label: "Standard Action", icon: "fa-solid fa-hand" }
        ],
        rejectClose: false
      });
      if ( !choice ) return null;
      return (await usePcAction(actor, choice)) ? { status: "spent" } : null;
    }
    case "withdraw": {
      const message = await actor.rollCheck("retreat", { mode: "focused" });
      return message ? { status: "spent" } : null;
    }
    default:
      postNote(actor, { act: die.value ?? 1, title: "Readied die", text: `${actor.name} spends a readied die.` });
      return { status: "spent" };
  }
}

/**
 * Post an NPC statblock move to chat; its check links stay clickable there.
 * @param {Actor} actor
 * @param {number} index            Index in system.moves.
 * @param {object} [options]
 * @param {boolean} [options.opportunity]   Played as an opportunity action.
 */
export async function useMove(actor, index, { opportunity = false } = {}) {
  const move = actor.system.moves?.[index];
  if ( !move ) return null;
  const text = await TextEditor().enrichHTML(move.text ?? "", { relativeTo: actor, rollData: actor.getRollData() });
  const sub = opportunity ? `Opportunity · Act ${move.act}` : `Act ${move.act}`;
  const content = `<div class="doomsong ds-move-card">
    <div class="ds-card-title"><img src="${CONFIG.DOOMSONG.ASSETS.die(move.act)}" alt=""><span class="blackletter">${foundry.utils.escapeHTML(move.name)}</span><small>${sub}</small></div>
    <div class="ds-item-desc">${text}</div></div>`;
  await ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor }), content });
  return { status: "spent" };
}
