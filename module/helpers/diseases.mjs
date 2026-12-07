import * as catalog from "./catalog.mjs";
import { enrichChecks } from "./enrichers.mjs";

/**
 * Diseases (Lord Have Mercy Upon Us, p. 42): conditions of kind "disease" with stages.
 * - Failing to resist a disease's [corruption] gives it at Stage 1 (a check link "[corruption, difficulty 6 → Hare Pox]").
 * - D6 days later (system.disease.interval), the afflicted must resist [corruption, difficulty 5] (system.disease.resist)
 *   or progress to the next stage; again every D6 days until cured or dead. The countdown runs at dawn.
 * - Each stage may do something when reached (reach) and at each dawn (dawn).
 * - Treatment tables tell what research finds (system.disease.treatment, a roll table's name).
 * - Who dies infected may rise again (system.disease.onDeath, told to the GM).
 *
 * Stage effects are plain objects, so a book can describe them as data:
 *   {condition: "Uneasy"}                gain a condition (from the compendia if described there)
 *   {trait: "Half-blind"}                gain a trait
 *   {maxToughness: -1}                   lose (or gain) maximum toughness, for good
 *   {roll: "1d6", text: "loses {n} teeth"}
 *   {check: "[death, difficulty 6]"}     a check to roll (others: true for a check made by those nearby)
 *   {coin: {crest: [effects], skull: [effects]}}   flip the Doomcoin
 *   {death: true, text: "dies of terror"}
 *   {cure: true}                         the disease ends
 *   {text: "…"}                          a reminder
 */

const esc = s => foundry.utils.escapeHTML(String(s ?? ""));

/** The diseases of an actor. */
export function diseasesOf(actor) {
  return actor?.items.filter(i => (i.type === "condition") && (i.system.kind === "disease")) ?? [];
}

/** The stage data of a disease's current stage (or another). */
function stageOf(item, stage = item.system.disease.stage) {
  return item.system.disease.stages[stage - 1] ?? null;
}

/** What a character sheet shows of a disease. */
export function rowData(item) {
  if ( !item ) return null;
  const d = item.system.disease;
  const max = d.stages.length;
  const last = !!max && (d.stage >= max);
  const nextLabel = (last || (d.nextCheck === null)) ? "" : d.nextCheck <= 1 ? "Resist it at dawn" : `Resist it in ${d.nextCheck} days`;
  const stageText = stageOf(item)?.text ?? "";
  return {
    stage: d.stage,
    max,
    pips: max ? Array.from({ length: max }, (_, i) => ({ filled: i < d.stage })) : [],
    next: d.nextCheck,
    nextLabel,
    stageText,
    tip: `<p><b>Stage ${d.stage}${max ? ` of ${max}` : ""}.</b> ${esc(stageText)}</p>${nextLabel ? `<p><em>${nextLabel} (corruption, difficulty ${d.resist}).</em></p>` : ""}`,
    canTreat: !!d.treatment
  };
}

/** A short description of an effect, for the dawn review. */
export function describe(effect) {
  if ( effect.check ) {
    const check = effect.check.replace(/\s*(?:→|->)[^\]]*/, "").replace(/[[\]]/g, "");
    return effect.text ? `${effect.text}: ${check}` : check;
  }
  if ( effect.text && !effect.roll ) return effect.text;
  if ( effect.condition ) return `gains ${effect.condition}`;
  if ( effect.trait ) return `gains the ${effect.trait} trait`;
  if ( effect.maxToughness ) return `${effect.maxToughness > 0 ? "+" : ""}${effect.maxToughness} maximum toughness`;
  if ( effect.roll ) return (effect.text ?? "rolls {n}").replace("{n}", effect.roll.toUpperCase().replace(/^1D/, "D"));
  if ( effect.check ) return effect.check.replace(/\s*(?:→|->)[^\]]*/, "").replace(/[[\]]/g, "");
  if ( effect.coin ) return "flips the Doomcoin";
  if ( effect.death ) return "dies";
  if ( effect.cure ) return "is cured";
  return "";
}

