# Configuration

Reference configuration files for the HA setup. Only the files listed below
are synced automatically; snippets, examples, and button-card templates are
maintained manually.

| File | Sync | Purpose |
|---|---|---|
| `helpers.yaml` | automatic | `input_boolean` helpers and vacation light `group` definitions used by automations. Merge into `/config/configuration.yaml`. |
| `templates.yaml` | automatic | Complete `template: !include` target: vacation schedule, room averages, occupancy/audio logic, Tesla distance sensors, power/energy aggregation, Thread mesh summary, AQI/CO2, and water leak aggregate sensor. |
| `mqtt.yaml` | automatic | TeslaMate MQTT sensors. |
| `scripts.yaml` | automatic | `thermostat_step` script. |
| `snippets.yaml` | manual | Supporting `default_config`, frontend resources, includes, command_line, HomeKit, shell_command, and rest_command snippets. Merge, do not overwrite. |
| `secrets.example.yaml` | manual | Required secret placeholders. Copy to `/config/secrets.yaml`; never commit the populated file. |
| `tapo_cameras.example.json` | manual | Shape of `/config/scripts/tapo_cameras.json`: `timezone` plus camera entries naming `ip`, `user_secret`, and `pass_secret` keys from `secrets.yaml`. |
| `tapo_cameras.json` | not committed | Private runtime inventory; mode `0600`; replace example addresses and secret keys. |

## Template and helper notes

- Home/approach coordinates are sanitized to `zone.home`; replace the approach
  template with a pin if you need a more precise driveway point.
- Water leak support uses all `binary_sensor` entities with
  `attributes.device_class == "moisture"`, not hard-coded entity IDs.
- Vacation schedule role lights resolve through `group.vacation_*` with
  fallbacks; keep the group names if you edit the schedule.
- `tapo_cameras.json` keys map to entries in `secrets.yaml`; credentials are
  read from there and never placed on the command line. `timezone` is an IANA
  timezone name; the runtime falls back to `TAPO_CAMERA_TZ` or `UTC`.

## Merge order

1. Add `configuration/snippets.yaml` keys and `configuration/helpers.yaml`
   (`input_boolean` + `group`) to `/config/configuration.yaml`.
2. Copy `templates.yaml`, `mqtt.yaml`, and `scripts.yaml` as include targets.
3. Copy `scripts/*.py` to `/config/scripts/`.
4. Create `/config/secrets.yaml` from `secrets.example.yaml` and create
   `/config/scripts/tapo_cameras.json` from the example.
5. Run Home Assistant **Developer Tools → YAML → Check configuration**.
