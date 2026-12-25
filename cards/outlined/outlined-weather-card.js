/* Outlined Weather card
 * Interactive current conditions + forecast + AQI (per device) + CO2 sparkline + moon phase + sun times.
 * Tapping the header opens the weather entity's more-info dialog.
 */
const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const DAYS = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];

const CONDITIONS = {
  "clear-night": { label: "Clear night", icon: "mdi:weather-night" },
  "cloudy": { label: "Cloudy", icon: "mdi:weather-cloudy" },
  "exceptional": { label: "Exceptional", icon: "mdi:weather-cloudy-alert" },
  "fog": { label: "Fog", icon: "mdi:weather-fog" },
  "hail": { label: "Hail", icon: "mdi:weather-hail" },
  "lightning": { label: "Lightning", icon: "mdi:weather-lightning" },
  "lightning-rainy": { label: "Lightning & rain", icon: "mdi:weather-lightning-rainy" },
  "partlycloudy": { label: "Partly cloudy", icon: "mdi:weather-partly-cloudy" },
  "pouring": { label: "Pouring", icon: "mdi:weather-pouring" },
  "rainy": { label: "Rainy", icon: "mdi:weather-rainy" },
  "snowy": { label: "Snowy", icon: "mdi:weather-snowy" },
  "snowy-rainy": { label: "Sleet", icon: "mdi:weather-snowy-rainy" },
  "sunny": { label: "Sunny", icon: "mdi:weather-sunny" },
  "windy": { label: "Windy", icon: "mdi:weather-windy" },
  "windy-variant": { label: "Windy", icon: "mdi:weather-windy-variant" },
};

const MOON_PHASES = [
  "new_moon", "waxing_crescent", "first_quarter", "waxing_gibbous",
  "full_moon", "waning_gibbous", "last_quarter", "waning_crescent",
];
const MOON_LABELS = {
  new_moon: "New moon", waxing_crescent: "Waxing crescent", first_quarter: "First quarter",
  waxing_gibbous: "Waxing gibbous", full_moon: "Full moon", waning_gibbous: "Waning gibbous",
  last_quarter: "Last quarter", waning_crescent: "Waning crescent",
};
const MOON_ICONS = {
  new_moon: "mdi:moon-new", waxing_crescent: "mdi:moon-waxing-crescent",
  first_quarter: "mdi:moon-first-quarter", waxing_gibbous: "mdi:moon-waxing-gibbous",
  full_moon: "mdi:moon-full", waning_gibbous: "mdi:moon-waning-gibbous",
  last_quarter: "mdi:moon-last-quarter", waning_crescent: "mdi:moon-waning-crescent",
};

function moonPhase(date) {
  const synodic = 29.530588853;
  const ref = Date.UTC(2000, 0, 6, 18, 14);
  const days = (date.getTime() - ref) / 86400000;
  let phase = ((days % synodic) + synodic) % synodic / synodic;
  const idx = Math.floor(phase * 8 + 0.5) % 8;
  const illum = Math.round((1 - Math.cos(2 * Math.PI * phase)) / 2 * 100);
  return { key: MOON_PHASES[idx], label: MOON_LABELS[MOON_PHASES[idx]], icon: MOON_ICONS[MOON_PHASES[idx]], illum };
}

