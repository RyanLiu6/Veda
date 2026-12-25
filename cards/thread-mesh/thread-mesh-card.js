/* Thread Mesh Lovelace card
 * Interactive, draggable mesh of Thread devices positioned by HA area/floor.
 * Links are inferred from physical positions (router MST + nearest-router for end devices).
 * Positions persist per HA user via frontend user data, with localStorage fallback.
 */
const STORAGE_KEY = "thread_mesh_layout_v1";
const ROLE_META = {
  leader: { label: "Leader", letter: "L", cls: "leader", order: 0 },
  router: { label: "Router", letter: "R", cls: "router", order: 1 },
  sleepy_end_device: { label: "Sleepy end device", letter: "S", cls: "sleepy", order: 2 },
  end_device: { label: "End device", letter: "E", cls: "end", order: 3 },
  reed: { label: "Reed", letter: "E", cls: "end", order: 4 },
  unassigned: { label: "Unassigned", letter: "U", cls: "other", order: 5 },
  unspecified: { label: "Unspecified", letter: "U", cls: "other", order: 6 },
  unknown: { label: "Unknown", letter: "?", cls: "other", order: 7 },
};
const OFFLINE_META = { label: "Offline", letter: "!", cls: "offline", order: 8 };

class ThreadMeshCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = {};
    this._hass = null;
    this._nodes = [];
    this._nodeMap = new Map();
    this._layout = null;
    this._positions = new Map();
    this._savedPositions = new Map();
    this._userDataLoaded = false;
    this._userEdited = false;
    this._pristine = true;
    this._view = null;
    this._drag = null;
    this._pan = null;
    this._pinch = null;
    this._ptrs = new Map();
    this._miniPan = null;
    this._raf = null;
    this._built = false;
    this._resizeObs = null;
    this._onPointerDown = this._handlePointerDown.bind(this);
    this._onPointerMove = this._handlePointerMove.bind(this);
    this._onPointerUp = this._handlePointerUp.bind(this);
    this._onWheel = this._handleWheel.bind(this);
    this._onResize = this._handleResize.bind(this);
    this._onKeyDown = this._handleKeyDown.bind(this);
    this._onMiniDown = this._handleMiniDown.bind(this);
    this._onMiniMove = this._handleMiniMove.bind(this);
    this._onMiniUp = this._handleMiniUp.bind(this);
  }

  setConfig(config) {
    this._config = config || {};
    if (this._built) this._renderAll();
  }

  connectedCallback() {
    if (this._built) {
      if (this._resizeObs && this._stage) this._resizeObs.observe(this._stage);
      this._handleResize();
      if (this._hass) this._updateFromHass();
      return;
    }
    this._built = true;
    this._renderShell();
    this._resizeObs = new ResizeObserver(this._onResize);
    this._resizeObs.observe(this._stage);
    if (this._hass) this._updateFromHass();
  }

  disconnectedCallback() {
    if (this._resizeObs) this._resizeObs.disconnect();
    window.removeEventListener("pointermove", this._onPointerMove);
    window.removeEventListener("pointerup", this._onPointerUp);
    window.removeEventListener("pointercancel", this._onPointerUp);
  }

  getCardSize() {
    return 12;
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._built) return;
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => {
      this._raf = null;
      this._updateFromHass();
    });
  }

  /* ------------------------------------------------------------------ */
  /* Shell                                                               */
  /* ------------------------------------------------------------------ */

  _renderShell() {
    const title = this._config.title || "Thread Mesh";
    this.shadowRoot.innerHTML = `
      <style>
        :host {
          display: block;
          height: 100%;
          min-height: 520px;
          --tm-bg: var(--ha-card-background, var(--card-background-color, #1c1c1e));
          --tm-fg: var(--primary-text-color, #e8e8e8);
          --tm-muted: var(--secondary-text-color, #9aa0a6);
          --tm-line: var(--divider-color, rgba(127,127,127,.32));
          --tm-leader: var(--success-color, #43a047);
          --tm-router: var(--primary-color, #039be5);
          --tm-sleepy: var(--warning-color, #fb8c00);
          --tm-end: var(--info-color, #00acc1);
          --tm-other: var(--secondary-text-color, #9aa0a6);
          --tm-offline: var(--error-color, #e53935);
          --tm-font: var(--paper-font-body1_-_font-family, var(--ha-font-family-body, system-ui, sans-serif));
        }
        * { box-sizing: border-box; }
        .wrap {
          height: 100%;
          min-height: 520px;
          display: flex;
          flex-direction: column;
          overflow: hidden;
          background: var(--tm-bg);
          color: var(--tm-fg);
          border-radius: var(--ha-card-border-radius, 12px);
          border: 1px solid var(--ha-card-border-color, var(--tm-line));
          box-shadow: var(--ha-card-box-shadow, none);
          font-family: var(--tm-font);
        }
        .topbar {
          display: flex;
          align-items: center;
          gap: 14px;
          flex-wrap: wrap;
          padding: 12px 16px;
          border-bottom: 1px solid var(--tm-line);
          background: color-mix(in srgb, var(--tm-bg) 88%, var(--tm-fg) 4%);
          z-index: 4;
        }
        .heading { display: flex; align-items: center; gap: 10px; min-width: 0; }
        .heading h1 {
          font-size: 18px;
          line-height: 1.2;
          margin: 0;
          font-weight: 600;
          letter-spacing: .01em;
          white-space: nowrap;
        }
        .heading .sub { font-size: 12px; color: var(--tm-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .heading ha-icon { color: var(--tm-router); --mdc-icon-size: 22px; display: inline-flex; }
        .stats { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; flex: 1 1 auto; }
        .chip {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 4px 10px;
          border-radius: 999px;
          border: 1px solid var(--tm-line);
          background: color-mix(in srgb, var(--tm-fg) 5%, transparent);
          font-size: 12px;
          color: var(--tm-muted);
          white-space: nowrap;
          font-variant-numeric: tabular-nums;
        }
        .chip strong { color: var(--tm-fg); font-weight: 600; }
        .chip .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--tm-muted); }
        .chip.online .dot { background: var(--tm-leader); }
        .chip.offline .dot { background: var(--tm-offline); }
        .chip.leader .dot { background: var(--tm-leader); }
        .chip.router .dot { background: var(--tm-router); }
        .chip.sleepy .dot { background: var(--tm-sleepy); }
        .chip.other .dot { background: var(--tm-other); }
        .actions { display: flex; align-items: center; gap: 6px; margin-left: auto; }
        button {
          font: inherit;
          font-size: 12px;
          color: var(--tm-fg);
          background: color-mix(in srgb, var(--tm-fg) 6%, transparent);
          border: 1px solid var(--tm-line);
          border-radius: 8px;
          padding: 6px 10px;
          cursor: pointer;
          display: inline-flex;
          align-items: center;
          gap: 6px;
          white-space: nowrap;
        }
        button:hover { background: color-mix(in srgb, var(--tm-fg) 12%, transparent); }
        button:active { transform: translateY(1px); }
        button:focus-visible { outline: 2px solid var(--tm-router); outline-offset: 1px; }
        .saved { font-size: 11px; color: var(--tm-muted); opacity: 0; transition: opacity .2s; min-width: 44px; }
        .saved.show { opacity: 1; }
        .stage { position: relative; flex: 1 1 auto; min-height: 420px; overflow: hidden; }
        svg.mesh {
          display: block;
          width: 100%;
          height: 100%;
          touch-action: none;
          cursor: grab;
          user-select: none;
          -webkit-user-select: none;
        }
        svg.mesh.grabbing { cursor: grabbing; }
        .floor-band {
          fill: color-mix(in srgb, var(--tm-fg) 3%, transparent);
          stroke: var(--tm-line);
          stroke-width: 1.5;
          stroke-dasharray: 6 5;
        }
        .floor-label {
          fill: var(--tm-muted);
          font-size: 13px;
          font-weight: 600;
          letter-spacing: .08em;
          text-transform: uppercase;
        }
        .area-box {
          fill: color-mix(in srgb, var(--tm-fg) 4%, transparent);
          stroke: var(--tm-line);
          stroke-width: 1;
        }
        .area-label {
          fill: var(--tm-muted);
          font-size: 12px;
          font-weight: 600;
          letter-spacing: .02em;
        }
        .edge {
          stroke: var(--tm-secondary-text-color, var(--tm-muted));
          stroke-width: 1.6;
          stroke-opacity: .55;
          fill: none;
        }
        .edge.router { stroke: var(--tm-router); stroke-opacity: .62; }
        .edge.sleepy { stroke-dasharray: 4 5; stroke-opacity: .5; }
        .edge.leader { stroke: var(--tm-leader); stroke-opacity: .7; }
        .node { cursor: pointer; outline: none; }
        .node .dot {
          stroke: var(--tm-bg);
          stroke-width: 3;
          fill: var(--tm-other);
          transition: filter .15s;
        }
        .node.leader .dot { fill: var(--tm-leader); }
        .node.router .dot { fill: var(--tm-router); }
        .node.sleepy .dot { fill: var(--tm-sleepy); }
        .node.end .dot { fill: var(--tm-end); }
        .node.other .dot { fill: var(--tm-other); }
        .node.offline .dot { fill: var(--tm-offline); }
        .node .halo { fill: none; stroke: transparent; stroke-width: 3; }
        .node.leader .halo { stroke: var(--tm-leader); stroke-opacity: .55; }
        .node:hover .dot, .node:focus-visible .dot { filter: brightness(1.18); }
        .node:hover .halo, .node:focus-visible .halo { stroke: var(--tm-fg); stroke-opacity: .5; }
        .node:active { cursor: grabbing; }
        .node .glyph {
          fill: #fff;
          font-size: 12px;
          font-weight: 700;
          text-anchor: middle;
          dominant-baseline: central;
          pointer-events: none;
          font-family: var(--tm-font);
        }
        .node .label {
          fill: var(--tm-fg);
          font-size: 11px;
          font-weight: 500;
          text-anchor: middle;
          pointer-events: none;
          paint-order: stroke;
          stroke: var(--tm-bg);
          stroke-width: 3px;
          stroke-linejoin: round;
        }
        .node.offline .label { fill: var(--tm-muted); }
        .minimap {
          position: absolute;
          top: 12px;
          right: 12px;
          width: 230px;
          border-radius: 10px;
          border: 1px solid var(--tm-line);
          background: color-mix(in srgb, var(--tm-bg) 90%, transparent);
          backdrop-filter: blur(8px);
          -webkit-backdrop-filter: blur(8px);
          box-shadow: 0 4px 16px rgba(0,0,0,.16);
          padding: 6px 6px 4px;
          z-index: 2;
        }
        .minimap .mm-title {
          display: flex;
          justify-content: space-between;
          align-items: center;
          font-size: 10px;
          letter-spacing: .06em;
          text-transform: uppercase;
          color: var(--tm-muted);
          padding: 1px 2px 5px;
        }
        .minimap svg {
          display: block;
          width: 100%;
          height: 132px;
          touch-action: none;
          cursor: crosshair;
          border-radius: 6px;
          background: color-mix(in srgb, var(--tm-fg) 3%, transparent);
        }
        .mm-floor { fill: none; stroke: var(--tm-line); stroke-width: 2; }
        .mm-area { fill: color-mix(in srgb, var(--tm-fg) 4%, transparent); stroke: var(--tm-line); stroke-width: 1; }
        .mm-edge { stroke: var(--tm-muted); stroke-width: 2; stroke-opacity: .45; }
        .mm-dot { fill: var(--tm-other); stroke: var(--tm-bg); stroke-width: 2; }
        .mm-dot.leader { fill: var(--tm-leader); }
        .mm-dot.router { fill: var(--tm-router); }
        .mm-dot.sleepy { fill: var(--tm-sleepy); }
        .mm-dot.end { fill: var(--tm-end); }
        .mm-dot.offline { fill: var(--tm-offline); }
        .mm-viewport {
          fill: color-mix(in srgb, var(--tm-router) 12%, transparent);
          stroke: var(--tm-router);
          stroke-width: 3;
          vector-effect: non-scaling-stroke;
        }
        .legend {
          position: absolute;
          left: 12px;
          bottom: 12px;
          display: flex;
          flex-wrap: wrap;
          gap: 6px 12px;
          align-items: center;
          max-width: calc(100% - 440px);
          padding: 7px 10px;
          border-radius: 10px;
          border: 1px solid var(--tm-line);
          background: color-mix(in srgb, var(--tm-bg) 90%, transparent);
          backdrop-filter: blur(8px);
          -webkit-backdrop-filter: blur(8px);
          font-size: 11px;
          color: var(--tm-muted);
          z-index: 2;
        }
        .legend .item { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; }
        .legend .sw { width: 9px; height: 9px; border-radius: 50%; background: var(--tm-other); }
        .legend .leader .sw, .sw.leader { background: var(--tm-leader); }
        .legend .router .sw, .sw.router { background: var(--tm-router); }
        .legend .sleepy .sw, .sw.sleepy { background: var(--tm-sleepy); }
        .legend .end .sw, .sw.end { background: var(--tm-end); }
        .legend .offline .sw, .sw.offline { background: var(--tm-offline); }
        .legend .note { opacity: .85; border-left: 1px solid var(--tm-line); padding-left: 12px; }
        .hint {
          position: absolute;
          right: 12px;
          bottom: 12px;
          font-size: 11px;
          color: var(--tm-muted);
          background: color-mix(in srgb, var(--tm-bg) 86%, transparent);
          border: 1px solid var(--tm-line);
          border-radius: 8px;
          padding: 6px 9px;
          z-index: 2;
          pointer-events: none;
          max-width: 50%;
          text-align: right;
        }
        .empty {
          position: absolute; inset: 0; display: flex; flex-direction: column;
          align-items: center; justify-content: center; gap: 8px; color: var(--tm-muted);
          text-align: center; padding: 24px;
        }
        @media (max-width: 700px) {
          .topbar { padding: 10px 12px; gap: 8px; }
          .heading h1 { font-size: 16px; }
          .stats { order: 3; width: 100%; }
          .actions { margin-left: 0; }
          .minimap { width: 150px; top: 8px; right: 8px; padding: 4px; }
          .minimap svg { height: 92px; }
          .minimap .mm-title { font-size: 9px; }
          .legend { left: 8px; bottom: 8px; max-width: calc(100% - 16px); font-size: 10px; padding: 6px 8px; }
          .legend .note { display: none; }
          .hint { display: none; }
        }
      </style>
      <div class="wrap" part="card">
        <div class="topbar">
          <div class="heading">
            <ha-icon icon="mdi:lan"></ha-icon>
            <div style="min-width:0">
              <h1></h1>
              <div class="sub"></div>
            </div>
          </div>
          <div class="stats"></div>
          <div class="actions">
            <span class="saved" aria-live="polite"></span>
            <button type="button" class="rescan" title="Re-scan Thread nodes and enable disabled Thread diagnostics">Re-scan</button>
            <button type="button" class="fit" title="Fit entire mesh">Fit</button>
            <button type="button" class="reset" title="Reset nodes to room layout">Auto layout</button>
          </div>
        </div>
        <div class="stage">
          <svg class="mesh" role="img" aria-label="Interactive Thread mesh"></svg>
          <div class="minimap">
            <div class="mm-title"><span>Mesh overview</span><span class="mm-count"></span></div>
            <svg class="mm" role="img" aria-label="Entire mesh overview"></svg>
          </div>
          <div class="legend"></div>
          <div class="hint">Drag nodes · pan background · scroll/pinch to zoom · click for details</div>
        </div>
      </div>
    `;
    this._wrap = this.shadowRoot.querySelector(".wrap");
    this._stage = this.shadowRoot.querySelector(".stage");
    this._mesh = this.shadowRoot.querySelector("svg.mesh");
    this._minimap = this.shadowRoot.querySelector(".minimap");
    this._miniSvg = this.shadowRoot.querySelector("svg.mm");
    this._legend = this.shadowRoot.querySelector(".legend");
    this._hint = this.shadowRoot.querySelector(".hint");
    this._titleEl = this.shadowRoot.querySelector(".heading h1");
    this._subEl = this.shadowRoot.querySelector(".heading .sub");
    this._statsEl = this.shadowRoot.querySelector(".stats");
    this._savedEl = this.shadowRoot.querySelector(".saved");
    this._titleEl.textContent = this._config.title || "Thread Mesh";
    this.shadowRoot.querySelector(".rescan").addEventListener("click", () => this._rescanNodes());
    this.shadowRoot.querySelector(".fit").addEventListener("click", () => this._fit(true));
    this.shadowRoot.querySelector(".reset").addEventListener("click", () => this._resetLayout());
    this._mesh.addEventListener("pointerdown", this._onPointerDown);
    this._mesh.addEventListener("pointermove", this._onPointerMove);
    this._mesh.addEventListener("pointerup", this._onPointerUp);
    this._mesh.addEventListener("pointercancel", this._onPointerUp);
    this._mesh.addEventListener("wheel", this._onWheel, { passive: false });
    this._mesh.addEventListener("keydown", this._onKeyDown);
    this._miniSvg.addEventListener("pointerdown", this._onMiniDown);
    this._miniSvg.addEventListener("pointermove", this._onMiniMove);
    this._miniSvg.addEventListener("pointerup", this._onMiniUp);
    this._miniSvg.addEventListener("pointercancel", this._onMiniUp);
  }

  /* ------------------------------------------------------------------ */
  /* Data discovery                                                      */
  /* ------------------------------------------------------------------ */

  _discoverNodes() {
    const hass = this._hass;
    if (!hass || !hass.states) return { nodes: [], network: "", channel: "" };
    const states = hass.states;
    const entities = hass.entities || {};
    const devices = hass.devices || {};
    const areas = hass.areas || {};
    const floors = hass.floors || {};
    const roleIds = new Set();
    for (const id of Object.keys(states)) {
      if (/_thread_routing_role(?:_\d+)?$/.test(id)) roleIds.add(id);
    }
    for (const id of Object.keys(entities)) {
      if (/_thread_routing_role(?:_\d+)?$/.test(id)) roleIds.add(id);
    }
    const ids = [...roleIds].sort();
    const channels = {};
    const networks = {};
    const nodes = ids.map((eid) => {
      const st = states[eid];
      const missingState = !st;
      const raw = st ? String(st.state) : "unknown";
      const offline = st
        ? ["unavailable", "unknown", "none", ""].includes(raw.toLowerCase())
        : false;
      const meta = missingState
        ? ROLE_META.unknown
        : offline
          ? OFFLINE_META
          : (ROLE_META[raw] || ROLE_META.unknown);
      const ent = entities[eid];
      const dev = ent?.device_id ? devices[ent.device_id] : null;
      const friendly = st?.attributes?.friendly_name
        || dev?.name_by_user
        || dev?.name
        || ent?.original_name
        || eid;
      let name = friendly.replace(/\s+Thread routing role$/i, "").trim() || eid;
      const areaId = ent?.area_id || dev?.area_id || null;
      const area = areaId ? areas[areaId] : null;
      const floor = area?.floor_id ? floors[area.floor_id] : null;
      const m = eid.match(/^(sensor\..*)_thread_routing_role(_\d+)?$/);
      let channel = null;
      let network = null;
      if (m) {
        const base = m[1];
        const suffix = m[2] || "";
        const chId = `${base}_thread_channel${suffix}`;
        const netId = `${base}_thread_network_name${suffix}`;
        channel = states[chId]?.state ?? null;
        network = states[netId]?.state ?? null;
        if (channel && !["unavailable", "unknown", "none", ""].includes(String(channel).toLowerCase())) channels[channel] = (channels[channel] || 0) + 1;
        if (network && !["unavailable", "unknown", "none", ""].includes(String(network).toLowerCase())) networks[network] = (networks[network] || 0) + 1;
      }
      return {
        id: eid,
        name,
        rawState: raw,
        offline,
        role: offline
          ? "offline"
          : (missingState ? "unknown" : (ROLE_META[raw] ? raw : "unknown")),
        roleMeta: meta,
        areaId,
        areaName: area?.name || "Other",
        floorId: floor?.floor_id || area?.floor_id || "other",
        floorName: floor?.name || "Other",
        floorLevel: floor?.level ?? -999,
        channel: channel && !["unavailable", "unknown", "none", ""].includes(String(channel).toLowerCase()) ? channel : null,
        network: network && !["unavailable", "unknown", "none", ""].includes(String(network).toLowerCase()) ? network : null,
        entityPicture: null,
      };
    });
    const topKey = (obj) => Object.entries(obj).sort((a, b) => b[1] - a[1])[0]?.[0] || "";
    return { nodes, network: topKey(networks), channel: topKey(channels) };
  }

  _updateFromHass() {
    if (!this._hass) return;
    const { nodes, network, channel } = this._discoverNodes();
    this._network = network;
    this._channel = channel;
    if (!nodes.length) {
      this._nodes = [];
      this._nodeMap.clear();
      this._nodeSig = "";
      this._renderEmpty();
      return;
    }
    const sig = nodes.map((n) => n.id).join("|");
    if (sig !== this._nodeSig) {
      this._nodeSig = sig;
      this._nodes = nodes;
      this._nodeMap = new Map(nodes.map((n) => [n.id, n]));
      this._computeDefaultLayout();
      if (!this._userDataLoaded) this._loadUserLayout();
      this._applySavedPositions();
      this._renderAll();
      return;
    }
    // same entity set: update mutable state and visuals
    for (const n of nodes) {
      const old = this._nodeMap.get(n.id);
      if (old) Object.assign(old, n);
    }
    this._nodes = nodes;
    this._updateHeader();
    this._updateVisuals();
  }

  _renderEmpty() {
    this._mesh.innerHTML = "";
    this._miniSvg.innerHTML = "";
    this._statsEl.innerHTML = "";
    this._legend.innerHTML = "";
    this._nodeEls = new Map();
    this._mmDots = new Map();
    this._subEl.textContent = "No Thread devices found";
    if (!this.shadowRoot.querySelector(".empty")) {
      const el = document.createElement("div");
      el.className = "empty";
      el.innerHTML = "<ha-icon icon=\"mdi:lan-disconnect\"></ha-icon><div>No entities ending in <code>_thread_routing_role</code> were found.</div>";
      this._stage.appendChild(el);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Default layout from HA areas/floors                                 */
  /* ------------------------------------------------------------------ */

  _computeDefaultLayout() {
    const nodes = this._nodes;
    const WORLD_W = 1600;
    const MARGIN = 36;
    const FLOOR_GAP = 26;
    const FLOOR_HEAD = 34;
    const FLOOR_PAD = 16;
    const ROOM_GAP = 18;
    const ROOM_H = 212;

    const floorMap = new Map();
    for (const n of nodes) {
      const key = `${n.floorLevel}|${n.floorName}|${n.floorId}`;
      if (!floorMap.has(key)) floorMap.set(key, { id: n.floorId, name: n.floorName, level: n.floorLevel, areas: new Map() });
      const fl = floorMap.get(key);
      if (!fl.areas.has(n.areaId || n.areaName)) {
        fl.areas.set(n.areaId || n.areaName, { id: n.areaId || n.areaName, name: n.areaName, nodes: [] });
      }
      fl.areas.get(n.areaId || n.areaName).nodes.push(n);
    }
    const floors = [...floorMap.values()].sort((a, b) => {
      if (b.level !== a.level) return b.level - a.level;
      return a.name.localeCompare(b.name);
    });
    // HAVM floors are level 2 (Upper) and 1 (Ground); descending puts Upper above.
    const worldW = WORLD_W;
    let y = MARGIN;
    const pos = new Map();
    const layoutFloors = [];
    for (const fl of floors) {
      const areas = [...fl.areas.values()].sort((a, b) => a.name.localeCompare(b.name));
      const nAreas = areas.length;
      const cols = nAreas <= 2 ? Math.max(1, nAreas) : (nAreas <= 4 ? 2 : 3);
      const rows = Math.max(1, Math.ceil(nAreas / cols));
      const roomW = (worldW - 2 * MARGIN - (cols - 1) * ROOM_GAP) / cols;
      const roomH = ROOM_H;
      const floorTop = y;
      let roomTop = floorTop + FLOOR_HEAD;
      const areaLayouts = [];
      areas.forEach((a, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const x = MARGIN + col * (roomW + ROOM_GAP);
        const ay = roomTop + row * (roomH + ROOM_GAP);
        const box = { x, y: ay, w: roomW, h: roomH, name: a.name, areaId: a.id };
        areaLayouts.push(box);
        const ns = a.nodes.slice().sort((p, q) => p.name.localeCompare(q.name));
        const count = ns.length;
        const contentTop = ay + 34;
        const contentH = roomH - 44;
        const nodeCols = count <= 4 ? Math.max(1, count) : 3;
        const nodeRows = Math.max(1, Math.ceil(count / nodeCols));
        const cellW = (roomW - 16) / nodeCols;
        ns.forEach((n, i) => {
          const c = i % nodeCols;
          const r = Math.floor(i / nodeCols);
          const cx = x + 8 + (c + 0.5) * cellW;
          const cy = contentTop + (r + 0.5) * (contentH / nodeRows) - 6;
          pos.set(n.id, { x: cx, y: cy });
        });
      });
      const floorH = FLOOR_HEAD + rows * roomH + (rows - 1) * ROOM_GAP + FLOOR_PAD;
      layoutFloors.push({ x: MARGIN - 14, y: floorTop, w: worldW - 2 * (MARGIN - 14), h: floorH, name: fl.name, areas: areaLayouts });
      y = floorTop + floorH + FLOOR_GAP;
    }
    const worldH = Math.max(420, y - FLOOR_GAP + MARGIN);
    this._defaultPositions = pos;
    this._layout = { worldW, worldH, floors: layoutFloors };
    this._pristine = true;
    // reset view unless we already have user positions
  }

  _applySavedPositions() {
    if (!this._defaultPositions) return;
    if (!this._positions) this._positions = new Map(this._defaultPositions);
    for (const [id, p] of this._positions) {
      if (!this._nodeMap.has(id)) this._positions.delete(id);
    }
    for (const [id, p] of this._defaultPositions) {
      if (!this._positions.has(id)) this._positions.set(id, { x: p.x, y: p.y });
    }
  }

  _fallbackKey() {
    return `${STORAGE_KEY}:${this._hass?.user?.id || "anonymous"}`;
  }

  async _loadUserLayout() {
    if (!this._hass || this._userDataLoaded) return;
    this._userDataLoaded = true;
    let data = null;
    try {
      const res = await this._hass.callWS({ type: "frontend/get_user_data", key: STORAGE_KEY });
      if (res?.value?.positions && typeof res.value.positions === "object") data = res.value;
    } catch (e) { /* localStorage fallback */ }
    if (!data?.positions) {
      try {
        const raw = localStorage.getItem(this._fallbackKey());
        if (raw) data = JSON.parse(raw);
      } catch (e) { /* ignore */ }
    }
    if (this._userEdited || !data?.positions) return;
    this._savedPositions = new Map(Object.entries(data.positions));
    if (this._defaultPositions) {
      this._positions = new Map(this._defaultPositions);
      for (const [id, p] of this._savedPositions) {
        if (this._nodeMap.has(id) && p && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1]))) {
          this._positions.set(id, { x: Number(p[0]), y: Number(p[1]) });
        }
      }
      this._pristine = this._savedPositions.size === 0;
      if (this._built) {
        this._renderAll();
      }
    }
  }

  _persistLayout() {
    const positions = {};
    for (const [id, p] of this._positions) positions[id] = [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10];
    const value = { positions };
    this._savedPositions = new Map(this._positions);
    try { localStorage.setItem(this._fallbackKey(), JSON.stringify(value)); } catch (e) { /* ignore */ }
    if (this._hass?.callWS) {
      this._hass.callWS({ type: "frontend/set_user_data", key: STORAGE_KEY, value }).catch(() => {});
    }
    this._showSaved();
  }

  _showSaved() {
    this._showStatus("Saved", 1600);
  }

  _showStatus(text, duration = 1600) {
    if (!this._savedEl) return;
    this._savedEl.textContent = text;
    this._savedEl.classList.add("show");
    clearTimeout(this._savedTimer);
    this._savedTimer = setTimeout(() => this._savedEl.classList.remove("show"), duration);
  }

  async _rescanNodes() {
    if (!this._hass) return;
    let disabledThread = [];
    try {
      const registry = await this._hass.callWS({ type: "config/entity_registry/list" });
      disabledThread = (registry || []).filter((e) =>
        e?.disabled_by &&
        /_(thread_channel|thread_routing_role|thread_network_name)(?:_\d+)?$/.test(e.entity_id || "")
      );
    } catch (e) {
      // Registry listing is optional; current states can still be re-scanned.
    }

    let enabled = 0;
    if (disabledThread.length) {
      if (!this._hass.user?.is_admin) {
        this._showStatus("Admin required to enable disabled Thread entities", 3200);
        return;
      }
      for (const ent of disabledThread) {
        try {
          await this._hass.callWS({
            type: "config/entity_registry/update",
            entity_id: ent.entity_id,
            disabled_by: null,
          });
          enabled++;
        } catch (e) {
          // Keep enabling the other diagnostics; status reports the count.
        }
      }
      if (enabled) await new Promise((resolve) => setTimeout(resolve, 800));
    }

    const previous = this._nodeSig;
    this._nodeSig = "";
    this._updateFromHass();
    const total = this._nodes.length;
    let message;
    if (enabled) message = `Enabled ${enabled} Thread entit${enabled === 1 ? "y" : "ies"} · ${total} nodes`;
    else if (disabledThread.length) message = "Could not enable disabled Thread entities";
    else message = this._nodeSig === previous ? `Re-scanned · ${total} nodes` : `Found ${total} nodes`;
    this._showStatus(message, 3200);
  }

  _resetLayout() {
    if (!this._defaultPositions) return;
    this._userEdited = true;
    this._positions = new Map(this._defaultPositions);
    this._savedPositions = new Map();
    this._pristine = true;
    try { localStorage.removeItem(this._fallbackKey()); } catch (e) { /* ignore */ }
    if (this._hass?.callWS) {
      this._hass.callWS({ type: "frontend/set_user_data", key: STORAGE_KEY, value: { positions: {} } }).catch(() => {});
    }
    this._renderAll();
    this._fit(true);
    this._showSaved();
  }

  /* ------------------------------------------------------------------ */
  /* Render                                                              */
  /* ------------------------------------------------------------------ */

  _renderAll() {
    if (!this._layout || !this._nodes.length) return;
    this.shadowRoot.querySelector(".empty")?.remove();
    this._buildSvg();
    this._updateHeader();
    this._updateVisuals();
    this._fit(false);
  }

  _buildSvg() {
    const layout = this._layout;
    const ns = "http://www.w3.org/2000/svg";
    const mk = (tag, attrs = {}) => {
      const el = document.createElementNS(ns, tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      return el;
    };
    this._mesh.innerHTML = "";
    this._mesh.setAttribute("viewBox", `0 0 ${layout.worldW} ${layout.worldH}`);
    this._mesh.setAttribute("preserveAspectRatio", "xMidYMid meet");
    const floorsG = mk("g", { class: "floors-layer" });
    const areasG = mk("g", { class: "areas-layer" });
    const edgesG = mk("g", { class: "edges-layer" });
    const nodesG = mk("g", { class: "nodes-layer" });
    for (const fl of layout.floors) {
      floorsG.appendChild(mk("rect", { class: "floor-band", x: fl.x, y: fl.y, width: fl.w, height: fl.h, rx: 16 }));
      const t = mk("text", { class: "floor-label", x: fl.x + 16, y: fl.y + 24 });
      t.textContent = fl.name;
      floorsG.appendChild(t);
      for (const a of fl.areas) {
        areasG.appendChild(mk("rect", { class: "area-box", x: a.x, y: a.y, width: a.w, height: a.h, rx: 12 }));
        const at = mk("text", { class: "area-label", x: a.x + 12, y: a.y + 21 });
        at.textContent = a.name;
        areasG.appendChild(at);
      }
    }
    this._mesh.append(floorsG, areasG, edgesG, nodesG);
    this._edgesLayer = edgesG;
    this._nodesLayer = nodesG;
    this._nodeEls = new Map();
    for (const n of this._nodes) {
      const g = mk("g", { class: "node", tabindex: "0", role: "button", "data-id": n.id });
      g.setAttribute("aria-label", `${n.name}, ${n.roleMeta.label}`);
      const halo = mk("circle", { class: "halo", r: n.role === "leader" ? 25 : 22, cx: 0, cy: 0 });
      const dot = mk("circle", { class: "dot", r: n.role === "leader" ? 19 : 16, cx: 0, cy: 0 });
      const glyph = mk("text", { class: "glyph", x: 0, y: 0 });
      glyph.textContent = n.roleMeta.letter;
      const label = mk("text", { class: "label", x: 0, y: n.role === "leader" ? 37 : 33 });
      g.append(halo, dot, glyph, label);
      nodesG.appendChild(g);
      this._nodeEls.set(n.id, g);
      g.addEventListener("dblclick", (e) => e.stopPropagation());
      g.addEventListener("click", (e) => e.stopPropagation());
    }
    this._edgesLayerEl = edgesG;
    this._renderMinimapStatic();
  }

  _renderMinimapStatic() {
    const layout = this._layout;
    const ns = "http://www.w3.org/2000/svg";
    const mk = (tag, attrs = {}) => {
      const el = document.createElementNS(ns, tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      return el;
    };
    this._miniSvg.innerHTML = "";
    this._miniSvg.setAttribute("viewBox", `0 0 ${layout.worldW} ${layout.worldH}`);
    this._miniSvg.setAttribute("preserveAspectRatio", "xMidYMid meet");
    const g = mk("g");
    for (const fl of layout.floors) {
      g.appendChild(mk("rect", { class: "mm-floor", x: fl.x, y: fl.y, width: fl.w, height: fl.h, rx: 18 }));
      for (const a of fl.areas) {
        g.appendChild(mk("rect", { class: "mm-area", x: a.x, y: a.y, width: a.w, height: a.h, rx: 14 }));
      }
    }
    this._miniSvg.appendChild(g);
    this._mmEdgesG = mk("g");
    this._mmDotsG = mk("g");
    this._mmViewport = mk("rect", { class: "mm-viewport", rx: 6 });
    this._miniSvg.append(this._mmEdgesG, this._mmDotsG, this._mmViewport);
    this._mmDots = new Map();
    for (const n of this._nodes) {
      const dot = mk("circle", { class: "mm-dot", r: 7, "data-id": n.id });
      this._mmDotsG.appendChild(dot);
      this._mmDots.set(n.id, dot);
    }
  }

  _updateHeader() {
    const nodes = this._nodes;
    const total = nodes.length;
    const online = nodes.filter((n) => !n.offline).length;
    const offline = total - online;
    const roles = {};
    for (const n of nodes) {
      if (!n.offline) roles[n.role] = (roles[n.role] || 0) + 1;
    }
    const leaderNode = nodes.find((n) => n.role === "leader");
    const routers = roles.router || 0;
    const sleepy = nodes.filter((n) => !n.offline && n.role === "sleepy_end_device").length;
    const unknown = nodes.filter((n) => !n.offline && n.role === "unknown").length;
    const end = nodes.filter((n) => !n.offline && !["leader", "router", "sleepy_end_device", "unknown"].includes(n.role)).length;
    const net = this._network ? `Network ${this._network}` : "Thread network";
    const ch = this._channel ? ` · Channel ${this._channel}` : "";
    this._subEl.textContent = `${net}${ch}${leaderNode ? ` · Leader: ${leaderNode.name}` : ""}`;
    const chip = (cls, dotCls, label) => `<span class="chip ${cls}"><span class="dot ${dotCls || ""}"></span>${label}</span>`;
    const chips = [
      chip(online === total ? "online" : "offline", "", `<strong>${online}/${total}</strong> online`),
      leaderNode ? chip("leader", "", `<strong>1</strong> leader`) : "",
      chip("router", "", `<strong>${routers}</strong> router${routers === 1 ? "" : "s"}`),
      sleepy ? chip("sleepy", "", `<strong>${sleepy}</strong> sleepy`) : "",
      end ? chip("end", "", `<strong>${end}</strong> end device${end === 1 ? "" : "s"}`) : "",
      unknown ? chip("other", "", `<strong>${unknown}</strong> unknown`) : "",
      offline ? chip("offline", "", `<strong>${offline}</strong> offline`) : "",
    ].filter(Boolean);
    this._statsEl.innerHTML = chips.join("");
    this._legend.innerHTML = [
      `<span class="item leader"><span class="sw leader"></span>Leader</span>`,
      `<span class="item router"><span class="sw router"></span>Router</span>`,
      `<span class="item sleepy"><span class="sw sleepy"></span>Sleepy end device</span>`,
      `<span class="item end"><span class="sw end"></span>End device</span>`,
      `<span class="item offline"><span class="sw offline"></span>Offline</span>`,
      `<span class="item note">Links inferred by proximity</span>`,
    ].join("");
    const mmCount = this._minimap.querySelector(".mm-count");
    if (mmCount) mmCount.textContent = `${total} nodes`;
  }

  _updateVisuals() {
    if (!this._layout || !this._nodes.length) return;
    // node classes / glyphs / labels
    for (const n of this._nodes) {
      const g = this._nodeEls?.get(n.id);
      if (!g) continue;
      const classes = ["node", n.roleMeta.cls];
      if (n.offline) classes.push("offline");
      g.setAttribute("class", classes.join(" "));
      g.setAttribute("aria-label", `${n.name}, ${n.roleMeta.label}, ${n.areaName}, ${n.floorName}`);
      const glyph = g.querySelector(".glyph");
      if (glyph) glyph.textContent = n.roleMeta.letter;
      const dot = g.querySelector(".dot");
      if (dot) dot.setAttribute("r", n.role === "leader" ? "19" : "16");
      const halo = g.querySelector(".halo");
      if (halo) halo.setAttribute("r", n.role === "leader" ? "25" : "22");
      const label = g.querySelector(".label");
      if (label) {
        label.textContent = "";
        const lines = this._wrapLabel(n.name, 16);
        lines.forEach((line, i) => {
          const t = document.createElementNS("http://www.w3.org/2000/svg", "tspan");
          t.setAttribute("x", "0");
          t.setAttribute("dy", i === 0 ? "0" : "12");
          t.textContent = line;
          label.appendChild(t);
        });
        label.setAttribute("y", String(n.role === "leader" ? 36 : 32));
      }
      let title = g.querySelector("title");
      if (!title) {
        title = document.createElementNS("http://www.w3.org/2000/svg", "title");
        g.insertBefore(title, g.firstChild);
      }
      title.textContent = `${n.name}\n${n.roleMeta.label}${n.offline ? " · " + n.rawState : ""}\n${n.areaName} · ${n.floorName}${n.channel ? ` · Channel ${n.channel}` : ""}${n.network ? ` · ${n.network}` : ""}`;
    }
    this._updateGeometry();
  }

  _wrapLabel(name, maxChars, maxLines = 3) {
    const words = name.split(/\s+/).filter(Boolean);
    const lines = [];
    let cur = "";
    for (const w of words) {
      const piece = w.length > maxChars ? w.slice(0, maxChars - 1) + "…" : w;
      const next = cur ? `${cur} ${piece}` : piece;
      if (next.length <= maxChars) {
        cur = next;
      } else {
        if (cur) lines.push(cur);
        cur = piece;
      }
    }
    if (cur) lines.push(cur);
    if (!lines.length) lines.push(name.slice(0, maxChars));
    if (lines.length > maxLines) {
      const kept = lines.slice(0, maxLines);
      kept[maxLines - 1] = kept[maxLines - 1].replace(/[\s,.…]+$/, "") + "…";
      return kept;
    }
    return lines;
  }

  _updateGeometry() {
    if (!this._layout) return;
    for (const n of this._nodes) {
      const p = this._positions.get(n.id);
      const g = this._nodeEls?.get(n.id);
      if (p && g) g.setAttribute("transform", `translate(${p.x} ${p.y})`);
      const dot = this._mmDots?.get(n.id);
      if (p && dot) {
        dot.setAttribute("cx", p.x);
        dot.setAttribute("cy", p.y);
        dot.setAttribute("class", `mm-dot ${n.roleMeta.cls}${n.offline ? " offline" : ""}`);
      }
    }
    this._updateEdges();
    this._updateMinimapViewport();
  }

  _updateEdges() {
    if (!this._edgesLayer || !this._nodes.length) return;
    const edges = this._computeEdges();
    const ns = "http://www.w3.org/2000/svg";
    this._edgesLayer.innerHTML = "";
    if (this._mmEdgesG) this._mmEdgesG.innerHTML = "";
    for (const e of edges) {
      const a = this._positions.get(e.a);
      const b = this._positions.get(e.b);
      if (!a || !b) continue;
      const line = document.createElementNS(ns, "line");
      line.setAttribute("class", `edge ${e.cls}`);
      line.setAttribute("x1", a.x);
      line.setAttribute("y1", a.y);
      line.setAttribute("x2", b.x);
      line.setAttribute("y2", b.y);
      this._edgesLayer.appendChild(line);
      if (this._mmEdgesG) {
        const mline = document.createElementNS(ns, "line");
        mline.setAttribute("class", "mm-edge");
        mline.setAttribute("x1", a.x);
        mline.setAttribute("y1", a.y);
        mline.setAttribute("x2", b.x);
        mline.setAttribute("y2", b.y);
        this._mmEdgesG.appendChild(mline);
      }
    }
  }

  _computeEdges() {
    const nodes = this._nodes;
    const pos = this._positions;
    const dist = (a, b) => {
      const pa = pos.get(a.id);
      const pb = pos.get(b.id);
      if (!pa || !pb) return Infinity;
      const dx = pa.x - pb.x;
      const dy = pa.y - pb.y;
      return Math.hypot(dx, dy);
    };
    const routers = nodes.filter((n) => n.role === "leader" || n.role === "router");
    const others = nodes.filter((n) => !(n.role === "leader" || n.role === "router"));
    const edges = [];
    const key = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
    const seen = new Set();
    const add = (a, b, cls) => {
      const k = key(a.id, b.id);
      if (a.id === b.id || seen.has(k)) return;
      seen.add(k);
      edges.push({ a: a.id, b: b.id, cls });
    };
    if (routers.length > 1) {
      // Euclidean minimum spanning tree over routers (includes leader); looks like a mesh and respects positions.
      const inTree = new Set([routers[0].id]);
      const remaining = routers.slice(1);
      while (remaining.length) {
        let best = null;
        for (const cand of remaining) {
          for (const rid of inTree) {
            const rnode = routers.find((n) => n.id === rid);
            const d = dist(cand, rnode);
            if (!best || d < best.d) best = { cand, d };
          }
        }
        remaining.splice(remaining.indexOf(best.cand), 1);
        const nearest = routers
          .filter((n) => inTree.has(n.id))
          .sort((x, y) => dist(best.cand, x) - dist(best.cand, y))[0];
        inTree.add(best.cand.id);
        add(best.cand, nearest, best.cand.role === "leader" || nearest.role === "leader" ? "leader" : "router");
      }
    }
    for (const n of others) {
      let candidates = routers.length ? routers : nodes.filter((x) => x.id !== n.id);
      if (!candidates.length) continue;
      candidates = candidates.slice().sort((a, b) => dist(n, a) - dist(n, b));
      const target = candidates[0];
      add(n, target, n.offline ? "sleepy" : "sleepy");
    }
    return edges;
  }

  /* ------------------------------------------------------------------ */
  /* View / zoom / pan                                                   */
  /* ------------------------------------------------------------------ */

  _fit(animate) {
    if (!this._layout || !this._stage) return;
    const rect = this._stage.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const worldW = this._layout.worldW;
    const worldH = this._layout.worldH;
    const pad = 26;
    const aspect = rect.width / rect.height;
    let w = worldW + pad * 2;
    let h = worldH + pad * 2;
    if (w / h > aspect) {
      h = w / aspect;
    } else {
      w = h * aspect;
    }
    this._view = { x: (worldW - w) / 2, y: (worldH - h) / 2, w, h };
    this._minViewW = w * 0.18;
    this._maxViewW = w * 2.6;
    this._applyView();
  }

  _applyView() {
    if (!this._view || !this._mesh) return;
    const v = this._view;
    this._mesh.setAttribute("viewBox", `${v.x} ${v.y} ${v.w} ${v.h}`);
    this._updateMinimapViewport();
  }

  _updateMinimapViewport() {
    if (!this._mmViewport || !this._view) return;
    const v = this._view;
    const layout = this._layout;
    const x = Math.max(0, v.x);
    const y = Math.max(0, v.y);
    const x2 = Math.min(layout.worldW, v.x + v.w);
    const y2 = Math.min(layout.worldH, v.y + v.h);
    this._mmViewport.setAttribute("x", x);
    this._mmViewport.setAttribute("y", y);
    this._mmViewport.setAttribute("width", Math.max(1, x2 - x));
    this._mmViewport.setAttribute("height", Math.max(1, y2 - y));
  }

  _handleResize() {
    if (!this._stage) return;
    const rect = this._stage.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    if (!this._view) {
      if (this._layout && this._nodes.length) this._fit(false);
      return;
    }
    const aspect = rect.width / rect.height;
    const cx = this._view.x + this._view.w / 2;
    const cy = this._view.y + this._view.h / 2;
    const w = this._view.w;
    const h = w / aspect;
    this._view = { x: cx - w / 2, y: cy - h / 2, w, h };
    this._applyView();
  }

  _screenToWorld(clientX, clientY) {
    const rect = this._mesh.getBoundingClientRect();
    const v = this._view;
    const px = (clientX - rect.left) / rect.width;
    const py = (clientY - rect.top) / rect.height;
    return { x: v.x + px * v.w, y: v.y + py * v.h, rect };
  }

  _handleWheel(e) {
    if (!this._view) return;
    e.preventDefault();
    const rect = this._mesh.getBoundingClientRect();
    const v = this._view;
    const px = (e.clientX - rect.left) / rect.width;
    const py = (e.clientY - rect.top) / rect.height;
    const wx = v.x + px * v.w;
    const wy = v.y + py * v.h;
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    let nw = v.w / factor;
    nw = Math.max(this._minViewW || 100, Math.min(this._maxViewW || 1e6, nw));
    const nh = nw / (rect.width / rect.height);
    this._view = { x: wx - px * nw, y: wy - py * nh, w: nw, h: nh };
    this._applyView();
  }

  _eventNode(e) {
    const g = e.target?.closest?.(".node");
    if (!g || !this._mesh.contains(g)) return null;
    const id = g.getAttribute("data-id");
    return id ? { id, g } : null;
  }

  _handlePointerDown(e) {
    if (e.button !== undefined && e.button !== 0 && e.pointerType === "mouse") return;
    const node = this._eventNode(e);
    if (node) {
      const p = this._positions.get(node.id);
      const w = this._screenToWorld(e.clientX, e.clientY);
      this._drag = { id: node.id, g: node.g, pointerId: e.pointerId, startX: w.x, startY: w.y, offsetX: p.x - w.x, offsetY: p.y - w.y, moved: false };
      try { this._mesh.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      e.preventDefault();
      return;
    }
    // background pan / pinch
    this._ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { this._mesh.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    if (this._ptrs.size === 1) {
      this._pan = { pointerId: e.pointerId, lastX: e.clientX, lastY: e.clientY };
      this._mesh.classList.add("grabbing");
    } else if (this._ptrs.size === 2) {
      const [a, b] = [...this._ptrs.values()];
      const v = this._view;
      const rect = this._mesh.getBoundingClientRect();
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const wx = v.x + ((mid.x - rect.left) / rect.width) * v.w;
      const wy = v.y + ((mid.y - rect.top) / rect.height) * v.h;
      this._pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), w: v.w, worldX: wx, worldY: wy };
      this._pan = null;
    }
    e.preventDefault();
  }

  _handlePointerMove(e) {
    if (this._drag && this._drag.pointerId === e.pointerId) {
      const w = this._screenToWorld(e.clientX, e.clientY);
      const nx = w.x + this._drag.offsetX;
      const ny = w.y + this._drag.offsetY;
      if (!this._drag.moved && Math.hypot(nx - (this._positions.get(this._drag.id)?.x || 0), ny - (this._positions.get(this._drag.id)?.y || 0)) > 1.5) {
        this._drag.moved = true;
      }
      const clampedX = Math.max(10, Math.min(this._layout.worldW - 10, nx));
      const clampedY = Math.max(10, Math.min(this._layout.worldH - 10, ny));
      this._positions.set(this._drag.id, { x: clampedX, y: clampedY });
      this._drag.g.setAttribute("transform", `translate(${clampedX} ${clampedY})`);
      this._pristine = false;
      this._userEdited = true;
      // update edges and minimap while dragging
      this._updateGeometry();
      e.preventDefault();
      return;
    }
    if (this._pinch && this._ptrs.has(e.pointerId)) {
      this._ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this._ptrs.size === 2) {
        const [a, b] = [...this._ptrs.values()];
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        const rect = this._mesh.getBoundingClientRect();
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const aspect = rect.width / rect.height;
        let nw = this._pinch.w * (this._pinch.dist / Math.max(1, dist));
        nw = Math.max(this._minViewW || 100, Math.min(this._maxViewW || 1e6, nw));
        const nh = nw / aspect;
        const px = (mid.x - rect.left) / rect.width;
        const py = (mid.y - rect.top) / rect.height;
        this._view = { x: this._pinch.worldX - px * nw, y: this._pinch.worldY - py * nh, w: nw, h: nh };
        this._applyView();
        e.preventDefault();
      }
      return;
    }
    if (this._pan && this._pan.pointerId === e.pointerId) {
      const rect = this._mesh.getBoundingClientRect();
      const v = this._view;
      const dx = ((e.clientX - this._pan.lastX) / rect.width) * v.w;
      const dy = ((e.clientY - this._pan.lastY) / rect.height) * v.h;
      this._pan.lastX = e.clientX;
      this._pan.lastY = e.clientY;
      this._view = { x: v.x - dx, y: v.y - dy, w: v.w, h: v.h };
      this._applyView();
      e.preventDefault();
    }
  }

  _handlePointerUp(e) {
    if (this._drag && this._drag.pointerId === e.pointerId) {
      const drag = this._drag;
      this._drag = null;
      try { this._mesh.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      if (drag.moved) {
        this._persistLayout();
      } else {
        this._fireMoreInfo(drag.id);
      }
      return;
    }
    if (this._ptrs.has(e.pointerId)) {
      this._ptrs.delete(e.pointerId);
      try { this._mesh.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    }
    if (this._ptrs.size < 2) this._pinch = null;
    if (this._ptrs.size === 0) {
      this._pan = null;
      this._mesh.classList.remove("grabbing");
    } else if (this._ptrs.size === 1) {
      const [id, p] = [...this._ptrs.entries()][0];
      this._pan = { pointerId: id, lastX: p.x, lastY: p.y };
    }
  }

  _handleKeyDown(e) {
    if (e.key !== "Enter" && e.key !== " ") return;
    const node = this._eventNode(e);
    if (node) {
      e.preventDefault();
      this._fireMoreInfo(node.id);
    }
  }

  _fireMoreInfo(entityId) {
    this.dispatchEvent(new CustomEvent("hass-more-info", { detail: { entityId }, bubbles: true, composed: true }));
  }

  /* ------------------------------------------------------------------ */
  /* Minimap interaction                                                 */
  /* ------------------------------------------------------------------ */

  _miniWorld(e) {
    const layout = this._layout;
    const svg = this._miniSvg;
    const ctm = svg.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const p = pt.matrixTransform(ctm.inverse());
    return {
      x: Math.max(0, Math.min(layout.worldW, p.x)),
      y: Math.max(0, Math.min(layout.worldH, p.y)),
    };
  }

  _handleMiniDown(e) {
    if (!this._view) return;
    this._miniPan = { pointerId: e.pointerId };
    try { this._miniSvg.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    const p = this._miniWorld(e);
    this._centerViewAt(p.x, p.y);
    e.preventDefault();
    e.stopPropagation();
  }

  _handleMiniMove(e) {
    if (!this._miniPan || this._miniPan.pointerId !== e.pointerId) return;
    const p = this._miniWorld(e);
    this._centerViewAt(p.x, p.y);
    e.preventDefault();
  }

  _handleMiniUp(e) {
    if (!this._miniPan || this._miniPan.pointerId !== e.pointerId) return;
    this._miniPan = null;
    try { this._miniSvg.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  }

  _centerViewAt(x, y) {
    const v = this._view;
    this._view = { x: x - v.w / 2, y: y - v.h / 2, w: v.w, h: v.h };
    this._applyView();
  }
}

if (!customElements.get("thread-mesh-card")) {
  customElements.define("thread-mesh-card", ThreadMeshCard);
}
