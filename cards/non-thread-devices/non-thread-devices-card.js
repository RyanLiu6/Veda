/* Non-Thread Devices Card
 * Auto-discovers smart-home devices that are not part of the Thread mesh and
 * renders native Home Assistant tile cards in a responsive grid.
 *
 * Thread devices are identified by their Matter Thread diagnostic entities in
 * the entity registry (including disabled diagnostics), so discovery does not
 * depend on the routing-role entity being enabled.
 */
const THREAD_ROLE_RE = /_thread_routing_role(?:_\d+)?$/;

const DOMAINS = [
  { domain: "climate", group: "climate", priority: 0, displayOrder: 0 },
  { domain: "vacuum", group: "devices", priority: 1, displayOrder: 10 },
  { domain: "cover", group: "devices", priority: 2, displayOrder: 12 },
  { domain: "lock", group: "devices", priority: 3, displayOrder: 13 },
  { domain: "light", group: "devices", priority: 4, displayOrder: 11 },
  { domain: "camera", group: "cameras", priority: 5, displayOrder: 20 },
  { domain: "fan", group: "devices", priority: 6, displayOrder: 14 },
  { domain: "media_player", group: "devices", priority: 7, displayOrder: 15 },
  { domain: "water_heater", group: "devices", priority: 8, displayOrder: 16 },
  { domain: "humidifier", group: "devices", priority: 9, displayOrder: 17 },
  { domain: "lawn_mower", group: "devices", priority: 10, displayOrder: 18 },
  { domain: "siren", group: "devices", priority: 11, displayOrder: 19 },
  { domain: "valve", group: "devices", priority: 12, displayOrder: 21 },
  { domain: "switch", group: "devices", priority: 13, displayOrder: 22 },
];
const DOMAIN_MAP = Object.fromEntries(DOMAINS.map((d) => [d.domain, d]));

const ICONS = {
  "mdi:air-conditioner": { icon: "mdi:air-conditioner", color: "blue" },
  "mdi:thermostat": { icon: "mdi:thermostat", color: "deep-orange" },
  "mdi:robot-vacuum": { icon: "mdi:robot-vacuum", color: "teal" },
  "mdi:led-strip-variant": { icon: "mdi:led-strip-variant", color: "amber" },
  "mdi:garage": { icon: "mdi:garage", color: "blue" },
  "mdi:cctv": { icon: "mdi:cctv", color: "purple" },
  "mdi:doorbell-video": { icon: "mdi:doorbell-video", color: "green" },
  "mdi:lock": { icon: "mdi:lock", color: "indigo" },
  "mdi:fan": { icon: "mdi:fan", color: "teal" },
  "mdi:cast-connected": { icon: "mdi:cast-connected", color: "purple" },
  "mdi:toggle-switch-outline": { icon: "mdi:toggle-switch-outline", color: "teal" },
  "mdi:devices": { icon: "mdi:devices", color: "blue" },
};

const esc = (x) =>
  String(x ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[c]));

class NonThreadDevicesCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._hass = null;
    this._items = null;
    this._sig = "";
    this._regKey = "";
    this._raf = null;
    this._renderToken = 0;
    this._tiles = [];
    this._built = false;
    this._helpersPromise = null;
    this._config = {};
    this._exclude = new Set();
    this._include = new Set();
  }

  setConfig(config) {
    this._config = config || {};
    this._exclude = new Set(
      Array.isArray(this._config.exclude) ? this._config.exclude.map(String) : []
    );
    this._include = new Set(
      Array.isArray(this._config.include) ? this._config.include.map(String) : []
    );
    if (this._built) this._refresh(true);
  }

  connectedCallback() {
    this._built = true;
    if (this._hass) this._refresh(true);
  }

  disconnectedCallback() {
    if (this._raf) cancelAnimationFrame(this._raf);
    this._raf = null;
  }

  getCardSize() {
    return 12;
  }

  set hass(hass) {
    this._hass = hass;
    for (const tile of this._tiles) {
      // Keep native tile cards live without re-rendering the whole grid.
      try {
        tile.hass = hass;
      } catch (_err) {
        // Ignore a tile being replaced during a rebuild.
      }
    }
    if (!this._built) return;
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => {
      this._raf = null;
      this._refresh();
    });
  }

  _getHelpers() {
    if (!this._helpersPromise) {
      this._helpersPromise = Promise.resolve(
        typeof window.loadCardHelpers === "function" ? window.loadCardHelpers() : null
      ).catch(() => null);
    }
    return this._helpersPromise;
  }

  _deviceName(device) {
    return String(device?.name_by_user || device?.name || "").trim();
  }

  _isExcluded(entityId) {
    return this._exclude.has(entityId);
  }

  _isIncluded(entityId) {
    return this._include.has(entityId);
  }

  _isThreadRoleEntity(entityId) {
    return THREAD_ROLE_RE.test(entityId);
  }

  _threadDeviceIds(hass) {
    const ids = new Set();
    const entities = hass.entities || {};
    const states = hass.states || {};
    const add = (eid) => {
      if (!this._isThreadRoleEntity(eid)) return;
      const ent = entities[eid];
      if (ent?.device_id) ids.add(ent.device_id);
    };
    for (const eid of Object.keys(entities)) add(eid);
    for (const eid of Object.keys(states)) add(eid);
    return ids;
  }

  _isVacuumMapCamera(ent) {
    return !!ent && ent.platform === "dreame_vacuum";
  }

  _nameFor(ent, dev, state, areaName, domain) {
    let raw = String(
      state?.attributes?.friendly_name ||
        ent?.original_name ||
        ent?.name ||
        dev?.name_by_user ||
        dev?.name ||
        ent?.entity_id ||
        ""
    )
      .replace(/\s+/g, " ")
      .trim();
    if (!raw) raw = ent?.entity_id || "";

    let name = raw;
    if (domain === "cover") {
      const coverName = ent?.name || ent?.original_name;
      if (coverName) name = String(coverName).trim();
    }
    if (domain === "climate") {
      if (/ Air Conditioner$/i.test(raw)) {
        const shortArea = String(areaName || "")
          .replace(/\s*\[[UG]\]\s*$/i, "")
          .trim();
        name = shortArea ? `${shortArea} AC` : raw.replace(/\s+[A-Z0-9]{6,}\s+Air Conditioner$/i, " AC");
      } else if (/MYSA BB V\d+/i.test(raw)) {
        name = raw.replace(/\s+MYSA BB V\d+(?:\s+Thermostat)?$/i, " Mysa");
      }
    }
    return name || ent?.entity_id || "";
  }

  _iconFor(item, ent, state, name) {
    const domain = item.domain;
    if (domain === "climate") {
      const raw = String(state?.attributes?.friendly_name || name || "");
      return / Air Conditioner$| AC$/i.test(raw) || / AC$/i.test(name)
        ? ICONS["mdi:air-conditioner"]
        : ICONS["mdi:thermostat"];
    }
    if (domain === "vacuum") return ICONS["mdi:robot-vacuum"];
    if (domain === "light") return ICONS["mdi:led-strip-variant"];
    if (domain === "cover") {
      const dc = state?.attributes?.device_class;
      return dc === "garage" || /garage|gdo/i.test(name) ? ICONS["mdi:garage"] : ICONS["mdi:devices"];
    }
    if (domain === "camera") {
      const text = `${name} ${ent?.entity_id || ""}`;
      return /doorbell|door.?bell/i.test(text) ? ICONS["mdi:doorbell-video"] : ICONS["mdi:cctv"];
    }
    if (domain === "lock") return ICONS["mdi:lock"];
    if (domain === "fan") return ICONS["mdi:fan"];
    if (domain === "media_player") return ICONS["mdi:cast-connected"];
    if (domain === "switch") return ICONS["mdi:toggle-switch-outline"];
    return ICONS["mdi:devices"];
  }

  _discover(hass) {
    const entities = hass.entities || {};
    const devices = hass.devices || {};
    const states = hass.states || {};
    const areas = hass.areas || {};
    const threadIds = this._threadDeviceIds(hass);

    // One representative entity per non-Thread device. This mirrors the
    // existing curated list (for example, a garage opener appears once as its
    // door rather than as separate light/lock/switch tiles).
    const bestByDevice = new Map();

    for (const [eid, ent] of Object.entries(entities)) {
      if (!ent || ent.disabled_by || ent.hidden_by) continue;
      if (ent.entity_category) continue;
      const dot = eid.indexOf(".");
      if (dot < 1) continue;
      const domain = eid.slice(0, dot);
      const def = DOMAIN_MAP[domain];
      if (!def) continue;

      const did = ent.device_id;
      if (!did) continue;
      const dev = devices[did];
      if (!dev || dev.disabled_by) continue;
      if (threadIds.has(did)) continue;
      if (this._isExcluded(eid)) continue;
      if (domain === "camera" && this._isVacuumMapCamera(ent)) continue;

      const state = states[eid];
      const areaId = ent.area_id || dev.area_id || null;
      const area = areaId ? areas[areaId] : null;
      const areaName = area?.name || "";
      const name = this._nameFor(ent, dev, state, areaName, domain);
      const icon = this._iconFor({ domain }, ent, state, name);

      const candidate = {
        entity: eid,
        entityId: eid,
        domain,
        def,
        deviceId: did,
        name,
        icon: icon.icon,
        color: icon.color,
        areaName,
        stateName: state?.attributes?.friendly_name || "",
        state: state?.state ?? "unavailable",
        explicit: this._isIncluded(eid),
      };

      const prev = bestByDevice.get(did);
      if (!prev) {
        bestByDevice.set(did, candidate);
        continue;
      }
      const curRank = candidate.explicit ? -1 : candidate.def.priority;
      const prevRank = prev.explicit ? -1 : prev.def.priority;
      if (
        curRank < prevRank ||
        (curRank === prevRank && candidate.entityId.localeCompare(prev.entityId) < 0)
      ) {
        bestByDevice.set(did, candidate);
      }
    }

    // Explicitly included entities that were not captured above (for example,
    // an entity on a device that also has a higher-priority domain).
    const items = [...bestByDevice.values()];
    const seen = new Set(items.map((x) => x.entityId));
    for (const eid of this._include) {
      if (seen.has(eid)) continue;
      const ent = entities[eid];
      if (!ent || ent.disabled_by || ent.hidden_by || ent.entity_category) continue;
      const dot = eid.indexOf(".");
      if (dot < 1) continue;
      const domain = eid.slice(0, dot);
      const def = DOMAIN_MAP[domain];
      if (!def) continue;
      const did = ent.device_id;
      if (!did || !devices[did] || threadIds.has(did)) continue;
      if (domain === "camera" && this._isVacuumMapCamera(ent)) continue;
      const dev = devices[did];
      const state = states[eid];
      const areaId = ent.area_id || dev.area_id || null;
      const area = areaId ? areas[areaId] : null;
      const areaName = area?.name || "";
      const name = this._nameFor(ent, dev, state, areaName, domain);
      const icon = this._iconFor({ domain }, ent, state, name);
      items.push({
        entity: eid,
        entityId: eid,
        domain,
        def,
        deviceId: did,
        name,
        icon: icon.icon,
        color: icon.color,
        areaName,
        stateName: state?.attributes?.friendly_name || "",
        state: state?.state ?? "unavailable",
        explicit: true,
      });
      seen.add(eid);
    }

    const byName = (a, b) => a.name.localeCompare(b.name);
    const climate = items
      .filter((x) => x.def.group === "climate")
      .sort((a, b) => {
        const ak = a.icon === "mdi:air-conditioner" ? 0 : 1;
        const bk = b.icon === "mdi:air-conditioner" ? 0 : 1;
        return ak - bk || byName(a, b);
      });
    const devicesList = items
      .filter((x) => x.def.group === "devices")
      .sort((a, b) => a.def.displayOrder - b.def.displayOrder || byName(a, b));
    const cameras = items.filter((x) => x.def.group === "cameras").sort(byName);

    return { items, climate, devices: devicesList, cameras };
  }

  _signature(model) {
    return model.items
      .map((x) => [x.entityId, x.name, x.icon, x.color].join("|"))
      .join(";");
  }

  _refresh(force = false) {
    if (!this._hass || !this._built) return;
    const hass = this._hass;
    const states = hass.states || {};
    const entities = hass.entities || {};
    const devices = hass.devices || {};
    const regKey = `${Object.keys(entities).length}:${Object.keys(devices).length}:${Object.keys(states).length}`;
    if (!force && regKey === this._regKey && this._items) return;
    this._regKey = regKey;

    const model = this._discover(hass);
    const sig = this._signature(model);
    if (!force && sig === this._sig && this._items) return;
    this._sig = sig;
    this._items = model;
    this._render(model);
  }

  _render(model) {
    const token = ++this._renderToken;
    const root = this.shadowRoot;
    const count = model.items.length;
    const summary = `Smart-home devices connected outside the Thread mesh (Wi-Fi / network). <strong>${count}</strong> devices: ${model.climate.length} climate, ${model.devices.length} other devices, ${model.cameras.length} cameras.`;
    const combined = [...model.devices, ...model.cameras];

    root.innerHTML = `
      <style>
        :host { display: block; }
        .summary {
          color: var(--secondary-text-color, #727272);
          font-size: 14px;
          line-height: 1.4;
          margin: 0 0 8px;
        }
        .summary strong { color: var(--primary-text-color, #212121); }
        .section { margin-top: 16px; }
        .section:first-of-type { margin-top: 0; }
        .section-head {
          display: flex;
          align-items: center;
          gap: 8px;
          color: var(--primary-text-color, #212121);
          font-size: 20px;
          font-weight: 500;
          line-height: 1.3;
          margin: 0 0 8px;
        }
        .section-head ha-icon {
          --mdc-icon-size: 24px;
          color: var(--primary-color, #03a9f4);
        }
        .grid {
          display: grid;
          gap: 8px;
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }
        @media (min-width: 768px) {
          .grid { grid-template-columns: repeat(4, minmax(0, 1fr)); }
        }
        @media (min-width: 1600px) {
          .grid { grid-template-columns: repeat(6, minmax(0, 1fr)); }
        }
        .grid > * { min-width: 0; }
        .empty {
          color: var(--secondary-text-color, #727272);
          padding: 8px 0;
        }
      </style>
      <div class="summary">${summary}</div>
      ${model.climate.length ? `
        <section class="section" data-section="climate">
          <div class="section-head"><ha-icon icon="mdi:thermostat"></ha-icon><span>Climate</span></div>
          <div class="grid" data-grid="climate"></div>
        </section>` : ""}
      ${combined.length ? `
        <section class="section" data-section="devices">
          <div class="section-head"><ha-icon icon="mdi:devices"></ha-icon><span>Devices &amp; Cameras</span></div>
          <div class="grid" data-grid="devices"></div>
        </section>` : ""}
      ${!count ? `<div class="empty">No non-Thread smart devices found.</div>` : ""}
    `;

    const appendTiles = async (gridSelector, entries) => {
      if (!entries.length) return;
      const helpers = await this._getHelpers();
      if (token !== this._renderToken) return;
      const grid = root.querySelector(gridSelector);
      if (!grid) return;
      this._tiles = this._tiles.filter((el) => el.isConnected);
      for (const item of entries) {
        if (token !== this._renderToken) return;
        const config = {
          type: "tile",
          entity: item.entity,
          name: item.name,
          icon: item.icon,
          color: item.color,
        };
        let tile;
        try {
          if (helpers?.createCardElement) {
            tile = await helpers.createCardElement(config);
          } else {
            tile = document.createElement("hui-tile-card");
            if (typeof tile.setConfig === "function") tile.setConfig(config);
          }
        } catch (err) {
          tile = document.createElement("button");
          tile.type = "button";
          tile.className = "fallback-tile";
          tile.textContent = item.name;
          tile.addEventListener("click", () => {
            this.dispatchEvent(
              new CustomEvent("hass-more-info", {
                bubbles: true,
                composed: true,
                detail: { entityId: item.entity },
              })
            );
          });
        }
        if (token !== this._renderToken) return;
        try {
          tile.hass = this._hass;
        } catch (_err) {
          // Native tile cards accept hass; ignore non-card fallback elements.
        }
        this._tiles.push(tile);
        grid.appendChild(tile);
      }
    };

    appendTiles('[data-grid="climate"]', model.climate);
    appendTiles('[data-grid="devices"]', combined);
  }
}

if (!customElements.get("non-thread-devices-card")) {
  customElements.define("non-thread-devices-card", NonThreadDevicesCard);
}
window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === "non-thread-devices-card")) {
  window.customCards.push({
    type: "non-thread-devices-card",
    name: "Non-Thread Devices",
    description: "Auto-discovers non-Thread smart-home devices and groups them by category.",
  });
}
