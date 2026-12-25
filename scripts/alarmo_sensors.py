#!/usr/bin/env python3
"""Expose Alarmo's configured sensor list to Home Assistant templates.

The Alarm dashboard used to hardcode entity IDs, so renames and newly added
sensors never appeared. This script reads Alarmo's own storage and emits the
enabled sensor list; the command_line sensor in configuration.yaml turns that
into `sensor.alarmo_configured_sensors`.
"""

import json
from pathlib import Path

STORAGE = Path("/config/.storage/alarmo.storage")


def main() -> None:
    try:
        payload = json.loads(STORAGE.read_text())
        configured = payload.get("data", {}).get("sensors", [])
    except (OSError, ValueError):
        configured = []

    sensors = []
    for sensor in configured:
        entity_id = sensor.get("entity_id")
        if not entity_id or not sensor.get("enabled", True):
            continue
        sensors.append(
            {
                "entity_id": entity_id,
                "type": sensor.get("type", "other"),
            }
        )

    sensors.sort(key=lambda item: (item["type"], item["entity_id"]))
    print(json.dumps({"count": len(sensors), "sensors": sensors}))


if __name__ == "__main__":
    main()
