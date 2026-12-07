import { SYSTEM_PATH } from "../config.mjs";
import { signed } from "./utils.mjs";

/** Partial templates used across sheets. */
const PARTIALS = {
  "ds-stat-shield": "templates/sheets/parts/stat-shield.hbs",
  "ds-ab-row": "templates/apps/act-board-row.hbs",
  "adv-result": "templates/apps/advancement-result.hbs"
};

export function registerHandlebars() {
  Handlebars.registerHelper({
    signed: n => signed(n),
    array: (...args) => args.slice(0, -1),
    isNumber: v => (typeof v === "number") && Number.isFinite(v),
    dsDie: n => CONFIG.DOOMSONG.ASSETS.die(n),
    dsAct: n => CONFIG.DOOMSONG.ASSETS.act(n),
    times: (n, block) => {
      let out = "";
      for ( let i = 0; i < n; i++ ) out += block.fn({ index: i, n: i + 1 });
      return out;
    },
    includes: (list, value) => (list instanceof Set ? list.has(value) : Array.isArray(list) && list.includes(value))
  });

  const paths = Object.fromEntries(Object.entries(PARTIALS).map(([k, v]) => [k, `${SYSTEM_PATH}/${v}`]));
  foundry.applications.handlebars.loadTemplates(paths);
}
