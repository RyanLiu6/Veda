# Tests

Tests cover the sanitized sync tool, privacy guardrails, and committed
snapshots. They run offline; `sync-from-ha.py --check` is the only command that
needs SSH access to the HA host.

```bash
uv run --with pyyaml --with pytest --no-project pytest
uv run --with ruff --no-project ruff check tools tests
```

Coverage:

- Dashboard scrubbing removes person badges/tiles and `device_tracker`
  entities while keeping the Security map view and Tesla entities.
- Automation sanitization maps notify targets, removes timezone/replacement
  literals, and replaces gate coordinates with documented placeholders.
- Template sanitization replaces literal coordinates with `zone.home`.
- Camera script validation requires external JSON inventory and rejects
  embedded camera lists.
- Helpers include both `input_boolean` and `group` mappings.
- Privacy guard catches person/device-tracker entities, non-example IPs, IANA
  timezones, private notify targets, emails, distance coordinates, and
  sanitized source literals while allowing documentation IPs.
- Committed snapshots parse, contain expected dashboard views/automations,
  compile the shipped scripts, and retain required resource entries.
