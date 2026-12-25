#!/usr/bin/env python3
"""Sync sanitized Home Assistant configuration from the HA host into Veda.

The script reads only explicitly allowed files from Home Assistant over SSH,
sanitizes personal/location data, validates privacy guardrails, and optionally
commits and pushes the result to the current Git branch.

Site-specific replacements (personal names, labels, etc.) belong in a private
map file outside this repository, default:
    ~/.config/veda-sync/sanitize.yaml

Example:
    replacements:
      "Personal Name's Button": "Bedroom Button"
      personal_entity_id: generic_entity_id
    forbidden_literals:
      - "Personal Name"

Usage:
    uv run --with pyyaml --no-project python tools/sync-from-ha.py --dry-run
    uv run --with pyyaml --no-project python tools/sync-from-ha.py --write-only
    uv run --with pyyaml --no-project python tools/sync-from-ha.py --no-push
    uv run --with pyyaml --no-project python tools/sync-from-ha.py
"""

from __future__ import annotations

import argparse
import copy
import ipaddress
import json
import os
import re
import shlex
import subprocess
import sys
from pathlib import Path
from typing import Any

try:
    import yaml
except ModuleNotFoundError:
    sys.exit(
        "PyYAML is required. Run with: "
        "uv run --with pyyaml --no-project python tools/sync-from-ha.py"
    )

HA_ROOT = "/mnt/data/supervisor/homeassistant"
DEFAULT_HA_HOST = os.environ.get("HA_HOST", "ha")
DEFAULT_MAP_PATH = Path.home() / ".config" / "veda-sync" / "sanitize.yaml"

DASHBOARDS = {
    "dashboard_home": "dashboards/home.yaml",
    "dashboard_security": "dashboards/security.yaml",
    "dashboard_energy": "dashboards/energy.yaml",
    "dashboard_thread_mesh": "dashboards/system-monitoring.yaml",
    "dashboard_vacuum": "dashboards/vacuum.yaml",
}

CARDS = {
    "www/community/thread-mesh/thread-mesh-card.js": (
        "cards/thread-mesh/thread-mesh-card.js"
    ),
    "www/community/non-thread-devices/non-thread-devices-card.js": (
        "cards/non-thread-devices/non-thread-devices-card.js"
    ),
    "www/community/outlined/outlined-weather-card.js": (
        "cards/outlined/outlined-weather-card.js"
    ),
    "www/community/outlined/outlined-energy-card.js": (
        "cards/outlined/outlined-energy-card.js"
    ),
    "www/community/origami-vacuum/origami-vacuum-card.js": (
        "cards/origami-vacuum/origami-vacuum-card.js"
    ),
}

RAW_FILES = {
    "mqtt.yaml": "configuration/mqtt.yaml",
    "scripts.yaml": "configuration/scripts.yaml",
    "templates.yaml": "configuration/templates.yaml",
    "automations.yaml": "automations/automations.yaml",
    "scripts/alarmo_sensors.py": "scripts/alarmo_sensors.py",
    "scripts/sync_tapo_time.py": "scripts/sync_tapo_time.py",
}

YAML_DUMP_KWARGS = {
    "allow_unicode": True,
    "default_flow_style": False,
    "sort_keys": False,
    "width": 10**9,
}

ALLOWED_IPS = [
    ipaddress.ip_network("0.0.0.0/32"),
    ipaddress.ip_network("127.0.0.0/8"),
    ipaddress.ip_network("192.0.2.0/24"),
    ipaddress.ip_network("198.51.100.0/24"),
    ipaddress.ip_network("203.0.113.0/24"),
]

IPV4_RE = re.compile(r"(?<![\w.])(?:\d{1,3}\.){3}\d{1,3}(?![\w.])")
EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
PERSON_ENTITY_RE = re.compile(r"\bperson\.[A-Za-z0-9_]+\b")
DEVICE_TRACKER_RE = re.compile(r"\bdevice_tracker\.[A-Za-z0-9_]+\b")
COORD_DISTANCE_RE = re.compile(
    r"distance\(\s*-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?"
)
NON_PLACEHOLDER_NOTIFY_RE = re.compile(
    r"notify\.mobile_app_(?!phone_\d+\b)[A-Za-z0-9_]+"
)
TIMEZONE_RE = re.compile(
    r"\b(?:America|Europe|Asia|Australia|Africa|Pacific)/[A-Za-z0-9_+-]+"
)


