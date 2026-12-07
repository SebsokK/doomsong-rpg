/**
 * Parse a Doomsong NPC statblock pasted from the books (plain or layout PDF text).
 *
 * What the text gives: name, toughness then footing (the two badges), a line of traits, then
 * "Name. Text" entries: abilities first, then the action block. What it does not give: the act of
 * each move (the dice are pictures) and which trait is defining (underlined). Those are guessed
 * here and corrected by the GM in the importer's preview.
 */

/** Small words that may stay lowercase in an entry name ("Man of God"). */
const NAME_SMALL_WORDS = new Set(["of", "the", "a", "an", "and", "to", "in", "on", "at", "for", "with", "from", "or"]);

/** Openings that mark a passive ability rather than an action. */
const ABILITY_OPENING = /^(see\b|if\b|while\b|when\b|whenever\b|all\b|any\b|humans\b|immune\b|treat\b|upon\b|as long as\b|each time\b|it is\b|they are\b)/i;
const ABILITY_HINT = /\b(see (page|left|right|p\.)|ignores?\b|immune to|cannot be|is immune|are immune|counts as)/i;

/** A trait line: bullets between words, or words spaced apart where the bullets were dropped. */
const TRAIT_LINE = /[•·◆●♦∙⋅]|ï‚­|[a-z]\s{2,}[a-z]/;

/** Glyphs used as bullets between traits, as they come out of PDF copy. */
const BULLETS = /[•·◆●♦∙⋅•·◆●♦|;,]|ï‚­|\s{2,}/g;

/**
 * @typedef {object} ParsedStatblock
 * @property {string} name
 * @property {number|null} toughness
 * @property {number|null} footing
 * @property {{name: string, defining: boolean}[]} traits
 * @property {{name: string, text: string, kind: "ability"|number}[]} entries   kind: "ability" or an act 1-6
 * @property {boolean} large
 * @property {string[]} warnings
 */

/**
 * @param {string} raw
 * @returns {ParsedStatblock}
 */
export function parseStatblock(raw) {
  const warnings = [];
  const lines = cleanLines(raw);

  // Split the header (before the first entry) from the entries
  const firstEntry = lines.findIndex(l => entryStart(l.text));
  const header = firstEntry === -1 ? lines : lines.slice(0, firstEntry);
  const body = firstEntry === -1 ? [] : lines.slice(firstEntry);

  // Header: integers are the badges (toughness first); the trait line is the one with bullets,
  // and the name is the line just before it
  const numbers = [];
  const words = [];
  for ( const { text } of header ) {
    if ( /^\d{1,2}$/.test(text) ) {
      numbers.push(Number(text));
      continue;
    }
    // A line may carry a name and a badge: "Militia      3"
    const m = text.match(/^(.*?)\s+(\d{1,2})$/);
    if ( m && !/\d/.test(m[1]) ) {
      words.push(m[1].trim());
      numbers.push(Number(m[2]));
    }
    else words.push(text);
  }
  const isTraitLine = w => TRAIT_LINE.test(w) || /choose a ?tr ?ait/i.test(w);
  let traitIndex = words.findIndex(isTraitLine);
  if ( traitIndex === -1 ) traitIndex = words.length > 1 ? 1 : -1;
  const nameIndex = traitIndex > 0 ? traitIndex - 1 : 0;
  const name = fixKerning(words[nameIndex] ?? "");
  const traits = splitTraits(traitIndex >= 0 ? words[traitIndex] : "");
  if ( !name ) warnings.push("No name found.");
  if ( numbers.length < 2 ) warnings.push("Toughness and footing were not both found.");

  // Entries
  const entries = [];
  let current = null;
  for ( const { text, indent } of body ) {
    const start = entryStart(text);
    if ( start ) {
      current = { name: start.name, text: start.text, indent };
      entries.push(current);
    }
    else if ( current ) current.text = joinText(current.text, text);
  }
  for ( const e of entries ) e.text = tidyText(e.text);

  // Abilities vs moves: indentation when the text kept it, otherwise the leading run of passive entries
  const kinds = classify(entries);
  const moves = entries.filter((e, i) => kinds[i] === "move");
  const acts = guessActs(moves.length);
  let m = 0;
  const result = entries.map((e, i) => ({
    name: e.name,
    text: e.text,
    kind: kinds[i] === "ability" ? "ability" : acts[m++]
  }));
  if ( !moves.length && entries.length ) warnings.push("No action block found: every entry was read as an ability.");
  if ( moves.length && (moves.length !== 6) ) {
    warnings.push(`${moves.length} actions for 6 acts: check which act each one belongs to.`);
  }

  return {
    name,
    toughness: numbers[0] ?? null,
    footing: numbers[1] ?? null,
    traits,
    entries: result,
    large: traits.some(t => t.name.toLowerCase() === "large"),
    warnings
  };
}

/* -------------------------------------------- */

