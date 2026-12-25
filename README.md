# Veda

Reusable Home Assistant cards, sanitized dashboard snapshots, automations,
helpers, scripts, and tests extracted from the reusable parts of the
[ryanliu6/nexus](https://github.com/ryanliu6/nexus) Home Assistant runtime.

## Nexus setup

- **Runtime:** Home Assistant OS in a HAVM macOS VM on the Mac mini
  (`services/homeassistant/README.md` in the Nexus repo).
- **Management:** launchd LaunchAgent `com.nexus.havm`; reverse-proxied by
  Traefik at `ha.<NEXUS_DOMAIN>`; monitored by Uptime Kuma via HAVM's health
  endpoint.
- **Config location:** `${NEXUS_DATA_DIRECTORY}/Config/homeassistant`; dashboards
  live in `.storage/lovelace.dashboard_*`, cards in `www/community/...`.
- **Backups:** `services/homeassistant/sync-backups.sh` pulls HA `.tar` backups
  into `${NEXUS_DATA_DIRECTORY}/Config/homeassistant/backups/`; Backrest
  includes them in daily local and R2 plans.

This repo is the reference/source copy of the reusable pieces. It is not
two-way synced; `tools/sync-from-ha.py` refreshes sanitized snapshots from Home
Assistant and can commit/push the current branch. Copy cards into
`www/community/...` and register them in **Settings → Dashboards → Resources**
(see `dashboards/resources.yaml`).

## Layout

```
cards/
  README.md                        card inventory and resource wiring
  outlined/                        outlined energy and weather cards
  thread-mesh/                     interactive Thread mesh card
  non-thread-devices/              auto-discovered non-Thread device grid
  origami-vacuum/                  Dreame vacuum dashboard card
  button-card/                     moon and sunlight templates
dashboards/
  README.md                        dashboard/view map
  home.yaml, security.yaml, energy.yaml, system-monitoring.yaml, vacuum.yaml
  resources.yaml                   resource entries required by the dashboards
automations/
  README.md                        automation behavior and safety notes
  automations.yaml                 sanitized automation config
configuration/
  README.md                        helper/template/script configuration notes
  helpers.yaml                     input_boolean helpers and vacation light groups
  snippets.yaml                    includes, frontend, HomeKit, command_line, rest
  templates.yaml                   template sensors used by dashboards/automations
  mqtt.yaml                        TeslaMate MQTT sensor definitions
  scripts.yaml                     thermostat_step script
  tapo_cameras.example.json        private camera inventory template
  secrets.example.yaml             required secret keys with placeholders
scripts/
  README.md                        runtime helper scripts
  alarmo_sensors.py                exposes Alarmo's enabled sensor list
  sync_tapo_time.py                ONVIF Tapo clock sync (external inventory)
tests/
  README.md                        test coverage and commands
  test_sync_from_ha.py             sync, sanitization, and snapshot tests
tools/
  sync-from-ha.py                  SSH sync + sanitization + optional Git commit/push
CREDITS.md
pyproject.toml
```

## Automated sanitized sync

`tools/sync-from-ha.py` reads only allowed Home Assistant sources over SSH
(`HA_HOST`, default `ha`), applies sanitization, checks privacy guardrails, and
writes changed files. By default it commits and pushes the current branch; it
refuses to run on a dirty worktree and refuses to write if the privacy guard
finds personal entities, coordinate literals, emails, non-example IPs,
non-placeholder notify targets, or IANA timezones.

```bash
# Preview changes without writing (non-zero when changes exist)
uv run --with pyyaml --no-project python tools/sync-from-ha.py --check

# Write files without committing
uv run --with pyyaml --no-project python tools/sync-from-ha.py --write-only

# Commit locally without pushing
uv run --with pyyaml --no-project python tools/sync-from-ha.py --no-push

# Default: sanitize, commit, and push to origin
uv run --with pyyaml --no-project python tools/sync-from-ha.py
```

Site-specific text replacements and forbidden literals live outside the repo
in `~/.config/veda-sync/sanitize.yaml` (shape shown in the script docstring:
`replacements` and `forbidden_literals`). Never commit that file.

The sync covers dashboards/resources, whitelisted card JS, automations,
templates, MQTT/scripts helpers, `scripts/*.py`, and
`configuration/helpers.yaml`. Static reference files (`configuration/snippets.yaml`,
`configuration/secrets.example.yaml`, `configuration/tapo_cameras.example.json`,
button-card templates, README/CREDITS) are intentionally maintained manually.

## Dashboard map

| Dashboard file | HA dashboard | Views |
|---|---|---|
| `dashboards/home.yaml` | Home | `overview`, `rooms`, `home-3d`, `climate`, `vacation`, plus room subviews |
| `dashboards/security.yaml` | Security | `map`, `camera`, `alarm` |
| `dashboards/energy.yaml` | Energy | `energy`, `batteries` |
| `dashboards/system-monitoring.yaml` | System (`system-monitoring`) | `mesh`, `non-thread-devices`, `havm` |
| `dashboards/vacuum.yaml` | Vacuum | `first-floor`, `second-floor` |

All views are designed for a 14" laptop, a 27" monitor, and 6–7" phones.
The sanitized Security `map` view keeps the Tesla trip/battery/status cards and
map card but removes the person tiles and personal device trackers.

See `dashboards/README.md` for view details and `cards/README.md` for card
dependencies.

## Automations and supporting configuration

1. Copy `cards/*` assets to `/config/www/community/...` and register the URLs in
   `dashboards/resources.yaml`.
2. Copy `scripts/*.py` to `/config/scripts/`.
3. Copy `configuration/tapo_cameras.example.json` to
   `/config/scripts/tapo_cameras.json` (mode `0600`) and fill in cameras/secret
   keys/timezone. Values are `user_secret`/`pass_secret` names from
   `secrets.yaml`, never literal credentials.
4. Merge `configuration/helpers.yaml` (`input_boolean` + `group`) and the keys
   in `configuration/snippets.yaml` into `/config/configuration.yaml`.
   `configuration/templates.yaml`, `mqtt.yaml`, and `scripts.yaml` are
   complete `!include` targets.
5. Copy `configuration/secrets.example.yaml` to `/config/secrets.yaml` and
   replace the placeholders. Never commit the populated file.
6. Merge `automations/automations.yaml` into `/config/automations.yaml`, then
   run **Developer Tools → YAML → Check configuration** and restart.
7. Replace sanitized placeholders after importing:
   - `notify.mobile_app_phone_1`, `_phone_2`, `_phone_3` → your mobile app notify
     services.
   - `event.master_bedroom_button_button_2` → your button event entity.
   - Low-battery digest excludes battery sensors whose `entity_id` contains
     `phone`; adjust the filter if your phone entities are named differently.
   - Tesla approach/garage templates default to `zone.home`; replace with your
     driveway/approach point if needed.
   - Tesla gate-line trigger thresholds in `automations/automations.yaml` are
     sanitized to `0.0` (`below`/`above`); replace them with your gate latitude.
   - `scripts/sync_tapo_time.py` reads `/config/scripts/tapo_cameras.json`;
     see `configuration/tapo_cameras.example.json`.
   - `!secret alarm_auto_disarm_pin` and `!secret discord_webhook_url` must be
     populated in `/config/secrets.yaml`.

See `automations/README.md`, `configuration/README.md`, and
`scripts/README.md` for behavior and safety details.

## Sanitization

Not included: `.storage`, secrets, tokens, `.env`, recorder database,
camera/map images, HomeSlice house geometry or floor-plan assets, exact home
coordinates or addresses, personal phone/notify targets and names, personal
presence entities/phone trackers, actual LAN IPs or camera credentials, and
person tiles.

Sanitized substitutions in the committed copies:

- Personal mobile-app notification targets → `notify.mobile_app_phone_1/2/3`.
- A personal button entity/name → generic bedroom button automation.
- Person and device-tracker dashboard entries → removed while preserving view
  layout; Security map view is retained with Tesla-only entities.
- Home/driveway coordinates in templates → `zone.home` lookup.
- Driveway gate latitude in automations → `0.0` placeholders.
- Camera inventory/timezone → `scripts/tapo_cameras.example.json` placeholders;
  runtime script reads the external JSON inventory.
- Required secrets → `configuration/secrets.example.yaml` placeholders.
- Timezone references → `the configured local timezone`.

## Tests and checks

```bash
# Unit and snapshot tests
uv run --with pyyaml --with pytest --no-project pytest

# Lint tools and tests
uv run --with ruff --no-project ruff check tools tests

# Preview sync drift against the HA host (requires SSH access to `ha`)
uv run --with pyyaml --no-project python tools/sync-from-ha.py --check
```

CI runs pytest and ruff on pushes to `main` and pull requests.