/** Roll a number of days (or anything) and show the dice. */
async function rollDice(formula) {
  const roll = await new Roll(formula).evaluate();
  if ( game.dice3d ) await game.dice3d.showForRoll(roll, game.user, true);
  return roll.total;
}

/**
 * Apply a stage's effects to the afflicted.
 * @param {Actor} actor
 * @param {Item} item        The disease.
 * @param {object[]} effects
 * @returns {Promise<string[]>}  HTML lines telling what happened.
 */
export async function applyEffects(actor, item, effects = []) {
  const lines = [];
  for ( const e of effects ) {
    if ( e.condition ) {
      if ( await actor.addCondition(e.condition) ) lines.push(`gains <b>${esc(e.condition)}</b>.`);
    }
    else if ( e.trait ) {
      if ( actor.items.some(i => (i.type === "trait") && (catalog.normName(i.name) === catalog.normName(e.trait))) ) continue;
      const found = await catalog.findItem(["trait"], e.trait);
      const data = found && !found.generic ? catalog.itemData(found.doc) : { type: "trait", name: e.trait, img: CONFIG.DOOMSONG.ITEM_ICONS.trait };
      await actor.createEmbeddedDocuments("Item", [data]);
      lines.push(`gains the <b>${esc(e.trait)}</b> trait.`);
    }
    else if ( e.maxToughness ) {
      const t = actor._source.system.toughness;
      const max = Math.max(0, t.max + e.maxToughness);
      await actor.update({ "system.toughness.max": max, "system.toughness.value": Math.min(t.value, max) });
      lines.push(`${e.maxToughness < 0 ? "loses" : "gains"} <b>${Math.abs(e.maxToughness)}</b> maximum toughness.`);
    }
    else if ( e.roll ) {
      const n = await rollDice(e.roll);
      lines.push(esc(e.text ?? "rolls {n}").replace("{n}", `<b>${n}</b>`) + ` <small>(${esc(e.roll)})</small>.`);
    }
    else if ( e.check ) {
      // A check for those nearby is rolled by them, not by the afflicted
      const link = enrichChecks(esc(e.check).replace("-&gt;", "→"));
      lines.push(e.others ? `<span class="dz-others">${esc(e.text ?? "Those nearby")}: ${link}</span>`
        : `<span data-actor-uuid="${actor.uuid}">${e.text ? `${esc(e.text)}: ` : "must "}${link}</span>`);
    }
    else if ( e.coin ) {
      const face = (await rollDice("1dc")) === 1 ? "crest" : "skull";
      lines.push(`flips <b>${face}</b>.`);
      lines.push(...await applyEffects(actor, item, e.coin[face] ?? []));
    }
    else if ( e.death ) {
      await actor.toggleStatusEffect("dead", { active: true, overlay: true });
      lines.push(`<b>${esc(e.text ?? "dies")}</b>.`);
    }
    else if ( e.cure ) {
      if ( actor.items.get(item.id) ) await item.delete();
      lines.push(`is cured of <b>${esc(item.name)}</b>.`);
    }
    else if ( e.text ) lines.push(esc(e.text) + (/[.!?]$/.test(e.text) ? "" : "."));
  }
  return lines;
}

/** Post what a disease did, for all to see. */
async function post(actor, title, lines, { icon = "fa-solid fa-virus" } = {}) {
  if ( !lines.length ) return;
  const content = `<div class="doomsong ds-time-card ds-disease-card"><header><i class="${icon}"></i><span class="blackletter">${esc(title)}</span><small>${esc(actor.name)}</small></header>`
    + `<ul>${lines.map(l => `<li>${/^[a-z]/.test(l) ? `${esc(actor.name)} ${l}` : l}</li>`).join("")}</ul></div>`;
  await ChatMessage.create({ content, speaker: ChatMessage.getSpeaker({ actor }) });
}