/** Normalise the pasted text into lines, keeping each line's indentation. */
function cleanLines(raw) {
  return String(raw ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/ /g, " ")
    .replace(/[‘’]/g, "'")
    .replace(/â€™/g, "'")
    .replace(/â€”/g, "—")
    .split("\n")
    .map(line => {
      // Page numbers stuck at the end of a layout line
      line = line.replace(/(\S)\s{3,}\d{3}\s*$/, "$1");
      const indent = line.match(/^\s*/)[0].length;
      return { text: line.trim(), indent };
    })
    .filter(({ text }) => {
      if ( !text ) return false;
      if ( /^\d{3}$/.test(text) ) return false; // page number
      if ( /^[A-Z0-9 &:,'’\-]{6,}$/.test(text) && /[A-Z]{3}/.test(text) ) return false; // running header
      return true;
    });
}

/**
 * Does this line open an entry ("Lethal Venom. If the Eddervine…")?
 * @returns {{name: string, text: string}|null}
 */
function entryStart(line) {
  const m = line.match(/^([A-Z][A-Za-z'’\-]*(?: [A-Za-z'’\-]+){0,4})\.(?:\s+(.*))?$/);
  if ( !m ) return null;
  const name = m[1];
  const words = name.split(" ");
  const titled = words.every((w, i) => /^[A-Z]/.test(w) || ((i > 0) && NAME_SMALL_WORDS.has(w)));
  if ( !titled ) return null;
  return { name, text: m[2] ?? "" };
}

/** Join a continuation line to an entry's text. */
function joinText(text, line) {
  if ( !text ) return line;
  if ( line.startsWith("*") ) return `${text} ${line}`;
  // A word hyphenated across lines ("re-" / "build") keeps its hyphen; other lines join with a space
  return /-$/.test(text) && /^[a-z]/.test(line) ? `${text}${line}` : `${text} ${line}`;
}

/** Clean up an entry's text: spacing inside check brackets, stray spaces. */
function tidyText(text) {
  return text
    .replace(/\s+/g, " ")
    .replace(/\[\s*/g, "[")
    .replace(/\s*\]/g, "]")
    .replace(/\[([a-z]+)\s*,\s*/gi, "[$1, ")
    .trim();
}

/** Split the trait line on bullets, repairing letters split by PDF kerning. */
function splitTraits(line) {
  if ( !line ) return [];
  return line.split(BULLETS)
    .map(t => fixKerning(t.trim()))
    .filter(t => t && !/^choose a trait$/i.test(t) && !/^\d+$/.test(t))
    .map(name => ({ name: name.toLowerCase(), defining: false }));
}

/** "br awler" → "brawler", "tr ait" → "trait", "M ilitia" → "Militia". */
function fixKerning(text) {
  let words = text.split(" ").filter(Boolean);
  for ( let i = 0; i < words.length - 1; i++ ) {
    const a = words[i];
    const b = words[i + 1];
    const short = w => (w.length <= 2) && !NAME_SMALL_WORDS.has(w.toLowerCase());
    if ( NAME_SMALL_WORDS.has(a.toLowerCase()) ) continue;
    if ( (short(a) || short(b)) && /^[A-Za-z]+$/.test(a) && /^[a-z]+$/.test(b) ) {
      words.splice(i, 2, a + b);
      i--;
    }
  }
  return words.join(" ");
}

/**
 * Which entries are abilities and which are actions?
 * @returns {("ability"|"move")[]}
 */
function classify(entries) {
  const n = entries.length;
  if ( !n ) return [];

  // Layout text: the action block is indented deeper than the abilities
  const indents = [...new Set(entries.map(e => e.indent))].sort((a, b) => a - b);
  if ( (indents.length >= 2) && (indents.at(-1) - indents[0] >= 2) ) {
    const deep = indents.at(-1);
    const firstDeep = entries.findIndex(e => e.indent >= deep - 1);
    if ( (firstDeep > 0) && entries.slice(firstDeep).every(e => e.indent >= deep - 1) ) {
      return entries.map((e, i) => (i < firstDeep ? "ability" : "move"));
    }
  }

  // Plain text: the leading run of passive-sounding entries are abilities
  const passive = e => ABILITY_OPENING.test(e.text) || ABILITY_HINT.test(e.text);
  let split = 0;
  while ( (split < n) && passive(entries[split]) ) split++;
  // Keep at least one action, and never more than the entries beyond the first six from the end
  if ( split === n ) split = Math.max(0, n - 6);
  if ( (split === 0) && (n > 6) ) split = n - 6;
  return entries.map((e, i) => (i < split ? "ability" : "move"));
}

/** Spread n actions over the six acts, in order. */
function guessActs(n) {
  if ( n <= 0 ) return [];
  if ( n <= 6 ) return Array.from({ length: n }, (_, i) => (n === 6 ? i + 1 : Math.min(6, Math.round(((i + 0.5) * 6) / n + 0.5))));
  return Array.from({ length: n }, (_, i) => Math.min(6, Math.floor((i * 6) / n) + 1));
}
