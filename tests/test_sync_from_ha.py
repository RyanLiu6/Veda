"""Tests for Veda's sanitized Home Assistant sync and privacy guardrails."""

from __future__ import annotations

import importlib.util
import json
import sys
from pathlib import Path
from typing import Any

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[1]


def load_sync_module():
    spec = importlib.util.spec_from_file_location(
        "veda_sync_from_ha", ROOT / "tools" / "sync-from-ha.py"
    )
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


sync = load_sync_module()


def test_dashboard_scrubs_people_but_keeps_map_view():
    config: dict[str, Any] = {
        "views": [
            {
                "path": "overview",
                "badges": [
                    {"entity": "person.alice"},
                    {"entity": "sensor.home"},
                ],
                "cards": [
                    {"type": "tile", "entity": "person.alice"},
                    {"type": "tile", "entity": "sensor.temperature"},
                    {
                        "type": "horizontal-stack",
                        "cards": [
                            {"type": "tile", "entity": "device_tracker.phone_a"},
                            {"type": "tile", "entity": "sensor.tesla_trip"},
                        ],
                    },
                ],
            },
            {
                "path": "map",
                "title": "Map",
                "cards": [
                    {
                        "type": "map",
                        "entities": [
                            {"entity": "device_tracker.phone_a"},
                            {"entity": "sensor.tesla_trip"},
                        ],
                    },
                    {"type": "tile", "entity": "sensor.tesla_battery_level"},
                ],
            },
        ]
    }
    sensitive: set[str] = set()
    out = sync.sanitize_dashboard("dashboard_security", config, sensitive)
    serialized = json.dumps(out)
    assert [view["path"] for view in out["views"]] == ["overview", "map"]
    assert "person." not in serialized
    assert "device_tracker." not in serialized
    assert "sensor.tesla_trip" in serialized
    assert "sensor.tesla_battery_level" in serialized
    assert out["views"][0]["badges"] == [{"entity": "sensor.home"}]
    assert {"person.alice", "device_tracker.phone_a"} <= sensitive


def test_automations_sanitize_notify_timezone_coordinates_and_personal_names():
    raw = """- id: sample
  alias: "Alice's Button — Sample"
  description: Climbs at the red-dot line at 12.345678, -98.765432 in Europe/Berlin timezone.
  triggers:
  - trigger: numeric_state
    entity_id: sensor.latitude
    below: 12.345678
  - trigger: numeric_state
    entity_id: sensor.latitude
    above: 12.345678
  actions:
  - action: notify.mobile_app_alice_phone
  - action: notify.mobile_app_bob_phone
"""
    sensitive = {"12.345678", "-98.765432"}
    out = sync.sanitize_automations(
        raw,
        {
            "Alice's Button": "Bedroom Button",
            "Alice": "Bedroom",
        },
        sensitive,
    )
    assert "notify.mobile_app_phone_1" in out
    assert "notify.mobile_app_phone_2" in out
    assert "mobile_app_alice_phone" not in out
    assert "12.345678" not in out
    assert "-98.765432" not in out
    assert "below: 0.0" in out
    assert "above: 0.0" in out
    assert "Europe/Berlin" not in out
    assert "the configured approach gate line" in out
    assert "red-dot" not in out
    assert "Alice" not in out


def test_templates_replace_literal_coordinates_with_zone_home():
    raw = (
        "# example\n"
        "- sensor:\n"
        '    - name: "Distance"\n'
        "      state: >\n"
        "        {{ (distance(12.345678, -98.765432, "
        "states('sensor.lat') | float, states('sensor.lon') | float) * 1000) | round(0) }}\n"
    )
    sensitive: set[str] = set()
    out = sync.sanitize_templates(raw, {}, sensitive)
    assert "12.345678" not in out
    assert "-98.765432" not in out
    assert "state_attr('zone.home', 'latitude')" in out
    assert "state_attr('zone.home', 'longitude')" in out
    assert {"12.345678", "-98.765432"} <= sensitive


def test_camera_script_requires_external_inventory():
    ok = (
        'SECRETS_PATH = "/config/secrets.yaml"\n'
        'CAMERAS_PATH = "/config/scripts/tapo_cameras.json"\n'
        'DEFAULT_TIMEZONE = "UTC"\n'
    )
    out = sync.sanitize_camera_script(ok, {}, set())
    assert "tapo_cameras.json" in out
    with pytest.raises(ValueError):
        sync.sanitize_camera_script('CAMERAS = [("192.0.2.10", "u", "p")]\n', {}, set())
    with pytest.raises(ValueError):
        sync.sanitize_camera_script('CAMERAS_PATH = "/tmp/other.json"\n', {}, set())


def test_helpers_include_input_booleans_and_groups_only():
    raw = """default_config:
frontend:
input_boolean:
  vacation_mode:
    name: Vacation Mode
group:
  vacation_lights:
    name: Vacation Lights
    entities:
    - light.one
"""
    out = sync.sanitize_helpers(raw)
    parsed = yaml.safe_load(out)
    assert set(parsed) == {"input_boolean", "group"}
    assert parsed["group"]["vacation_lights"]["entities"] == ["light.one"]