/**
 * Catch a disease (at Stage 1), or gain the condition of that name if it is not a disease.
 * @param {Actor} actor
 * @param {string} name
 * @returns {Promise<{item: Item, days: number}|null>}  Null if the actor already has it.
 */
export async function contract(actor, name) {
  if ( !actor || actor.hasCondition(name) ) return null;
  const found = await catalog.findItem(["condition"], name);
  const data = found && !found.generic ? catalog.itemData(found.doc)
    : { type: "condition", name, img: CONFIG.DOOMSONG.ITEM_ICONS.condition, system: {} };
  if ( data.system?.kind !== "disease" ) {
    const [item] = await actor.createEmbeddedDocuments("Item", [data]);
    return { item, days: 0 };
  }
  const days = await rollDice(data.system.disease?.interval || "1d6");
  foundry.utils.setProperty(data, "system.disease.stage", 1);
  foundry.utils.setProperty(data, "system.disease.nextCheck", days);
  const [item] = await actor.createEmbeddedDocuments("Item", [data]);
  const stage = stageOf(item, 1);
  const lines = [`catches <b>${esc(item.name)}</b> (Stage 1). They must resist it in <b>${days}</b> ${days === 1 ? "day" : "days"}.`];
  if ( stage?.text ) lines.push(`<em>${esc(stage.text)}</em>`);
  lines.push(...await applyEffects(actor, item, stage?.reach));
  await post(actor, item.name, lines);
  return { item, days };
}

/**
 * The disease progresses to its next stage, and does what that stage does when reached.
 * @param {Item} item
 * @returns {Promise<number|null>}  The new stage.
 */
export async function worsen(item) {
  const actor = item?.parent;
  if ( !actor ) return null;
  const d = item.system.disease;
  if ( d.stages.length && (d.stage >= d.stages.length) ) return null;
  const stage = d.stage + 1;
  await item.update({ "system.disease.stage": stage });
  const data = stageOf(item, stage);
  const lines = [`<b>${esc(item.name)}</b> worsens to Stage ${stage}.`];
  if ( data?.text ) lines.push(`<em>${esc(data.text)}</em>`);
  lines.push(...await applyEffects(actor, item, data?.reach));
  await post(actor, item.name, lines);
  return stage;
}

/**
 * Set a disease's stage by hand (a treatment that eases it, the GM's correction). Stage 0 cures it.
 * Nothing happens on reaching the stage: going down a stage does not trigger it again.
 * @param {Item} item
 * @param {number} stage
 */
export async function setStage(item, stage) {
  const actor = item?.parent;
  if ( !actor ) return;
  const max = item.system.disease.stages.length || Infinity;
  stage = Math.clamp(stage, 0, max);
  if ( stage === 0 ) return cure(item);
  if ( stage === item.system.disease.stage ) return;
  await item.update({ "system.disease.stage": stage });
  await post(actor, item.name, [`<b>${esc(item.name)}</b> is now at Stage ${stage}.`]);
}

/** The disease ends. */
export async function cure(item) {
  const actor = item?.parent;
  if ( !actor ) return;
  await item.delete();
  await post(actor, item.name, [`is cured of <b>${esc(item.name)}</b>.`], { icon: "fa-solid fa-hand-holding-medical" });
}

/** Roll on a disease's treatment table: what research or a knowledgeable soul tells. */
export async function treat(item) {
  const name = item?.system.disease.treatment;
  const table = name ? await catalog.findTable(name) : null;
  if ( !table ) return ui.notifications.warn(`No treatment table "${name}" in the compendia.`);
  return table.draw();
}

/* -------------------------------------------- */
/*  Dawn                                        */
/* -------------------------------------------- */

/**
 * What dawn does to the diseased: the stage's dawn effects, and the countdown to the next check.
 * @param {Actor[]} pcs
 * @returns {object[]}  Rows for the dawn review.
 */