class HaLoader(yaml.SafeLoader):
    """SafeLoader that accepts Home Assistant's YAML custom tags."""


def _ha_tag_constructor(tag: str):
    def construct(loader: yaml.SafeLoader, node: yaml.Node) -> str:
        return f"<{tag}:{loader.construct_scalar(node)}>"

    return construct


for _tag in (
    "!secret",
    "!include",
    "!include_dir_merge_named",
    "!include_dir_list",
    "!include_dir_named",
    "!include_dir_merge_list",
):
    HaLoader.add_constructor(_tag, _ha_tag_constructor(_tag))


def run_ssh(ha_host: str, remote_path: str) -> str:
    """Read a UTF-8 file from the Home Assistant host."""
    command = f"cat {shlex.quote(remote_path)}"
    result = subprocess.run(
        ["ssh", ha_host, command],
        check=False,
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    if result.returncode != 0:
        detail = result.stderr.strip() or "ssh failed"
        raise RuntimeError(f"Could not read {remote_path}: {detail}")
    return result.stdout


def load_map(path: Path) -> tuple[dict[str, str], list[str]]:
    """Load optional site-specific sanitization replacements."""
    if not path.exists():
        print(f"warning: sanitize map not found at {path}; using generic rules only")
        return {}, []
    data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    if not isinstance(data, dict):
        raise ValueError(f"Sanitize map must be a mapping: {path}")
    replacements = data.get("replacements") or {}
    forbidden = data.get("forbidden_literals") or []
    if not isinstance(replacements, dict) or not all(
        isinstance(key, str) and isinstance(value, str)
        for key, value in replacements.items()
    ):
        raise ValueError("Sanitize map 'replacements' must map strings to strings")
    if not isinstance(forbidden, list) or not all(
        isinstance(item, str) for item in forbidden
    ):
        raise ValueError("Sanitize map 'forbidden_literals' must be a list of strings")
    return dict(replacements), list(forbidden)


def apply_replacements(text: str, replacements: dict[str, str]) -> str:
    """Apply private text replacements longest-first."""
    for old in sorted(replacements, key=len, reverse=True):
        text = text.replace(old, replacements[old])
    return text


def sanitize_automations(
    raw: str,
    replacements: dict[str, str],
    sensitive: set[str],
) -> str:
    """Sanitize Home Assistant automations while preserving their behavior."""
    text = apply_replacements(raw, replacements)
    for old in replacements:
        sensitive.add(old)

    # Mobile app notification services -> deterministic generic placeholders.
    service_map: dict[str, str] = {}

    def replace_notify(match: re.Match[str]) -> str:
        service = match.group(0)
        sensitive.add(service)
        if service not in service_map:
            service_map[service] = f"notify.mobile_app_phone_{len(service_map) + 1}"
        return service_map[service]

    text = re.sub(r"notify\.mobile_app_[A-Za-z0-9_]+", replace_notify, text)

    # Collapse a personal device-exclusion filter to the generic phone filter.
    device_filter = re.compile(
        r"(?:''[^']+''|'[^']+')\s+not\s+in\s+s\.entity_id"
        r"(?:\s+and\s+(?:''[^']+''|'[^']+')\s+not\s+in\s+s\.entity_id)*"
    )
    text = device_filter.sub("''phone'' not in s.entity_id", text)

    # Never publish an IANA timezone reference.
    def replace_tz(match: re.Match[str]) -> str:
        sensitive.add(match.group(0))
        return "the configured local timezone"

    text = re.sub(
        r"(?:America|Europe|Asia|Australia|Africa|Pacific)/[A-Za-z0-9_+-]+"
        r"(?:\s+timezone)?",
        replace_tz,
        text,
    )

    # Replace the private driveway gate line with a documented placeholder.
    gate_coords = re.search(
        r"the red-dot line at (?P<lat>-?\d+(?:\.\d+)?),\s*"
        r"(?P<lon>-?\d+(?:\.\d+)?)",
        text,
    )
    if gate_coords:
        sensitive.update(gate_coords.groups())
    text = re.sub(
        r"the red-dot line at -?\d+(?:\.\d+)?,\s*-?\d+(?:\.\d+)?",
        "the configured approach gate line",
        text,
    )
    text = re.sub(r"red-dot (gate )?line", "approach gate line", text)
    for literal in sorted(sensitive):
        if re.fullmatch(r"-?\d+\.\d+", literal):
            text = text.replace(literal, "0.0")

    return (
        "# Sanitized copy of the Nexus Home Assistant automations.\n"
        "# Notification targets, personal names, secrets, and gate coordinates are\n"
        "# placeholders; see README.\n"
        + text
    )


def sanitize_templates(
    raw: str,
    replacements: dict[str, str],
    sensitive: set[str],
) -> str:
    """Remove literal home coordinates from template sensor expressions."""
    text = apply_replacements(raw, replacements)

    coord_re = re.compile(
        r"(?m)^(?P<indent>[ \t]*)\{\{ \(distance\("
        r"(?P<lat>-?\d+(?:\.\d+)?),\s*(?P<lon>-?\d+(?:\.\d+)?),\s*"
        r"(?P<rest>[^\n]*)$"
    )

    def replace_coord(match: re.Match[str]) -> str:
        indent = match.group("indent")
        sensitive.update((match.group("lat"), match.group("lon")))
        lines = [
            f"{indent}{{# Replace zone.home with your approach pin if you use one. #}}",
            f"{indent}{{% set approach_lat = state_attr('zone.home', 'latitude') | float %}}",
            f"{indent}{{% set approach_lon = state_attr('zone.home', 'longitude') | float %}}",
            f"{indent}{{{{ (distance(approach_lat, approach_lon, {match.group('rest')}",
        ]
        return "\n".join(lines)

    text = coord_re.sub(replace_coord, text)
    return (
        "# Template sensors used by the Nexus dashboards and automations.\n"
        "# Home coordinates are intentionally omitted; approach distance uses zone.home.\n"
        + text
    )


def sanitize_camera_script(
    raw: str,
    replacements: dict[str, str],
    sensitive: set[str],
) -> str:
    """Validate the camera clock script that reads its inventory from JSON."""
    text = apply_replacements(raw, replacements)
    if 'CAMERAS_PATH = "/config/scripts/tapo_cameras.json"' not in text:
        raise ValueError(
            'sync_tapo_time.py: expected CAMERAS_PATH='
            '"/config/scripts/tapo_cameras.json"'
        )
    if re.search(r"(?m)^CAMERAS\s*=\s*\[", text):
        raise ValueError("sync_tapo_time.py: embedded camera inventory is not allowed")
    return (
        "# Sanitized copy of the Nexus Tapo ONVIF clock sync script.\n"
        "# Camera addresses and secret keys live in /config/scripts/tapo_cameras.json;\n"
        "# see configuration/tapo_cameras.example.json and README.\n"
        + text
    )


def _scrub_dashboard_entities(
    node: Any,
    sensitive: set[str],
) -> Any:
    """Recursively remove person and device_tracker references."""
    private_prefixes = ("person.", "device_tracker.")

    def is_private(value: Any) -> bool:
        return isinstance(value, str) and value.startswith(private_prefixes)

    if isinstance(node, dict):
        if is_private(node.get("entity")):
            sensitive.add(node["entity"])
            return None
        result: dict[str, Any] = {}
        for key, value in node.items():
            if key == "cards" and isinstance(value, list):
                cards = []
                for card in value:
                    cleaned = _scrub_dashboard_entities(card, sensitive)
                    if cleaned is not None:
                        cards.append(cleaned)
                result[key] = cards
            elif key == "entities" and isinstance(value, list):
                entities = []
                for item in value:
                    if is_private(item):
                        sensitive.add(item)
                        continue
                    cleaned = _scrub_dashboard_entities(item, sensitive)
                    if cleaned is not None:
                        entities.append(cleaned)
                result[key] = entities
            else:
                cleaned = _scrub_dashboard_entities(value, sensitive)
                if cleaned is not None:
                    result[key] = cleaned
        return result
    if isinstance(node, list):
        items = []
        for item in node:
            if is_private(item):
                sensitive.add(item)
                continue
            cleaned = _scrub_dashboard_entities(item, sensitive)
            if cleaned is not None:
                items.append(cleaned)
        return items
    return node


def sanitize_dashboard(
    name: str,
    config: dict[str, Any],
    sensitive: set[str],
) -> dict[str, Any]:
    """Keep dashboard views but remove personal presence entities/trackers."""
    result: dict[str, Any] = copy.deepcopy(config)
    scrubbed = _scrub_dashboard_entities(result, sensitive)
    if not isinstance(scrubbed, dict):
        raise ValueError(f"{name}: dashboard config is not a mapping")
    return scrubbed


def sanitize_helpers(raw_configuration: str) -> str:
    """Generate configuration/helpers.yaml from helpers used by automations."""
    config = yaml.load(raw_configuration, Loader=HaLoader) or {}
    result: dict[str, Any] = {}
    for key in ("input_boolean", "group"):
        value = config.get(key)
        if not isinstance(value, dict):
            raise ValueError(f"configuration.yaml has no {key} mapping")
        result[key] = value
    body = yaml.safe_dump(result, **YAML_DUMP_KWARGS)
    return (
        "# Helper entities used by automations/automations.yaml.\n"
        "# Merge into /config/configuration.yaml (or replace this with a package).\n"
        + body
    )


def sanitize_resources(raw: str) -> str:
    """Write dashboard resources without the runtime 'type' field."""
    payload = json.loads(raw)
    items = payload.get("data", {}).get("items", [])
    resources = [
        {"url": item["url"], "id": item["id"]}
        for item in items
        if isinstance(item, dict) and "url" in item and "id" in item
    ]
    return yaml.safe_dump(resources, **YAML_DUMP_KWARGS)


def collect_outputs(
    ha_host: str,
    replacements: dict[str, str],
    forbidden_literals: list[str],
) -> tuple[dict[str, str], list[str]]:
    """Read and sanitize the whitelisted HA sources."""
    outputs: dict[str, str] = {}
    sensitive: set[str] = set(forbidden_literals)
    sensitive.update(replacements)

    for remote_dashboard, repo_path in DASHBOARDS.items():
        raw = run_ssh(ha_host, f"{HA_ROOT}/.storage/lovelace.{remote_dashboard}")
        payload = json.loads(raw)
        config = payload.get("data", {}).get("config")
        if not isinstance(config, dict):
            raise ValueError(f"{remote_dashboard}: missing data.config")
        sanitized = sanitize_dashboard(remote_dashboard, config, sensitive)
        outputs[repo_path] = yaml.safe_dump(sanitized, **YAML_DUMP_KWARGS)

    resources_raw = run_ssh(ha_host, f"{HA_ROOT}/.storage/lovelace_resources")
    outputs["dashboards/resources.yaml"] = sanitize_resources(resources_raw)

    for remote_path, repo_path in CARDS.items():
        outputs[repo_path] = run_ssh(ha_host, f"{HA_ROOT}/{remote_path}")

    for remote_path, repo_path in RAW_FILES.items():
        raw = run_ssh(ha_host, f"{HA_ROOT}/{remote_path}")
        if remote_path == "automations.yaml":
            outputs[repo_path] = sanitize_automations(
                raw, replacements, sensitive
            )
        elif remote_path == "templates.yaml":
            outputs[repo_path] = sanitize_templates(raw, replacements, sensitive)
        elif remote_path == "scripts/sync_tapo_time.py":
            outputs[repo_path] = sanitize_camera_script(
                raw, replacements, sensitive
            )
        else:
            outputs[repo_path] = raw

    configuration_raw = run_ssh(ha_host, f"{HA_ROOT}/configuration.yaml")
    outputs["configuration/helpers.yaml"] = sanitize_helpers(configuration_raw)

    return outputs, sorted(sensitive)


def is_allowed_ip(value: str) -> bool:
    try:
        address = ipaddress.ip_address(value)
    except ValueError:
        return True
    return any(address in network for network in ALLOWED_IPS)


def privacy_guard(
    outputs: dict[str, str],
    sensitive: list[str],
) -> list[str]:
    """Return privacy violations found in generated output."""
    problems: list[str] = []
    values = [value for value in sensitive if value]
    for repo_path, text in sorted(outputs.items()):
        for value in values:
            if value in text:
                problems.append(f"{repo_path}: contains a sanitized source literal")

        patterns = [
            ("person entity", PERSON_ENTITY_RE),
            ("personal device tracker", DEVICE_TRACKER_RE),
            ("literal distance coordinates", COORD_DISTANCE_RE),
            ("email address", EMAIL_RE),
            ("non-documentation IPv4 address", IPV4_RE),
            ("non-placeholder mobile_app notify target", NON_PLACEHOLDER_NOTIFY_RE),
            ("IANA timezone", TIMEZONE_RE),
        ]
        for label, pattern in patterns:
            for match in pattern.finditer(text):
                if label == "non-documentation IPv4 address" and is_allowed_ip(
                    match.group(0)
                ):
                    continue
                problems.append(f"{repo_path}: contains {label}")
    return problems


def git(repo: Path, *args: str, check: bool = True) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["git", "-C", str(repo), *args],
        check=check,
        text=True,
        capture_output=True,
    )


