/**
 * Special-check references in text: [attack], [attack, +2], [fear, difficulty 7], [endure 5], [death].
 * They become links that open the check dialog pre-filled.
 * Every special check in CONFIG.DOOMSONG.CHECKS can be referenced, including those a module adds during init
 * (example effect tables are not special checks and are left out).
 */

let pattern = null;
let patternKey = "";

/**
 * The regular expression matching a special check reference, rebuilt when the special checks change.
 * Group 1: name; 2: explicit difficulty; 3: modifier; 4: bare difficulty;
 * 5: what failing it gives, after an arrow ("[corruption, difficulty 6 → Hare Pox]": a disease or condition).
 * @returns {RegExp}
 */
export function checkPattern() {
  const names = Object.entries(CONFIG.DOOMSONG.CHECKS)
    .filter(([key, cfg]) => (key !== "standard") && !cfg.example)
    .map(([key]) => key)
    .sort((a, b) => b.length - a.length);
  const key = names.join("|");
  if ( key !== patternKey ) {
    patternKey = key;
    pattern = new RegExp(String.raw`\[(${key})(?:,?\s*(?:difficulty\s*(\d+)|([+\-−]\s*\d+)|(\d+)))?(?:\s*(?:→|-&gt;|->)\s*([^\]<]+?))?\s*\]`, "gi");
  }
  pattern.lastIndex = 0;
  return pattern;
}

/**
 * Parse a match of checkPattern().
 * @param {RegExpMatchArray} match
 * @returns {{kind: string, difficulty: number|null, modifier: number|null, label: string}}
 */
export function parseCheckMatch(match) {
  const kind = match[1].toLowerCase();
  const difficulty = match[2] ?? match[4];
  const mod = match[3]?.replace(/\s/g, "").replace("−", "-");
  const gain = (typeof match[5] === "string") ? match[5].trim() : null;
  const label = match[0].slice(1, -1);
  return {
    kind,
    difficulty: difficulty ? Number(difficulty) : null,
    modifier: mod ? Number(mod) : null,
    gain: gain || null,
    label: gain ? label.replace(/\s*(?:→|-&gt;|->)[\s\S]*$/, "") : label
  };
}

/**
 * Build the HTML string of a check link.
 * @param {RegExpMatchArray} match
 * @returns {string}
 */
export function checkLinkHTML(match, { diseaseItem } = {}) {
  const { kind, difficulty, modifier, gain, label } = parseCheckMatch(match);
  const cfg = CONFIG.DOOMSONG.CHECKS[kind];
  const esc = foundry.utils.escapeHTML;
  const data = [`data-check="${kind}"`];
  if ( difficulty !== null ) data.push(`data-difficulty="${difficulty}"`);
  if ( modifier !== null ) data.push(`data-modifier="${modifier}"`);
  let tip = `Roll ${cfg.label}`;
  if ( gain ) {
    data.push(`data-gain="${esc(gain)}"`);
    tip += `. Failing it gives ${esc(gain)}`;
  }
  // A disease being resisted (see helpers/diseases.mjs): failing it worsens the disease
  if ( diseaseItem ) {
    data.push(`data-disease-item="${diseaseItem}"`);
    tip += ". Failing it worsens the disease";
  }
  return `<a class="ds-check ds-check-${kind}${gain || diseaseItem ? " ds-check-disease" : ""}" ${data.join(" ")} data-tooltip="${tip}">`
    + `<i class="${cfg.icon}" inert></i>${esc(label)}</a>`;
}

/**
 * Replace check references in a plain HTML string (used for rules text rendered by the system).
 * @param {string} text
 * @returns {string}
 */
export function enrichChecks(text, options = {}) {
  if ( !text ) return "";
  return text.replace(checkPattern(), (...args) => checkLinkHTML(args, options));
}

/**
 * Register the TextEditor enricher so journal entries, item descriptions and chat get the links too.
 * Its pattern is fixed when registered, so this waits until every module has added its checks.
 */
export function registerEnrichers() {
  Hooks.once("setup", () => {
    CONFIG.TextEditor.enrichers.push({
      id: "doomsongCheck",
      pattern: new RegExp(checkPattern().source, "gi"),
      enricher: async match => {
        const template = document.createElement("template");
        template.innerHTML = checkLinkHTML(match);
        return template.content.firstElementChild;
      }
    });
  });
}

/**
 * One delegated listener for every check link in the interface.
 * The check is rolled by the selected token's actor, or the user's character.
 */
export function activateCheckLinks() {
  document.body.addEventListener("click", event => {
    const link = event.target.closest("a.ds-check");
    if ( !link ) return;
    event.preventDefault();
    event.stopPropagation();
    const { check, difficulty, modifier, hexEffect, hexCrafter, hexItem, gain, diseaseItem } = link.dataset;
    const sheetActor = link.closest("[data-actor-uuid]")?.dataset.actorUuid;
    const actor = (sheetActor ? foundry.utils.fromUuidSync(sheetActor) : null) ?? doomsong.utils.getSpeakerActor();
    const extra = {};
    // A hex being resisted (see heresy/hex.mjs)
    if ( hexEffect ) extra.hex = { effect: hexEffect, crafter: hexCrafter ?? "", item: hexItem ?? "" };
    // A disease caught on failure, or one being resisted (see helpers/diseases.mjs)
    if ( gain || diseaseItem ) extra.disease = { gain: gain ?? "", item: diseaseItem ?? "" };
    const diseased = diseaseItem ? foundry.utils.fromUuidSync(diseaseItem, { strict: false }) : null;
    doomsong.rollCheck({
      actor: diseased?.parent ?? actor,
      kind: check,
      difficulty: difficulty !== undefined ? Number(difficulty) : undefined,
      fixedModifier: modifier !== undefined ? Number(modifier) : undefined,
      extra: Object.keys(extra).length ? extra : undefined,
      title: hexEffect ? "Resist a Hex" : diseased ? `Resist ${diseased.name}` : gain ? `Resist ${gain}` : undefined
    });
  }, { capture: true });
}