export function dawnRows(pcs) {
  return pcs.filter(a => !a.statuses.has("dead")).flatMap(a => diseasesOf(a).map(i => {
    const d = i.system.disease;
    // At its last stage a disease cannot worsen: no more checks, only what the stage does
    const last = !!d.stages.length && (d.stage >= d.stages.length);
    const due = !last && ((d.nextCheck ?? 0) <= 1);
    const parts = (stageOf(i)?.dawn ?? []).map(describe).filter(Boolean).map(text => ({ text, bad: true }));
    if ( due ) parts.push({ text: `must resist (corruption, difficulty ${d.resist}) or worsen`, bad: true });
    else if ( !last ) parts.push({ text: `resists in ${d.nextCheck} days, then one less` });
    else if ( !parts.length ) parts.push({ text: "at its last stage" });
    return {
      key: `${a.id}.${i.id}`, actorId: a.id, itemId: i.id, actor: a.name, img: i.img, name: i.name,
      stage: d.stage, max: d.stages.length, due, last, days: d.nextCheck ?? 0,
      resist: d.resist, parts, apply: true
    };
  }));
}

/**
 * Apply the dawn rows that are ticked.
 * @param {object[]} rows
 * @returns {Promise<string[]>}  HTML lines for the dawn summary.
 */
export async function applyDawn(rows) {
  const lines = [];
  for ( const r of rows.filter(r => r.apply) ) {
    const actor = game.actors.get(r.actorId);
    const item = actor?.items.get(r.itemId);
    if ( !item || actor.statuses.has("dead") ) continue;
    const said = await applyEffects(actor, item, stageOf(item)?.dawn);
    // The effects may have cured or killed
    if ( !actor.items.get(item.id) || actor.statuses.has("dead") ) {
      lines.push(`<b>${esc(actor.name)}</b> (${esc(item.name)}): ${said.join(" ")}`);
      continue;
    }
    if ( r.due ) {
      const days = await rollDice(item.system.disease.interval || "1d6");
      await item.update({ "system.disease.nextCheck": days });
      const link = enrichChecks(`[corruption, difficulty ${item.system.disease.resist}]`, { diseaseItem: item.uuid });
      said.push(`<span data-actor-uuid="${actor.uuid}">must resist ${link}</span> or worsen; next check in ${days} ${days === 1 ? "day" : "days"}.`);
    }
    else if ( !r.last ) await item.update({ "system.disease.nextCheck": Math.max(0, (item.system.disease.nextCheck ?? 1) - 1) });
    if ( said.length ) lines.push(`<b>${esc(actor.name)}</b> (${esc(item.name)}, Stage ${item.system.disease.stage}): ${said.join(" ")}`);
  }
  return lines;
}

/* -------------------------------------------- */
/*  Death                                       */
/* -------------------------------------------- */

/** Who dies infected may rise again: tell the GM (once, from the client that killed them). */
export function registerHooks() {
  Hooks.on("createActiveEffect", (effect, options, userId) => {
    if ( (userId !== game.user.id) || !effect.statuses?.has("dead") ) return;
    const actor = effect.parent;
    if ( !(actor instanceof Actor) ) return;
    // Diseases that tell the same thing are told once
    const byNote = new Map();
    for ( const i of diseasesOf(actor).filter(i => i.system.disease.onDeath) ) {
      byNote.set(i.system.disease.onDeath, [...(byNote.get(i.system.disease.onDeath) ?? []), i.name]);
    }
    const notes = [...byNote].map(([note, names]) => `<li><b>${names.map(esc).join(", ")}:</b> ${esc(note)}</li>`);
    if ( !notes.length ) return;
    ChatMessage.create({
      whisper: game.users.filter(u => u.isGM).map(u => u.id), speaker: { alias: actor.name },
      content: `<div class="doomsong ds-time-card ds-disease-card"><header><i class="fa-solid fa-skull"></i><span class="blackletter">Died Infected</span><small>for the GM</small></header>`
        + `<p><b>${esc(actor.name)}</b> died with a disease.</p><ul>${notes.join("")}</ul></div>`
    });
  });
}