function ampm(date, tz) {
  if (!(date instanceof Date) || isNaN(date)) return "—";
  try {
    return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: tz }).format(date);
  } catch { return "—"; }
}
function fmtNum(v, unit) {
  if (v == null || v === "" || isNaN(v)) return "—";
  return `${Math.round(Number(v) * 10) / 10}${unit || ""}`;
}
function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }
function pctColor(aqi) {
  if (aqi == null) return "var(--secondary-text-color)";
  if (aqi <= 50) return "#78a76b";
  if (aqi <= 100) return "#e0bc59";
  if (aqi <= 150) return "#e69555";
  if (aqi <= 200) return "#d66b65";
  if (aqi <= 300) return "#a58abc";
  return "#9d4c62";
}
function aqiLabel(aqi) {
  if (aqi == null) return "Unavailable";
  if (aqi <= 50) return "Good";
  if (aqi <= 100) return "Moderate";
  if (aqi <= 150) return "Sensitive";
  if (aqi <= 200) return "Unhealthy";
  if (aqi <= 300) return "Very unhealthy";
  return "Hazardous";
}
function co2Color(v) {
  if (v == null || !isFinite(v)) return "var(--secondary-text-color)";
  if (v < 600) return "#78a76b";
  if (v < 800) return "#e0bc59";
  if (v < 1000) return "#e69555";
  if (v < 1500) return "#d66b65";
  return "#9d4c62";
}
function pm25ToAqi(pm) {
  const c = Number(pm);
  if (!isFinite(c) || c < 0) return null;
  const v = Math.floor(c * 10 + 1e-9) / 10;
  const bp = [
    [0, 9.0, 0, 50], [9.1, 35.4, 51, 100], [35.5, 55.4, 101, 150],
    [55.5, 125.4, 151, 200], [125.5, 225.4, 201, 300], [225.5, 325.4, 301, 500],
  ];
  for (const [loC, hiC, loI, hiI] of bp) {
    if (v >= loC && v <= hiC) return Math.round(((hiI - loI) / (hiC - loC)) * (v - loC) + loI);
  }
  return 500;
}
class OutlinedWeatherCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = {};
    this._hass = null;
    this._forecast = null;
    this._forecastAt = 0;
    this._built = false;
    this._timer = null;
    this._co2History = null;
    this._co2FetchAt = 0;
    this._co2Loading = false;
  }

  setConfig(config) {
    this._config = Object.assign({
      entity: "weather.forecast_home",
      sun_entity: "sun.sun",
      title: "Weather",
      show_forecast: true,
      air_only: false,
      stations: [
        {
          name: "Office · Alpstuga",
          aqi_entity: "sensor.office_air_quality_index",
          pm25_entity: "sensor.alpstuga_air_quality_monitor_pm2_5",
          co2_entity: "sensor.alpstuga_air_quality_monitor_carbon_dioxide",
        },
        {
          name: "Master Bedroom · Alpstuga",
          aqi_entity: "sensor.master_bedroom_air_quality_index",
          pm25_entity: "sensor.master_bedroom_air_quality_monitor_pm2_5",
          co2_entity: "sensor.master_bedroom_air_quality_monitor_carbon_dioxide",
        },
      ],
    }, config || {});
    if (this._built) this._render();
  }

  set hass(hass) {
    this._hass = hass;
    if (this._built) this._render();
  }

  connectedCallback() {
    if (!this._built) {
      this._built = true;
      this._build();
      this._render();
    }
    this._timer = setInterval(() => {
      if (!this._config.air_only) this._refreshForecast();
      this._loadCo2();
    }, 10 * 60 * 1000);
    if (!this._config.air_only) this._refreshForecast();
    this._loadCo2();
  }

  disconnectedCallback() {
    clearInterval(this._timer);
  }

  getCardSize() { return 6; }

  _build() {
    const style = document.createElement("style");
    style.textContent = `
      :host { display: block; }
      ha-card {
        background: var(--ha-card-background, var(--card-background-color));
        border-radius: var(--ha-card-border-radius, 1rem);
        border: 1px solid var(--divider-color, rgba(127,127,127,.25));
        box-shadow: none;
        color: var(--primary-text-color);
        font-family: inherit;
        overflow: hidden;
      }
      .ow { padding: 14px 16px 12px; }
      .ow-head { display: flex; align-items: center; gap: 12px; cursor: pointer; }
      .ow-head:active { opacity: .8; }
      .ow-cond-icon { --mdc-icon-size: 42px; color: var(--primary-color, #03a9f4); flex: none; }
      .ow-now { flex: 1; min-width: 0; }
      .ow-temp { font-size: 34px; font-weight: 650; line-height: 1.05; letter-spacing: -.5px; }
      .ow-desc { font-size: 13px; color: var(--secondary-text-color); margin-top: 2px; }
      .ow-meta { font-size: 12px; color: var(--secondary-text-color); margin-top: 6px; display: flex; gap: 10px; flex-wrap: wrap; }
      .ow-meta span { white-space: nowrap; }
      .ow-forecast { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(56px, 1fr); gap: 6px; margin-top: 12px; overflow-x: auto; padding-bottom: 2px; }
      .ow-day { text-align: center; padding: 8px 2px; border: 1px solid var(--divider-color, rgba(127,127,127,.25)); border-radius: 12px; min-width: 0; }
      .ow-day-name { font-size: 11px; color: var(--secondary-text-color); text-transform: uppercase; letter-spacing: .4px; }
      .ow-day-icon { --mdc-icon-size: 26px; color: var(--primary-color, #03a9f4); margin: 2px 0; }
      .ow-day-temp { font-size: 12px; font-weight: 600; }
      .ow-day-low { font-size: 11px; color: var(--secondary-text-color); }
      .ow-divider { height: 1px; background: var(--divider-color, rgba(127,127,127,.25)); margin: 12px 0; }

      /* air quality panels */
      .ow-aq-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px; }
      .ow-aq { border: 1px solid var(--divider-color, rgba(127,127,127,.25)); border-radius: 12px; padding: 9px 11px 10px; min-width: 0; position: relative; }
      .ow-aq-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
      .ow-aq-name { font-size: 12px; font-weight: 650; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .ow-aq-status { font-size: 10.5px; font-weight: 650; color: var(--aq-color, var(--secondary-text-color)); white-space: nowrap; }
      .ow-aq-top { display: flex; align-items: baseline; gap: 6px; margin: 5px 0 7px; }
      .ow-aq-value { font-size: 30px; font-weight: 750; line-height: 1; letter-spacing: -.04em; font-variant-numeric: tabular-nums; }
      .ow-aq-unit { font-size: 11px; color: var(--secondary-text-color); }
      .ow-aq-bar { position: relative; height: 8px; border-radius: 99px; display: flex; overflow: visible; margin-bottom: 3px; }
      .ow-aq-seg { height: 100%; min-width: 0; }
      .ow-aq-seg:first-child { border-radius: 99px 0 0 99px; }
      .ow-aq-seg:nth-child(4) { border-radius: 0 99px 99px 0; }
      .ow-aq-marker { position: absolute; top: 50%; transform: translate(-50%, -50%); width: 11px; height: 11px; border-radius: 50%; background: var(--card-background-color, #fff); border: 2px solid var(--primary-text-color); box-sizing: content-box; }
      .ow-aq-sub { font-size: 11px; color: var(--secondary-text-color); display: flex; gap: 8px; align-items: baseline; margin-top: 6px; }
      .ow-aq-sub b { color: var(--primary-text-color); font-weight: 650; }
      .ow-aq-co2 { margin-top: 6px; padding-top: 6px; border-top: 1px solid var(--divider-color, rgba(127,127,127,.18)); }

      /* CO2 sparkline */
      .ow-spark-head { display: flex; align-items: baseline; gap: 6px; margin-bottom: 2px; }
      .ow-spark-label { font-size: 10px; text-transform: uppercase; letter-spacing: .4px; color: var(--secondary-text-color); }
      .ow-spark-val { font-size: 13px; font-weight: 650; font-variant-numeric: tabular-nums; }
      .ow-spark-unit { font-size: 10px; color: var(--secondary-text-color); }
      .ow-spark svg { width: 100%; height: 34px; display: block; overflow: visible; }

      /* chips */
      .ow-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
      .ow-chip { border: 1px solid var(--divider-color, rgba(127,127,127,.25)); border-radius: 12px; padding: 9px 10px; display: flex; align-items: flex-start; gap: 8px; min-width: 0; }
      .ow-chip ha-icon { --mdc-icon-size: 20px; color: var(--secondary-text-color); flex-shrink: 0; margin-top: 1px; }
      .ow-chip-body { min-width: 0; }
      .ow-chip-label { font-size: 10.5px; text-transform: uppercase; letter-spacing: .4px; color: var(--secondary-text-color); }
      .ow-chip-value { font-size: 13px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .ow-chip-sub { font-size: 11px; color: var(--secondary-text-color); }
      .ow-empty { padding: 18px; color: var(--secondary-text-color); font-size: 13px; text-align: center; }
      @media (max-width: 420px) { .ow-grid { grid-template-columns: minmax(0, 1fr); } }
    `;
    this.shadowRoot.appendChild(style);
    this._card = document.createElement("ha-card");
    const wrap = document.createElement("div");
    wrap.className = "ow";
    this._card.appendChild(wrap);
    this.shadowRoot.appendChild(this._card);
    this._wrap = wrap;
  }

  async _refreshForecast() {
    if (!this._hass) return;
    if (this._forecast && Date.now() - this._forecastAt < 10 * 60 * 1000) return;
    try {
      const res = await this._hass.callWS({
        type: "call_service",
        domain: "weather",
        service: "get_forecasts",
        service_data: { type: "daily" },
        target: { entity_id: this._config.entity },
        return_response: true,
      });
      const svc = res && res.response && res.response[this._config.entity];
      this._forecast = (svc && svc.forecast) || null;
      this._forecastAt = Date.now();
    } catch (e) {
      try {
        const res2 = await this._hass.callService("weather", "get_forecasts", { type: "daily" }, { entity_id: this._config.entity }, false, true);
        const svc = res2 && res2.response && res2.response[this._config.entity];
        this._forecast = (svc && svc.forecast) || null;
        this._forecastAt = Date.now();
      } catch (e2) { /* keep null */ }
    }
    if (this._built) this._render();
  }

  async _loadCo2() {
    if (!this._hass || this._co2Loading) return;
    if (this._co2History && Date.now() - this._co2FetchAt < 5 * 60 * 1000) return;
    const ids = (this._config.stations || []).map((st) => st.co2_entity).filter(Boolean);
    if (!ids.length) return;
    this._co2Loading = true;
    try {
      const end = new Date();
      const start = new Date(end.getTime() - 24 * 3600000);
      const res = await this._hass.callWS({
        type: "history/history_during_period",
        start_time: start.toISOString(),
        end_time: end.toISOString(),
        entity_ids: ids,
        minimal_response: true,
        no_attributes: true,
      });
      this._co2History = res || {};
      this._co2FetchAt = Date.now();
    } catch (e) { /* leave empty */ }
    this._co2Loading = false;
    if (this._built) this._render();
  }

  _co2Series(entityId, nowMs) {
    const raw = (this._co2History && this._co2History[entityId]) || [];
    const pts = [];
    for (const r of raw) {
      // compact history (minimal_response) uses s = state, lu = last_updated (seconds)
      const st = r.state ?? r.s;
      const secs = Number(r.last_updated ?? r.lu ?? r.lc);
      const v = Number(st);
      if (!isFinite(v) || !isFinite(secs)) continue;
      pts.push([secs * 1000, v]);
    }
    return pts.filter(([t]) => t >= nowMs - 24 * 3600000 && t <= nowMs + 60000);
  }

  _renderCo2Spark(entityId, color) {
    const now = Date.now();
    const pts = this._co2Series(entityId, now);
    const cur = this._hass.states[entityId];
    const curVal = cur ? Number(cur.state) : NaN;
    const all = pts.map((p) => p[1]).filter(isFinite);
    if (isFinite(curVal)) all.push(curVal);
    const vals = all.length ? all : [];
    const head = (() => {
      if (!isFinite(curVal)) return `<div class="ow-spark-head"><span class="ow-spark-label">CO₂ 24h</span></div>`;
      return `<div class="ow-spark-head"><span class="ow-spark-label">CO₂ 24h</span><span class="ow-spark-val" style="color:${co2Color(curVal)}">${Math.round(curVal)}</span><span class="ow-spark-unit">ppm</span></div>`;
    })();
    if (vals.length < 2) {
      return `<div class="ow-aq-co2">${head}<div class="ow-spark"></div></div>`;
    }
    const W = 300, H = 34, padY = 4;
    const x0 = now - 24 * 3600000, x1 = now + 5 * 60000;
    const vmin = Math.floor(Math.min(...vals) / 50) * 50;
    const vmax = Math.max(Math.ceil(Math.max(...vals) / 50) * 50, vmin + 100);
    const px = (t) => ((t - x0) / (x1 - x0)) * W;
    const py = (v) => H - padY - ((v - vmin) / (vmax - vmin)) * (H - padY * 2);
    let d = "";
    let area = "";
    pts.forEach((p, i) => {
      const X = px(p[0]).toFixed(1), Y = py(p[1]).toFixed(1);
      d += `${i === 0 ? "M" : "L"}${X},${Y} `;
    });
    if (isFinite(curVal) && pts.length) {
      d += `L${px(now).toFixed(1)},${py(curVal).toFixed(1)}`;
    }
    if (pts.length) {
      const first = pts[0], last = pts[pts.length - 1];
      const lastVal = isFinite(curVal) ? curVal : last[1];
      const lastX = isFinite(curVal) ? px(now) : px(last[0]);
      area = `${d} L${lastX.toFixed(1)},${H - 1} L${px(first[0]).toFixed(1)},${H - 1} Z`;
    }
    const cid = "c" + Math.random().toString(36).slice(2, 8);
    const lastVal = isFinite(curVal) ? curVal : pts[pts.length - 1][1];
    const lastT = isFinite(curVal) ? now : pts[pts.length - 1][0];
    return `<div class="ow-aq-co2">${head}
      <div class="ow-spark">
        <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="CO2 last 24 hours">
          <defs><linearGradient id="${cid}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${color}" stop-opacity="0.28"></stop>
            <stop offset="100%" stop-color="${color}" stop-opacity="0"></stop>
          </linearGradient></defs>
          <line x1="0" y1="${py(1000).toFixed(1)}" x2="${W}" y2="${py(1000).toFixed(1)}" stroke="var(--divider-color, rgba(127,127,127,.3))" stroke-dasharray="3 3" stroke-width="0.8"></line>
          <path d="${area}" fill="url(#${cid})" stroke="none"></path>
          <path d="${d}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"></path>
          <circle cx="${px(lastT).toFixed(1)}" cy="${py(lastVal).toFixed(1)}" r="2.6" fill="${color}"></circle>
        </svg>
      </div>
    </div>`;
  }

  _airHtml(hass) {
    const AQI_SEGMENTS = [50, 50, 50, 50, 100, 200];
    const AQI_COLORS = ["#78a76b", "#e0bc59", "#e69555", "#d66b65", "#a58abc", "#9d4c62"];
    const panels = (this._config.stations || []).map((st) => {
      const aqiSt = st.aqi_entity ? hass.states[st.aqi_entity] : null;
      let aqi = aqiSt ? Number(aqiSt.state) : NaN;
      const pmSt = st.pm25_entity ? hass.states[st.pm25_entity] : null;
      const pm = pmSt ? Number(pmSt.state) : NaN;
      aqi = isFinite(aqi) ? Math.round(aqi) : pm25ToAqi(pm);
      if (!isFinite(aqi)) aqi = null;
      const co2St = st.co2_entity ? hass.states[st.co2_entity] : null;
      const co2V = co2St ? Number(co2St.state) : NaN;
      const col = pctColor(aqi);
      const hasAqi = aqi !== null;
      const marker = hasAqi ? clamp((aqi / 500) * 100, 0, 100) : 0;
      const pmSub = isFinite(pm) ? `<div class="ow-aq-sub"><span>PM2.5</span><b>${fmtNum(pm, " µg/m³")}</b></div>` : "";
      return `<div class="ow-aq" style="--aq-color:${col}">
        <div class="ow-aq-head">
          <span class="ow-aq-name">${st.name || "Air quality"}</span>
          <span class="ow-aq-status">${hasAqi ? aqiLabel(aqi) : "Unavailable"}</span>
        </div>
        ${hasAqi ? `<div class="ow-aq-top"><span class="ow-aq-value">${aqi}</span><span class="ow-aq-unit">AQI</span></div>
        <div class="ow-aq-bar" role="img" aria-label="AQI ${aqi}">
          ${AQI_SEGMENTS.map((w, i) => `<span class="ow-aq-seg" style="flex:${w};background:${AQI_COLORS[i]}"></span>`).join("")}
          <span class="ow-aq-marker" style="left:${marker}%"></span>
        </div>` : ""}
        ${pmSub}
        ${st.co2_entity && co2St ? this._renderCo2Spark(st.co2_entity, co2Color(co2V)) : ""}
      </div>`;
    }).join("");
    return panels ? `<div class="ow-aq-grid">${panels}</div>` : "";
  }

  _render() {
    if (!this._built || !this._hass) return;
    const hass = this._hass;
    const cfg = this._config;
    if (cfg.air_only) {
      const air = this._airHtml(hass);
      this._wrap.innerHTML = `<div class="ow">${air || `<div class="ow-empty">No air quality sensors available</div>`}</div>`;
      return;
    }
    const st = hass.states[cfg.entity];
    if (!st) {
      this._wrap.innerHTML = `<div class="ow-empty">Weather entity ${cfg.entity} not found</div>`;
      return;
    }
    const a = st.attributes || {};
    const cond = CONDITIONS[st.state] || { label: st.state || "Unknown", icon: "mdi:weather-cloudy" };
    const temp = a.temperature != null ? `${Math.round(Number(a.temperature) * 10) / 10}°` : "—";
    const tz = (hass.config && hass.config.time_zone) || undefined;

    const meta = [];
    if (a.humidity != null) meta.push(`💧 ${Math.round(a.humidity)}%`);
    if (a.wind_speed != null) meta.push(`🌬 ${Math.round(a.wind_speed)} ${a.wind_speed_unit || ""}`);
    if (a.pressure != null) meta.push(`⏲ ${Math.round(a.pressure)} ${a.pressure_unit || ""}`);
    if (a.uv_index != null) meta.push(`☀ UV ${a.uv_index}`);

    const dayCard = (d) => {
      if (!d) return "";
      const dt = new Date(d.datetime);
      const label = DAYS[dt.getDay()];
      const ci = CONDITIONS[d.condition] || { icon: "mdi:weather-cloudy" };
      return `<div class="ow-day">
        <div class="ow-day-name">${label}</div>
        <ha-icon class="ow-day-icon" icon="${ci.icon}"></ha-icon>
        <div class="ow-day-temp">${d.temperature != null ? Math.round(d.temperature) + "°" : "—"}</div>
        <div class="ow-day-low">${d.templow != null ? Math.round(d.templow) + "°" : ""}</div>
      </div>`;
    };
    const forecast = (this._forecast || []).slice(0, 7).map(dayCard).join("");

    const sun = hass.states[cfg.sun_entity];
    const sa = (sun && sun.attributes) || {};
    const sunrise = sa.next_rising ? new Date(sa.next_rising) : null;
    const sunset = sa.next_setting ? new Date(sa.next_setting) : null;
    const dawn = sa.next_dawn ? new Date(sa.next_dawn) : null;
    const goldStart = sunrise ? new Date(sunrise.getTime() - 45 * 60000) : null;
    const goldEnd = sunset ? new Date(sunset.getTime() + 45 * 60000) : null;

    const mp = moonPhase(new Date());

    const aqHtml = this._airHtml(hass);

    this._wrap.innerHTML = `
      <div class="ow-head" id="ow-head" role="button" tabindex="0" aria-label="Open weather details">
        <ha-icon class="ow-cond-icon" icon="${cond.icon}"></ha-icon>
        <div class="ow-now">
          <div class="ow-temp">${temp}</div>
          <div class="ow-desc">${cond.label}</div>
          <div class="ow-meta">${meta.map((m) => `<span>${m}</span>`).join("")}</div>
        </div>
      </div>
      ${cfg.show_forecast && forecast ? `<div class="ow-forecast">${forecast}</div>` : ""}
      ${aqHtml ? `<div class="ow-divider"></div><div class="ow-aq-grid">${aqHtml}</div>` : ""}
      <div class="ow-divider"></div>
      <div class="ow-grid">
        <div class="ow-chip">
          <ha-icon icon="${mp.icon}"></ha-icon>
          <div class="ow-chip-body">
            <div class="ow-chip-label">Moon phase</div>
            <div class="ow-chip-value">${mp.label}</div>
            <div class="ow-chip-sub">${mp.illum}% illuminated</div>
          </div>
        </div>
        <div class="ow-chip">
          <ha-icon icon="mdi:weather-sunset-up"></ha-icon>
          <div class="ow-chip-body">
            <div class="ow-chip-label">Sunrise · Golden hour</div>
            <div class="ow-chip-value">${ampm(sunrise, tz)}</div>
            <div class="ow-chip-sub">Golden: ${ampm(goldStart, tz)}–${ampm(sunrise, tz)}</div>
          </div>
        </div>
        <div class="ow-chip">
          <ha-icon icon="mdi:weather-sunset-down"></ha-icon>
          <div class="ow-chip-body">
            <div class="ow-chip-label">Sunset · Golden hour</div>
            <div class="ow-chip-value">${ampm(sunset, tz)}</div>
            <div class="ow-chip-sub">Golden: ${ampm(sunset, tz)}–${ampm(goldEnd, tz)}</div>
          </div>
        </div>
        <div class="ow-chip">
          <ha-icon icon="mdi:weather-sunset"></ha-icon>
          <div class="ow-chip-body">
            <div class="ow-chip-label">First light / dusk</div>
            <div class="ow-chip-value">${ampm(dawn, tz)}</div>
            <div class="ow-chip-sub">Dusk: ${ampm(sa.next_dusk ? new Date(sa.next_dusk) : null, tz)}</div>
          </div>
        </div>
      </div>
    `;
    const head = this._wrap.querySelector("#ow-head");
    if (head) {
      const open = () => {
        const ev = new CustomEvent("hass-more-info", { bubbles: true, composed: true, detail: { entityId: cfg.entity } });
        this.dispatchEvent(ev);
      };
      head.addEventListener("click", open);
      head.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") open(); });
    }
  }
}

customElements.define("outlined-weather-card", OutlinedWeatherCard);
window.customCards = window.customCards || [];
window.customCards.push({
  type: "outlined-weather-card",
  name: "Outlined Weather",
  description: "Interactive weather with forecast, per-room AQI/CO2, moon phase and sun times",
});
