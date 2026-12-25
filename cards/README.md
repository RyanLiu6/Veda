# Cards

Custom cards tracked in Veda. Copy a card directory to
`/config/www/community/<name>/` and add its resource entry to
`dashboards/resources.yaml` (or the HA Resources UI).

| Directory | Custom card type | Resource URL | Notes |
|---|---|---|---|
| `thread-mesh/thread-mesh-card.js` | `custom:thread-mesh-card` | `/local/community/thread-mesh/thread-mesh-card.js` | Draggable Thread mesh; persists layout per HA user in frontend user data with localStorage fallback. Discovers role entities via `_thread_routing_role`. |
| `non-thread-devices/non-thread-devices-card.js` | `custom:non-thread-devices-card` | `/local/community/non-thread-devices/non-thread-devices-card.js` | Auto-discovers non-Thread smart-home entities by domain/area and renders native tiles. |
| `outlined/outlined-energy-card.js` | `custom:outlined-energy-card` | `/local/community/outlined/outlined-energy-card.js` | Hourly stacked usage chart with per-hour hover/tap breakdown and weekly share bars; uses recorder statistics. |
| `outlined/outlined-weather-card.js` | `custom:outlined-weather-card` | `/local/community/outlined/outlined-weather-card.js` | Interactive current conditions, forecast, AQI, CO2, moon, and sun times; tapping opens more-info. |
| `origami-vacuum/origami-vacuum-card.js` | `custom:origami-vacuum-card` | `/local/community/origami-vacuum/origami-vacuum-card.js` | Dreame/GoVac robot vacuum status card with animated cleaning scene; upstream-inspired, see `CREDITS.md`. |
| `button-card/moon.yaml`, `sunlight.yaml` | `custom:button-card` templates | `button-card.js` (external) | Reusable button-card YAML templates for moon phase and sunlight details. |

External dependencies (not vendored): `origami-weather`,
`lovelace-auto-entities`, `button-card`, `uix`, Homeslice integration/card,
and the Tasshack Dreame Vacuum integration/frontend. Keep resource versions
aligned with the files installed under `/config/www/community/`.

The card source files are plain browser modules; no build step is required.
Reusable card code is MIT-licensed with Veda. See `CREDITS.md` for upstream
attribution and `tests/test_sync_from_ha.py` for snapshot checks.
