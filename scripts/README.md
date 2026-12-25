# Scripts

Runtime helper scripts copied to `/config/scripts/`.

| Script | Purpose | External inputs |
|---|---|---|
| `alarmo_sensors.py` | Reads Alarmo's storage and emits enabled sensor entity IDs/types as JSON for the `command_line` sensor `sensor.alarmo_configured_sensors`. | `/config/.storage/alarmo.storage` (read-only). |
| `sync_tapo_time.py` | ONVIF `SetSystemDateAndTime` sync for Tapo cameras; fixes clock drift while keeping the camera's local timezone/DST. | `/config/secrets.yaml`, `/config/scripts/tapo_cameras.json`, network cameras. |

## Tapo camera inventory

`sync_tapo_time.py` no longer embeds camera IPs, credential keys, or a
timezone. Create `/config/scripts/tapo_cameras.json` from
`configuration/tapo_cameras.example.json`:

```json
{
  "timezone": "UTC",
  "cameras": [
    {"ip": "192.0.2.10", "user_secret": "camera_1_user", "pass_secret": "camera_1_pass"}
  ]
}
```

- `user_secret` / `pass_secret` are keys in `/config/secrets.yaml`.
- `timezone` is an IANA timezone name. The script falls back to
  `TAPO_CAMERA_TZ`, then `UTC`.
- Store the inventory with mode `0600`; never commit the populated file.
- The script reports missing/invalid inventory clearly and exits non-zero on
  camera sync failures.

`alarmo_sensors.py` is read-only and safe to run on demand; Home Assistant's
`command_line` sensor runs it every 30 seconds.