def test_privacy_guard_reports_private_content_but_allows_documentation_ips():
    outputs = {
        "bad.yaml": (
            "person.alice device_tracker.phone_a 8.8.8.8 user@example.com "
            "Europe/Berlin notify.mobile_app_alice distance(1.23, 4.56) secret-value"
        ),
        "good.yaml": "example 192.0.2.10 notify.mobile_app_phone_1",
    }
    problems = sync.privacy_guard(outputs, ["secret-value"])
    joined = "\n".join(problems)
    for label in (
        "person entity",
        "personal device tracker",
        "non-documentation IPv4 address",
        "email address",
        "IANA timezone",
        "non-placeholder mobile_app notify target",
        "literal distance coordinates",
        "sanitized source literal",
    ):
        assert label in joined
    assert not any("good.yaml" in problem for problem in problems)


def test_resources_strip_runtime_type_field():
    raw = json.dumps(
        {
            "data": {
                "items": [
                    {"id": "one", "url": "/local/one.js?v=1", "type": "module"},
                    {"url": "/missing-id.js"},
                ]
            }
        }
    )
    parsed = yaml.safe_load(sync.sanitize_resources(raw))
    assert parsed == [{"url": "/local/one.js?v=1", "id": "one"}]


def _load_yaml(relative: str) -> Any:
    return yaml.load(
        (ROOT / relative).read_text(encoding="utf-8"),
        Loader=sync.HaLoader,
    )


def test_committed_dashboard_snapshots_have_expected_views_and_cards():
    expected = {
        "dashboards/home.yaml": {"overview", "rooms", "home-3d", "climate", "vacation"},
        "dashboards/security.yaml": {"map", "camera", "alarm"},
        "dashboards/energy.yaml": {"energy", "batteries"},
        "dashboards/system-monitoring.yaml": {
            "mesh",
            "non-thread-devices",
            "havm",
        },
        "dashboards/vacuum.yaml": {"first-floor", "second-floor"},
    }
    for path, required in expected.items():
        config = _load_yaml(path)
        views = {view["path"] for view in config["views"]}
        assert required <= views, f"{path} missing views: {required - views}"
        text = (ROOT / path).read_text(encoding="utf-8")
        assert "person." not in text
        assert "device_tracker." not in text


def test_committed_configuration_parses_and_has_no_private_literals():
    for path in (
        "automations/automations.yaml",
        "configuration/helpers.yaml",
        "configuration/mqtt.yaml",
        "configuration/scripts.yaml",
        "configuration/templates.yaml",
        "dashboards/resources.yaml",
    ):
        parsed = _load_yaml(path)
        assert parsed is not None, path

    automations = _load_yaml("automations/automations.yaml")
    assert {a["id"] for a in automations} >= {
        "safety_water_leak_alert",
        "security_garage_door_auto_open_tesla",
        "security_garage_door_auto_close_tesla_departure",
        "vacation_mode_execute_schedule",
    }
    helpers = _load_yaml("configuration/helpers.yaml")
    assert "input_boolean" in helpers
    assert "vacation_lights" in helpers["group"]

    example = json.loads(
        (ROOT / "configuration/tapo_cameras.example.json").read_text(encoding="utf-8")
    )
    assert example["cameras"]
    compile(
        (ROOT / "scripts/sync_tapo_time.py").read_text(encoding="utf-8"),
        "sync_tapo_time.py",
        "exec",
    )
    compile(
        (ROOT / "scripts/alarmo_sensors.py").read_text(encoding="utf-8"),
        "alarmo_sensors.py",
        "exec",
    )

    snapshot_paths = (
        "automations/automations.yaml",
        "configuration/helpers.yaml",
        "configuration/templates.yaml",
        "dashboards/energy.yaml",
        "dashboards/home.yaml",
        "dashboards/security.yaml",
        "dashboards/system-monitoring.yaml",
        "dashboards/vacuum.yaml",
        "scripts/sync_tapo_time.py",
    )
    snapshot_text = "\n".join(
        (ROOT / path).read_text(encoding="utf-8") for path in snapshot_paths
    )
    assert "below: 0.0" in snapshot_text
    assert "above: 0.0" in snapshot_text
    assert "the configured approach gate line" in snapshot_text
    assert "notify.mobile_app_phone_" in snapshot_text
    assert sync.privacy_guard(
        {path: (ROOT / path).read_text(encoding="utf-8") for path in snapshot_paths},
        [],
    ) == []


def test_resources_cover_custom_cards_used_by_dashboards():
    resources = _load_yaml("dashboards/resources.yaml")
    urls = [item["url"] for item in resources]
    assert all("bubble-card" not in url for url in urls)
    assert all("lovelace-navbar-card" not in url for url in urls)
    assert all("origami-notifications" not in url for url in urls)
    assert sum("webrtc-camera.js" in url for url in urls) <= 1
    for required in (
        "auto-entities.js",
        "button-card.js",
        "origami-weather.js",
        "origami-vacuum-card.js",
        "outlined-energy-card.js",
        "outlined-weather-card.js",
        "thread-mesh-card.js",
        "non-thread-devices-card.js",
    ):
        assert any(required in url for url in urls), required