def ensure_clean_repo(repo: Path) -> None:
    result = git(repo, "status", "--porcelain")
    if result.stdout.strip():
        changed = ", ".join(
            line[3:] for line in result.stdout.splitlines()[:5]
        )
        raise RuntimeError(
            "Veda worktree is not clean; commit/stash changes first "
            f"({changed}{'…' if len(result.stdout.splitlines()) > 5 else ''})"
        )


def write_outputs(repo: Path, outputs: dict[str, str]) -> list[str]:
    changed: list[str] = []
    for repo_path, text in sorted(outputs.items()):
        path = repo / repo_path
        old = path.read_text(encoding="utf-8") if path.exists() else None
        if old != text:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding="utf-8")
            changed.append(repo_path)
    return changed


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ha-host", default=DEFAULT_HA_HOST)
    parser.add_argument(
        "--repo",
        type=Path,
        default=Path(__file__).resolve().parent.parent,
    )
    parser.add_argument("--map", type=Path, default=DEFAULT_MAP_PATH)
    parser.add_argument(
        "--dry-run",
        "--check",
        dest="check",
        action="store_true",
        help="report changed files without writing; exit 1 when changes exist",
    )
    parser.add_argument(
        "--write-only",
        action="store_true",
        help="write changed files without committing or pushing",
    )
    parser.add_argument(
        "--no-push",
        action="store_true",
        help="commit locally but do not push",
    )
    parser.add_argument(
        "--message",
        default="chore: sync sanitized Home Assistant configuration",
    )
    args = parser.parse_args()

    repo = args.repo.resolve()
    if not (repo / ".git").exists():
        print(f"error: Veda repository not found at {repo}", file=sys.stderr)
        return 1
    if args.write_only and args.check:
        print("error: --write-only and --check are mutually exclusive", file=sys.stderr)
        return 1
    if not args.check and not args.write_only:
        try:
            ensure_clean_repo(repo)
        except RuntimeError as exc:
            print(f"error: {exc}", file=sys.stderr)
            return 1

    try:
        replacements, forbidden = load_map(args.map)
        outputs, sensitive = collect_outputs(args.ha_host, replacements, forbidden)
    except (RuntimeError, ValueError, KeyError, json.JSONDecodeError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1

    problems = privacy_guard(outputs, sensitive)
    if problems:
        for problem in problems:
            print(f"privacy guard: {problem}", file=sys.stderr)
        print("error: refusing to write/commit sanitized output", file=sys.stderr)
        return 1

    changed = [
        path
        for path, text in sorted(outputs.items())
        if not (repo / path).exists()
        or (repo / path).read_text(encoding="utf-8") != text
    ]
    if not changed:
        print("up to date; no changes")
        return 0

    print(f"changed files ({len(changed)}):")
    for path in changed:
        print(f"  {path}")

    if args.check:
        return 1

    written = write_outputs(repo, outputs)
    if not written:
        print("up to date; no changes")
        return 0

    if args.write_only:
        print("written; skipped git commit/push (--write-only)")
        return 0

    git(repo, "add", "--", *written)
    status = git(repo, "diff", "--cached", "--quiet", check=False)
    if status.returncode == 0:
        print("no staged changes")
        return 0
    git(repo, "commit", "-m", args.message)
    print(f"committed {len(written)} files")

    if args.no_push:
        print("push skipped (--no-push)")
        return 0

    push = git(repo, "push", "origin", "HEAD", check=False)
    if push.returncode != 0:
        print(push.stderr.strip() or "git push failed", file=sys.stderr)
        print(
            "error: commit created locally, but push failed; "
            "resolve remote/branch state and push manually",
            file=sys.stderr,
        )
        return 1
    print("pushed to origin")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
