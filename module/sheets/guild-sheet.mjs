import { SYSTEM_PATH } from "../config.mjs";
import DoomsongActorSheet from "./base-actor-sheet.mjs";
import * as extensions from "../helpers/extensions.mjs";
import { sign } from "../helpers/guilds.mjs";
import * as gh from "../guild/guildhall.mjs";
import RoleSheet from "../apps/role-sheet.mjs";

const { DialogV2 } = foundry.applications.api;
const T = name => `${SYSTEM_PATH}/templates/sheets/guild/${name}.hbs`;
const LIST_FIELDS = ["members", "supply"];

/**
 * The Guild Sheet (Doomsong p. 14): the party's anchor. Its roster of recruits and characters, the gear stored
 * at the Guildhall, the contract every member signs and the notes. Extensions add tabs for their campaign's
 * features (facilities, guild roles…) to the guilds that use them.
 */
export default class GuildSheet extends DoomsongActorSheet {

  static DEFAULT_OPTIONS = {
    classes: ["guild"],
    position: { width: 820, height: 780 },
    actions: {
      addMember: GuildSheet.#onAddMember,
      removeMember: GuildSheet.#onRemoveMember,
      openMember: GuildSheet.#onOpenMember,
      addSupply: GuildSheet.#onAddSupply,
      removeSupply: GuildSheet.#onRemoveSupply,
      sign: GuildSheet.#onSign,
      removeSignature: GuildSheet.#onRemoveSignature,
      applyPreset: GuildSheet.#onApplyPreset,
      toggleExtension: GuildSheet.#onToggleExtension,
      startConstruction: GuildSheet.#onStartConstruction,
      shiftConstruction: GuildSheet.#onShiftConstruction,
      completeConstruction: GuildSheet.#onCompleteConstruction,
      cancelConstruction: GuildSheet.#onCancelConstruction,
      removeFacility: GuildSheet.#onRemoveFacility,
      openOffice: GuildSheet.#onOpenOffice
    }
  };

  static PARTS = {
    header: { template: T("header") },
    tabs: { template: T("tabs") },
    members: { template: T("members"), scrollable: [""] },
    storage: { template: T("storage"), scrollable: [""] },
    guildhall: { template: T("guildhall"), scrollable: [""] },
    offices: { template: T("offices"), scrollable: [""] },
    contract: { template: T("contract"), scrollable: [""] },
    notes: { template: T("notes"), scrollable: [""] }
  };

  static TABS = {
    primary: {
      tabs: [
        { id: "members", label: "Members", icon: "fa-solid fa-users" },
        { id: "storage", label: "Storage", icon: "fa-solid fa-box-archive" },
        { id: "guildhall", label: "Guildhall", icon: "fa-solid fa-landmark" },
        { id: "offices", label: "Roles", icon: "fa-solid fa-user-tie" },
        { id: "contract", label: "Contract", icon: "fa-solid fa-file-signature" },
        { id: "notes", label: "Notes", icon: "fa-solid fa-feather" }
      ],
      initial: "members"
    }
  };

  /** The wrapper of an extension's tab; the extension's own template is its content. */
  static EXTENSION_TAB = T("extension-tab");

  /** @override */
  get title() {
    return this.actor.name;
  }

  /* -------------------------------------------- */
  /*  Extensions                                  */
  /* -------------------------------------------- */

  /** The extensions this guild uses that are registered (their module is active). */
  get activeExtensions() {
    return [...this.actor.system.extensions].map(id => extensions.get(id)).filter(Boolean);
  }

  /** The tabs the guild's extensions add, with their part ids. */
  get extensionTabs() {
    return this.activeExtensions.flatMap(ext => ext.guild.tabs.map(tab => ({ ext, tab, partId: `ext-${ext.id}-${tab.id}` })));
  }

