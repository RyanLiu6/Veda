/* Outlined Energy card
 * Interactive stacked hourly usage chart (hover / tap a column for the hour's breakdown)
 * plus weekly usage share bars. Uses recorder/statistics_during_period only.
 */
const ENERGY_COLORS = [
  "var(--graph-color-1, #8839ef)", "var(--graph-color-7, #04a5e5)", "var(--graph-color-2, #40a02b)",
  "var(--graph-color-6, #df8e1d)", "var(--graph-color-3, #d20f39)", "var(--graph-color-10, #fe640b)",
  "var(--graph-color-11, #179299)", "var(--graph-color-5, #ea76cb)", "var(--graph-color-4, #1e66f5)",
  "var(--graph-color-8, #e64553)", "var(--graph-color-9, #7287fd)", "var(--graph-color-12, #dc8a78)",
];

function localHourLabel(ms) {
  const d = new Date(ms);
  try {
    return new Intl.DateTimeFormat("en-US", { hour: "numeric", hour12: true }).format(d);
  } catch { return String(d.getHours()); }
}
function localHourShort(ms) {
  const d = new Date(ms);
  try {
    return new Intl.DateTimeFormat("en-US", { hour: "numeric", hour12: true }).format(d).replace(" ", "");
  } catch { return String(d.getHours()); }
}
function fmtKwh(kwh, digits = 2) {
  const v = Number(kwh);
  if (!isFinite(v)) return "—";
  return (v >= 100 ? v.toFixed(0) : v.toFixed(digits)) + " kWh";
}
function fmtKwhShort(kwh) {
  const v = Number(kwh);
  if (!isFinite(v)) return "—";
  if (v === 0) return "0";
  if (v < 0.1) return v.toFixed(3);
  if (v < 10) return v.toFixed(2);
  return Math.round(v).toString();
}
function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }

class OutlinedEnergyCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = {};
    this._hass = null;
    this._built = false;
    this._stats = null;
    this._fetchedAt = 0;
    this._loading = false;
    this._timer = null;
    this._error = null;
    this._selected = null;
    this._hovered = null;
  }

  setConfig(config) {
    this._config = Object.assign({
      title: "Energy",
      energy_entities: [],
      hours: 24,
      days: 7,
      mode: "full",
    }, config || {});
  }

  set hass(hass) {
    this._hass = hass;
    if (this._built && !this._lastRender) this._render();
  }

  connectedCallback() {
    if (!this._built) {
      this._built = true;
      this._build();
      this._render();
    }
    this._timer = setInterval(() => this._load(), 5 * 60 * 1000);
    this._load();
  }

  disconnectedCallback() { clearInterval(this._timer); }

  getCardSize() { return 8; }

  _build() {
    const style = document.createElement("style");
    style.textContent = `
      :host { display: block; }
      ha-card { background: var(--ha-card-background, var(--card-background-color)); border: 1px solid var(--divider-color, rgba(127,127,127,.25)); border-radius: var(--ha-card-border-radius, 1rem); box-shadow: none; color: var(--primary-text-color); }
      .oe { padding: 14px 16px 12px; }
      .oe-head { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
      .oe-head ha-icon { color: var(--primary-color, #ff9800); --mdc-icon-size: 20px; }
      .oe-title { font-size: 14px; font-weight: 650; flex: 1; }
      .oe-sub { font-size: 11px; color: var(--secondary-text-color); }
      .oe-summary { display: flex; gap: 16px; flex-wrap: wrap; align-items: baseline; margin-bottom: 10px; padding: 9px 11px; border: 1px solid var(--divider-color, rgba(127,127,127,.22)); border-radius: 12px; }
      .oe-sum-item { display: flex; flex-direction: column; gap: 1px; }
      .oe-sum-label { font-size: 10px; text-transform: uppercase; letter-spacing: .5px; color: var(--secondary-text-color); }
      .oe-sum-val { font-size: 15px; font-weight: 650; font-variant-numeric: tabular-nums; }
      .oe-sum-note { font-size: 11px; color: var(--secondary-text-color); margin-left: auto; align-self: center; }
      .oe-section-label { font-size: 11px; text-transform: uppercase; letter-spacing: .5px; color: var(--secondary-text-color); margin: 12px 0 6px; }

      /* ---- stacked column chart ---- */
      .oe-chart-wrap { position: relative; }
      .oe-chart { display: flex; align-items: stretch; gap: 1px; height: clamp(120px, 12vw + 40px, 280px); padding: 2px 2px 0; box-sizing: border-box; cursor: crosshair; user-select: none; -webkit-user-select: none; }
      .oe-col { position: relative; flex: 1 1 0; min-width: 0; display: flex; flex-direction: column-reverse; border-radius: 3px; overflow: hidden; background: color-mix(in srgb, var(--secondary-text-color) 8%, transparent); }
      .oe-col.sel { outline: 1.5px solid var(--primary-text-color); outline-offset: -1px; }
      .oe-col.hov::after { content: ""; position: absolute; inset: 0; background: rgba(var(--catppuccin-text-rgb, 76, 79, 105), .14); }
      .oe-col-seg { width: 100%; flex: 0 0 auto; min-height: 0; }
      .oe-axis { display: flex; gap: 1px; padding: 3px 2px 0; }
      .oe-axis span { flex: 1 1 0; min-width: 0; text-align: center; font-size: 9.5px; color: var(--secondary-text-color); font-variant-numeric: tabular-nums; white-space: nowrap; overflow: visible; }
      .oe-y { position: absolute; right: 0; top: 0; bottom: 0; display: flex; flex-direction: column; justify-content: space-between; pointer-events: none; padding: 2px 0 4px; opacity: 0; transition: opacity .12s ease; text-align: right; }
      .oe-y span { background: rgba(var(--catppuccin-base-rgb, 239, 241, 245), .78); padding: 0 3px; border-radius: 3px; }
      .oe-chart-wrap:hover .oe-y, .oe-chart-wrap.has-sel .oe-y { opacity: .8; }
      .oe-y span { font-size: 9.5px; color: var(--secondary-text-color); font-variant-numeric: tabular-nums; }

      /* ---- hover / selected detail ---- */
      .oe-detail { margin-top: 8px; border: 1px solid var(--divider-color, rgba(127,127,127,.22)); border-radius: 12px; padding: 9px 11px 10px; min-height: 34px; background: color-mix(in srgb, var(--secondary-text-color) 5%, transparent); }
      .oe-detail-head { display: flex; align-items: baseline; gap: 8px; margin-bottom: 6px; }
      .oe-detail-hour { font-size: 12.5px; font-weight: 650; }
      .oe-detail-total { font-size: 12px; color: var(--secondary-text-color); margin-left: auto; font-variant-numeric: tabular-nums; }
      .oe-detail-total b { color: var(--primary-text-color); }
      .oe-detail-fixed { font-size: 11px; color: var(--secondary-text-color); padding: 4px 0; }
      .oe-detail-rows { display: grid; gap: 4px; }
      .oe-detail-row { display: grid; grid-template-columns: 10px minmax(0, 1fr) auto auto; align-items: center; gap: 7px; font-size: 12px; }
      .oe-dot { width: 9px; height: 9px; border-radius: 3px; }
      .oe-detail-name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .oe-detail-val { font-variant-numeric: tabular-nums; font-weight: 600; }
      .oe-detail-pct { width: 36px; text-align: right; font-variant-numeric: tabular-nums; color: var(--secondary-text-color); font-size: 11px; }
      .oe-detail-rest { font-size: 11px; color: var(--secondary-text-color); padding-top: 1px; }

      /* ---- weekly bars ---- */
      .oe-week { display: grid; gap: 6px; }
      .oe-week-row { display: grid; grid-template-columns: minmax(70px, 110px) minmax(0, 1fr) 44px 58px; align-items: center; gap: 8px; font-size: 11.5px; }
      .oe-week-name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--primary-text-color); }
      .oe-week-track { height: 8px; border-radius: 4px; background: color-mix(in srgb, var(--secondary-text-color) 16%, transparent); overflow: hidden; }
      .oe-week-fill { display: block; height: 100%; border-radius: 4px; min-width: 2px; }
      .oe-week-pct { text-align: right; font-variant-numeric: tabular-nums; font-weight: 600; font-size: 11.5px; }
      .oe-week-kwh { text-align: right; font-variant-numeric: tabular-nums; color: var(--secondary-text-color); font-size: 11px; }
      .oe-week-row.zero .oe-week-pct, .oe-week-row.zero .oe-week-kwh { opacity: .55; }
      .oe-week-row.zero .oe-week-fill { min-width: 0; }
      .oe-loading, .oe-error { font-size: 12px; color: var(--secondary-text-color); padding: 10px 0; }
      .oe-error { color: var(--error-color, #d32f2f); }
      @media (max-width: 420px) { .oe-week-row { grid-template-columns: 74px minmax(0,1fr) 36px 50px; gap: 6px; } }
    `;
    this.shadowRoot.appendChild(style);
    this._card = document.createElement("ha-card");
    this._wrap = document.createElement("div");
    this._wrap.className = "oe";
    this._card.appendChild(this._wrap);
    this.shadowRoot.appendChild(this._card);
    this._wrap.addEventListener("pointermove", (ev) => {
      const col = ev.target && ev.target.closest ? ev.target.closest("[data-idx]") : null;
      if (!col) return;
      const idx = Number(col.getAttribute("data-idx"));
      if (idx === this._hovered) return;
      this._hovered = idx;
      this._paintSelection();
    });
    this._wrap.addEventListener("pointerleave", () => {
      if (this._hovered === null) return;
      this._hovered = null;
      this._paintSelection();
    });
    this._wrap.addEventListener("click", (ev) => {
      const col = ev.target && ev.target.closest ? ev.target.closest("[data-idx]") : null;
      if (!col) return;
      const idx = Number(col.getAttribute("data-idx"));
      this._selected = this._selected === idx ? null : idx;
      this._paintSelection();
    });
  }

  _paintSelection() {
    if (!this._wrap || !this._hourRows) return;
    const idx = this._hovered !== null ? this._hovered : this._selected;
    this._wrap.querySelectorAll(".oe-col[data-idx]").forEach((el) => {
      const i = Number(el.getAttribute("data-idx"));
      el.classList.toggle("hov", i === this._hovered);
      el.classList.toggle("sel", i === this._selected);
    });
    const detail = this._wrap.querySelector(".oe-detail");
    const wrap = this._wrap.querySelector(".oe-chart-wrap");
    if (wrap) wrap.classList.toggle("has-sel", this._selected !== null);
    if (detail) detail.innerHTML = this._detailHtml(idx);
  }

  _detailHtml(idx) {
    if (idx == null || !this._hourRows || !this._hourRows[idx]) {
      return `<div class="oe-detail-fixed">Hover (or tap on touch) an hour to see what used energy.</div>`;
    }
    const row = this._hourRows[idx];
    const maxAll = this._maxHourTotal || 1;
    const rows = row.parts.filter((p) => p.value > 0);
    const shown = rows.slice(0, 6);
    const rest = rows.slice(6);
    const restVal = rest.reduce((a, b) => a + b.value, 0);
    const pctOf = (v) => (row.total > 0 ? Math.round((v / row.total) * 100) : 0);
    const lines = shown.map((p) => `<div class="oe-detail-row">
        <span class="oe-dot" style="background:${p.color}"></span>
        <span class="oe-detail-name" title="${p.name}">${p.name}</span>
        <span class="oe-detail-val">${p.value < 0.1 ? p.value.toFixed(3) : p.value.toFixed(2)} kWh</span>
        <span class="oe-detail-pct">${pctOf(p.value)}%</span>
      </div>`).join("");
    const restLine = rest.length ? `<div class="oe-detail-rest">+ ${rest.length} other${rest.length > 1 ? "s" : ""} · ${restVal.toFixed(2)} kWh</div>` : "";
    return `<div class="oe-detail-head">
        <span class="oe-detail-hour">${localHourLabel(row.start)} – ${localHourLabel(row.start + 3600000)}</span>
        <span class="oe-detail-total"><b>${row.total.toFixed(2)} kWh</b> · ${maxAll > 0 ? Math.round((row.total / maxAll) * 100) : 0}% of peak</span>
      </div>
      ${rows.length ? `<div class="oe-detail-rows">${lines}${restLine}</div>` : `<div class="oe-detail-fixed">No tracked usage in this hour.</div>`}`;
  }

  async _load() {
    if (!this._hass || this._loading) return;
    this._loading = true;
    try {
      const energyEntities = (this._config.energy_entities || []).map((e) => e.entity || e);
      const now = new Date();
      const end = new Date(now); end.setMinutes(0, 0, 0);
      const start = new Date(end.getTime() - this._config.days * 86400000);
      let stats = {};
      if (energyEntities.length) {
        stats = await this._hass.callWS({
          type: "recorder/statistics_during_period",
          start_time: start.toISOString(),
          end_time: end.toISOString(),
          statistic_ids: energyEntities,
          period: "hour",
          types: ["change"],
          units: { energy: "kWh" },
        });
      }
      this._stats = stats || {};
      this._fetchedAt = Date.now();
      this._error = null;
    } catch (e) {
      this._error = String(e && e.message ? e.message : e);
    } finally {
      this._loading = false;
      if (this._built) this._render();
    }
  }

  _render() {
    if (!this._built || !this._hass) return;
    const cfg = this._config;
    const mode = cfg.mode || "full";
    const energyEntities = cfg.energy_entities || [];
    const hourMs = 3600000;
    const hours = cfg.hours;
    const nowHour = new Date(); nowHour.setMinutes(0, 0, 0);
    const starts = [];
    for (let i = hours - 1; i >= 0; i--) starts.push(nowHour.getTime() - i * hourMs);

    // per-entity hourly change maps
    const series = {};
    const weekTotals = {};
    let weekAll = 0;
    const colorFor = (i) => ENERGY_COLORS[i % ENERGY_COLORS.length];
    energyEntities.forEach((ent, i) => {
      const id = ent.entity || ent;
      const rows = (this._stats && this._stats[id]) || [];
      const map = new Map();
      let sum = 0;
      for (const r of rows) {
        const b = Math.floor(Number(r.start) / hourMs) * hourMs;
        let c = Number(r.change);
        if (!isFinite(c) || c < 0) c = 0;
        map.set(b, (map.get(b) || 0) + c);
        sum += c;
      }
      series[id] = map;
      weekTotals[id] = sum;
      weekAll += sum;
    });

    const maxHour = Math.max(0, ...starts.map((s) => energyEntities.reduce((a, ent) => a + ((series[ent.entity || ent].get(s)) || 0), 0)));
    this._maxHourTotal = maxHour;

    // hour rows (oldest -> newest)
    this._hourRows = starts.map((start) => {
      let total = 0;
      const parts = [];
      energyEntities.forEach((ent, i) => {
        const id = ent.entity || ent;
        const v = series[id].get(start) || 0;
        if (v > 1e-9) {
          const nm = ent.name || (this._hass.states[id]?.attributes?.friendly_name) || id;
          parts.push({ name: nm, value: v, color: colorFor(i) });
          total += v;
        }
      });
      parts.sort((a, b) => b.value - a.value);
      return { start, total, parts };
    });

    // stacked columns
    const scale = maxHour > 0 ? 100 : 100;
    const cols = this._hourRows.map((row, idx) => {
      // segments bottom-up: smallest first keeps large blocks readable at the bottom
      const segs = row.parts.slice().sort((a, b) => a.value - b.value).map((p) => {
        const h = maxHour > 0 ? (p.value / maxHour) * scale : 0;
        return `<span class="oe-col-seg" style="height:${h}%;background:${p.color}"></span>`;
      }).join("");
      return `<div class="oe-col" data-idx="${idx}" title="${localHourLabel(row.start)} · ${row.total.toFixed(2)} kWh">${segs}</div>`;
    }).join("");

    // x axis labels: show every 3 hours
    const axis = this._hourRows.map((row, idx) => {
      const ico = idx % 3 === 0 || idx === this._hourRows.length - 1;
      return `<span>${ico ? localHourShort(row.start) : ""}</span>`;
    }).join("");

    const peakLabel = maxHour < 1 ? `${Math.round(maxHour * 1000)} Wh` : `${maxHour.toFixed(1)} kWh`;

    // week rows
    const weekRows = energyEntities.map((ent, i) => {
      const id = ent.entity || ent;
      const v = weekTotals[id] || 0;
      const pct = weekAll > 0 ? (v / weekAll) * 100 : 0;
      const name = ent.name || (this._hass.states[id]?.attributes?.friendly_name) || id;
      return `<div class="oe-week-row ${v <= 0 ? "zero" : ""}">
        <span class="oe-week-name" title="${name}">${name}</span>
        <span class="oe-week-track"><span class="oe-week-fill" style="width:${clamp(pct, 0, 100).toFixed(1)}%;background:${colorFor(i)}"></span></span>
        <span class="oe-week-pct">${pct.toFixed(1)}%</span>
        <span class="oe-week-kwh">${v.toFixed(1)} kWh</span>
      </div>`;
    }).join("");

    const sum24 = this._hourRows.reduce((a, b) => a + b.total, 0);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const sumToday = this._hourRows.filter((r) => r.start >= today.getTime()).reduce((a, b) => a + b.total, 0);

    const head = `<div class="oe-head">
        <ha-icon icon="${mode === "weekly" ? "mdi:chart-bar" : "mdi:lightning-bolt"}"></ha-icon>
        <span class="oe-title">${cfg.title}</span>
        <span class="oe-sub">${this._fetchedAt ? "updated " + localHourLabel(this._fetchedAt) : "loading…"}</span>
      </div>`;
    const summary = mode === "weekly" ? "" : `<div class="oe-summary">
        <div class="oe-sum-item"><span class="oe-sum-label">Today so far</span><span class="oe-sum-val">${sumToday.toFixed(2)} kWh</span></div>
        <div class="oe-sum-item"><span class="oe-sum-label">Last ${hours}h</span><span class="oe-sum-val">${sum24.toFixed(2)} kWh</span></div>
        <div class="oe-sum-item"><span class="oe-sum-label">Peak hour</span><span class="oe-sum-val">${peakLabel}</span></div>
        <span class="oe-sum-note">${energyEntities.length} tracked sources</span>
      </div>
      <div class="oe-section-label">Energy per hour · last ${hours}h · stacked</div>
      <div class="oe-chart-wrap">
        <div class="oe-y"><span>${peakLabel}</span><span>${maxHour > 0 ? (maxHour / 2).toFixed(maxHour < 1 ? 2 : 1) + " kWh" : ""}</span><span>0</span></div>
        <div class="oe-chart">${cols}</div>
        <div class="oe-axis">${axis}</div>
      </div>
      <div class="oe-detail">${this._detailHtml(this._hovered !== null ? this._hovered : this._selected)}</div>
      ${this._error ? `<div class="oe-error">${this._error}</div>` : ""}`;
    const week = mode === "chart" ? "" : `
      <div class="oe-section-label">${mode === "weekly" ? "" : "Weekly usage share · last "}${mode === "weekly" ? "Last " : ""}${cfg.days} days · ${weekAll.toFixed(1)} kWh tracked</div>
      <div class="oe-week">${weekRows || `<div class="oe-loading">No energy entities configured</div>`}</div>`;
    this._wrap.innerHTML = `${head}${summary}${week}`;
    this._paintSelection();
  }
}

customElements.define("outlined-energy-card", OutlinedEnergyCard);
window.customCards = window.customCards || [];
window.customCards.push({
  type: "outlined-energy-card",
  name: "Outlined Energy",
  description: "Interactive stacked hourly energy chart and weekly usage share",
});