  /** @override: extension tabs bring their own click handlers. */
  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);
    for ( const ext of extensions.all() ) {
      for ( const tab of ext.guild.tabs ) Object.assign(options.actions, tab.actions ?? {});
    }
    return options;
  }

  /** @override */
  _configureRenderParts(options) {
    const parts = super._configureRenderParts(options);
    if ( this.limitedView ) return parts;
    const uses = gh.hasGuildhall(this.actor);
    if ( !uses.facilities ) delete parts.guildhall;
    if ( !uses.offices ) delete parts.offices;
    for ( const { tab, partId } of this.extensionTabs ) {
      parts[partId] = { id: partId, template: GuildSheet.EXTENSION_TAB, templates: [tab.template], scrollable: [""] };
    }
    return parts;
  }

  /** @override */
  _getTabsConfig(group) {
    const config = super._getTabsConfig(group);
    if ( (group !== "primary") || !config ) return config;
    const added = this.extensionTabs.map(({ tab, partId }) => ({ id: partId, label: tab.label, icon: tab.icon }));
    const uses = gh.hasGuildhall(this.actor);
    const tabs = config.tabs.filter(t => ((t.id !== "guildhall") || uses.facilities) && ((t.id !== "offices") || uses.offices));
    tabs.splice(tabs.length - 1, 0, ...added); // before the notes
    return { ...config, tabs };
  }

  /* -------------------------------------------- */
  /*  Context                                     */
  /* -------------------------------------------- */

  /** @override */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const actor = this.actor;
    const sys = actor.system;
    const cfg = CONFIG.DOOMSONG.GUILD;
    const actors = sys.memberActors();

    // Roster: the living first, in their order; then the retired, the gone and the dead
    const rank = { active: 0, retired: 1, gone: 2, dead: 3 };
    const members = sys.members.map((m, index) => {
      const a = actors[index];
      const traits = a?.type === "character" ? a.items.filter(i => i.type === "trait").map(i => i.name)
        : a?.type === "npc" ? a.system.traits.map(t => t.name) : [];
      return {
        ...m, index,
        img: a?.img ?? "icons/svg/mystery-man.svg",
        displayName: a?.name ?? m.name,
        linked: !!a,
        missing: !!m.actor && !a,
        kind: a?.type === "character" ? "Character" : a ? "Recruit" : "",
        pc: a?.type === "character",
        autoTraits: traits.join(", "),
        signed: !!a && sys.hasSigned(a),
        statusLabel: cfg.statuses[m.status],
        fallen: m.status !== "active"
      };
    }).sort((a, b) => (rank[a.status] - rank[b.status]) || (a.index - b.index));

    // Storage: the Guildhall's grid, padded to whole rows
    const { columns, minRows } = cfg.storage;
    const stored = actor.items.contents.filter(i => ["weapon", "armour", "gear"].includes(i.type))
      .sort((a, b) => a.sort - b.sort)
      .map(i => ({ ...this._itemContext(i), bulky: i.system.slots >= 2, qty: i.system.quantity }));
    const cells = stored.reduce((n, i) => n + (i.bulky ? 2 : 1), 0);
    const rows = Math.max(minRows, Math.ceil((cells + 1) / columns));

    // The presets and the extensions a guild may use
    const presets = extensions.guildPresets().map(({ ext, preset, key }) => ({ key, name: preset.name, description: preset.description, source: ext.title }));
    const available = extensions.forGuilds().map(ext => ({ id: ext.id, title: ext.title, on: sys.extensions.has(ext.id) }));
    const missing = [...sys.extensions].filter(id => !extensions.get(id));

    // Who may sign: the user's own characters (the GM's: every character) who have not signed yet
    const signers = game.actors.filter(a => (a.type === "character") && a.isOwner && !sys.hasSigned(a))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(a => ({ id: a.id, name: a.name, img: a.img }));

    const d = gh.defs(actor);
    const roles = [...new Set([...cfg.roles, ...this.activeExtensions.flatMap(e => e.guild.roles), ...d.offices.map(o => o.name)])];
    Object.assign(context, this.#guildhallContext(d), { offices: this.#officesContext(d) });

    Object.assign(context, {
      tabs: this._prepareTabs("primary"),
      members,
      counts: {
        active: sys.members.filter(m => m.status === "active").length,
        fallen: sys.members.filter(m => m.status === "dead").length
      },
      statuses: Object.entries(cfg.statuses).map(([value, label]) => ({ value, label })),
      roles,
      stored,
      fillers: Array.from({ length: (rows * columns) - cells }),
      columns,
      supply: sys.supply.map((s, index) => ({ s, index })),
      contractHTML: await this._enrich(sys.contract),
      notesHTML: await this._enrich(sys.notes),
      signatures: sys.signatures.map((s, index) => ({
        ...s, index,
        date: s.time ? new Date(s.time).toLocaleDateString(game.i18n.lang, { year: "numeric", month: "long", day: "numeric" }) : ""
      })),
      signers,
      gmSigner: game.user.isGM && (signers.length > 4),
      presets,
      showPresets: presets.length && this.isEditable && !sys.members.length && !stored.length,
      available,
      missingExtensions: missing,
      badges: this.activeExtensions.map(e => ({ title: e.title, abbr: e.abbr ?? e.title })),
      // Long names get a smaller hand, so they fit the header
      nameSize: this.actor.name.length > 24 ? "longer" : this.actor.name.length > 16 ? "long" : ""
    });
    return context;
  }

  /** The Guildhall tab: the construction under way, the sites and the facilities. */
  #guildhallContext(d) {
    if ( !d.facilities.length ) return {};
    const sys = this.actor.system;
    const isGM = game.user.isGM;
    const construction = gh.currentConstruction(this.actor);
    const builtOn = new Map(sys.facilities.map(f => [f.site, f]));
    const sites = d.sites.map(s => {
      const built = builtOn.get(s.id);
      const facility = built ? d.facilities.find(f => f.id === built.id) : null;
      const busy = construction?.site === s.id;
      return {
        ...s, facility: facility?.name ?? (built ? built.id : null), busy, free: !built && !busy,
        timeLabel: s.time?.factor ? "Halves construction time" : s.time?.weeks ? `+${s.time.weeks} ${s.time.weeks === 1 ? "week" : "weeks"}` : "",
        secret: isGM ? [s.notes, ...(s.events ?? []).map(e => e.text)].filter(Boolean).join(" ") : ""
      };
    });
    const facilities = d.facilities.map(f => {
      const built = sys.facilities.find(x => x.id === f.id);
      const office = f.office ? d.offices.find(o => o.id === f.office) : null;
      return {
        ...f, built: !!built, building: construction?.facility === f.id,
        site: built ? d.sites.find(s => s.id === built.site)?.name ?? "" : "",
        since: built?.day != null ? gh.dayLabel(built.day) : "",
        officeName: office?.name ?? null
      };
    });
    return {
      guildhall: {
        construction, sites, facilities,
        builtCount: facilities.filter(f => f.built).length,
        freeSites: sites.filter(s => s.free),
        toBuild: facilities.filter(f => !f.built && !f.building),
        canStart: isGM && !construction,
        formula: d.formula
      }
    };
  }

  /** The Roles tab: each Guild Role, its holder and whether it is open. */
  #officesContext(d) {
    return d.offices.map(o => {
      const holder = gh.holderOf(this.actor, o.id);
      const facility = o.facility ? d.facilities.find(f => f.id === o.facility) : null;
      const rec = gh.record(this.actor, o.id);
      return {
        id: o.id, name: o.name, icon: o.icon ?? "fa-solid fa-user-tie", trait: o.trait ?? null,
        facility: facility?.name ?? null,
        open: !facility || this.actor.system.hasFacility(facility.id),
        holder: holder.actor ? { name: holder.actor.name, img: holder.actor.img } : holder.npc ? { name: holder.npc, npc: true } : null,
        abilities: gh.officeAbilities(o, rec).map(a => `${a.name} ${a.level}`).join(", "),
        done: Object.values(rec.tasks).reduce((n, c) => n + c, 0)
      };
    });
  }

  /** @override */
  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);
    if ( context.tabs?.[partId] ) context.tab = context.tabs[partId];
    const found = this.extensionTabs.find(t => t.partId === partId);
    if ( found ) {
      const { ext, tab } = found;
      const data = this.actor.system.extensionData?.[ext.id] ?? {};
      context.ext = { id: ext.id, title: ext.title, data, path: `system.extensionData.${ext.id}`, template: tab.template };
      if ( tab.context ) Object.assign(context, await tab.context(this, context));
    }
    return context;
  }

  /** @override: list fields arrive as objects keyed by index; rebuild the arrays over the stored ones. */
  _processFormData(event, form, formData) {
    const data = super._processFormData(event, form, formData);
    for ( const key of LIST_FIELDS ) {
      const value = data.system?.[key];
      if ( !value || Array.isArray(value) ) continue;
      const list = foundry.utils.deepClone(this.actor._source.system[key]);
      for ( const [i, entry] of Object.entries(value) ) {
        if ( (typeof entry === "object") && (typeof list[i] === "object") ) Object.assign(list[i], entry);
        else list[i] = entry;
      }
      data.system[key] = list.filter(e => e !== "");
    }
    return data;
  }

  /** @override */
  async _onRender(context, options) {
    await super._onRender(context, options);
    // Enter in the new supply field adds it, rather than submitting the sheet
    this.element.querySelector("input.gs-new-supply")?.addEventListener("keydown", event => {
      if ( event.key !== "Enter" ) return;
      event.preventDefault();
      GuildSheet.#onAddSupply.call(this);
    });
  }

  /* -------------------------------------------- */
  /*  Drag and drop                               */
  /* -------------------------------------------- */

  /** @override: an actor dropped on the sheet joins the roster. */
  async _onDropActor(event, actor) {
    if ( !this.isEditable || (actor.type === "guild") ) return null;
    const members = foundry.utils.deepClone(this.actor._source.system.members);
    if ( members.some(m => m.actor === actor.uuid) ) return null;
    members.push({ actor: actor.uuid, name: actor.name, role: "", traits: "", status: "active" });
    await this.actor.update({ "system.members": members });
    return actor;
  }

  /* -------------------------------------------- */
  /*  Actions                                     */
  /* -------------------------------------------- */

  static async #onAddMember(event, target) {
    const members = foundry.utils.deepClone(this.actor._source.system.members);
    members.push({ actor: "", name: "", role: target.dataset.role ?? "", traits: "", status: "active" });
    await this.actor.update({ "system.members": members });
  }

  static async #onRemoveMember(event, target) {
    const index = Number(target.closest("[data-index]").dataset.index);
    const members = foundry.utils.deepClone(this.actor._source.system.members);
    const m = members[index];
    if ( !m ) return;
    const name = (m.actor && foundry.utils.fromUuidSync(m.actor, { strict: false })?.name) || m.name || "this member";
    if ( !event.shiftKey ) {
      const ok = await DialogV2.confirm({
        window: { title: "Strike from the Roster" },
        classes: ["doomsong"],
        content: `<p>Strike <b>${foundry.utils.escapeHTML(name)}</b> from the roster? To keep their memory, mark them dead, retired or gone instead.</p>`
      });
      if ( !ok ) return;
    }
    members.splice(index, 1);
    await this.actor.update({ "system.members": members });
  }

  static #onOpenMember(event, target) {
    const index = Number(target.closest("[data-index]").dataset.index);
    const uuid = this.actor.system.members[index]?.actor;
    const actor = uuid && foundry.utils.fromUuidSync(uuid, { strict: false });
    actor?.sheet.render({ force: true });
  }

  static async #onAddSupply() {
    const input = this.element.querySelector("input.gs-new-supply");
    const value = input?.value.trim();
    if ( !value ) return input?.focus();
    await this.actor.update({ "system.supply": [...this.actor._source.system.supply, value] });
  }

  static async #onRemoveSupply(event, target) {
    const list = [...this.actor._source.system.supply];
    list.splice(Number(target.closest("[data-index]").dataset.index), 1);
    await this.actor.update({ "system.supply": list });
  }

  static async #onSign(event, target) {
    const id = target.dataset.actor ?? this.element.querySelector("select.gs-signer")?.value;
    const character = game.actors.get(id);
    if ( character ) await sign(character, this.actor);
  }

  static async #onRemoveSignature(event, target) {
    if ( !game.user.isGM ) return;
    const list = foundry.utils.deepClone(this.actor._source.system.signatures);
    list.splice(Number(target.closest("[data-index]").dataset.index), 1);
    await this.actor.update({ "system.signatures": list });
  }

  static async #onApplyPreset(event, target) {
    const key = target.dataset.key ?? this.element.querySelector("select.gs-preset-pick")?.value;
    if ( !key ) return;
    const found = extensions.guildPresets().find(p => p.key === key);
    const sys = this.actor.system;
    const ownContract = sys.contract && (sys.contract !== extensions.defaultContract());
    if ( sys.members.length || this.actor.items.size || ownContract ) {
      const ok = await DialogV2.confirm({
        window: { title: "Use a Campaign Guild" },
        classes: ["doomsong"],
        content: `<p>Fill this guild as <b>${foundry.utils.escapeHTML(found?.preset.name)}</b>? Its name, purpose, hierarchy, contract and notes are replaced and its recruits join the roster; the actors already enrolled, the signatures and the stored gear are kept.</p>`
      });
      if ( !ok ) return;
    }
    await this.actor.applyGuildPreset(key);
  }

  /* -------------------------------------------- */
  /*  The Guildhall and its roles                 */
  /* -------------------------------------------- */

  static async #onStartConstruction() {
    if ( !game.user.isGM ) return;
    const facility = this.element.querySelector("select[name=ghFacility]")?.value;
    const site = this.element.querySelector("select[name=ghSite]")?.value;
    if ( !facility ) return ui.notifications.warn("Choose a facility to build.");
    await gh.startConstruction(this.actor, { facility, site });
  }

  static async #onShiftConstruction(event, target) {
    if ( !game.user.isGM ) return;
    let days = Number(target.dataset.days);
    if ( target.dataset.roll ) {
      const roll = await new Roll(target.dataset.roll).evaluate();
      if ( game.dice3d ) await game.dice3d.showForRoll(roll, game.user, true);
      days = -roll.total;
      ui.notifications.info(`Construction ${days < 0 ? "shortened" : "lengthened"} by ${Math.abs(days)} days.`);
    }
    await gh.shiftConstruction(this.actor, days);
  }

  static async #onCompleteConstruction() {
    if ( !game.user.isGM ) return;
    const f = await gh.completeConstruction(this.actor);
    if ( f ) await gh.postGuildCard(this.actor, `The <b>${foundry.utils.escapeHTML(f.name)}</b> is finished.`, { icon: f.icon ?? "fa-solid fa-landmark" });
  }

  static async #onCancelConstruction() {
    if ( !game.user.isGM ) return;
    const ok = await DialogV2.confirm({ window: { title: "Stop the Construction" }, classes: ["doomsong"], content: "<p>Give up the construction under way? Its site becomes free again.</p>" });
    if ( ok ) await gh.cancelConstruction(this.actor);
  }

  static async #onRemoveFacility(event, target) {
    if ( !game.user.isGM ) return;
    const id = target.closest("[data-facility]").dataset.facility;
    const ok = await DialogV2.confirm({ window: { title: "Pull Down a Facility" }, classes: ["doomsong"], content: "<p>Remove this facility from the Guildhall? Its site becomes free again.</p>" });
    if ( ok ) await gh.removeFacility(this.actor, id);
  }

  static #onOpenOffice(event, target) {
    RoleSheet.open(this.actor, target.closest("[data-office]").dataset.office);
  }

  static async #onToggleExtension(event, target) {
    if ( !this.isEditable ) return;
    const id = target.dataset.id;
    const set = new Set(this.actor._source.system.extensions);
    if ( set.has(id) ) set.delete(id);
    else set.add(id);
    await this.actor.update({ "system.extensions": [...set] });
  }
}
