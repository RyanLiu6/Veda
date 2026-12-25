# Dashboards

YAML snapshots of the home dashboards, intended for **storage-mode**
dashboards. Import/restore into `.storage/lovelace.dashboard_*` or use them as
reference layouts. `resources.yaml` lists the resource URLs the layouts expect.

| File | Dashboard title / URL | Views |
|---|---|---|
| `home.yaml` | Home `/dashboard-home` | `overview`, `rooms`, `home-3d`, `climate`, `vacation`, and room subviews (`room-living-u`, `room-office`, `room-master-bedroom`, `room-gaming-room`, `room-living-g`, `room-entrance`, `room-guest-washroom`, `room-garage`, `room-guest-bedroom-g`) |
| `security.yaml` | Security `/dashboard-security` | `map` (Map + Tesla), `camera` (Cameras), `alarm` (Alarm, locks, sensors) |
| `energy.yaml` | Energy `/dashboard-energy` | `energy`, `batteries` (batteries + smart plugs) |
| `system-monitoring.yaml` | System `/system-monitoring` | `mesh` (Thread Mesh), `non-thread-devices`, `havm` (HAVM System Monitoring) |
| `vacuum.yaml` | Vacuum `/vacuum` | `first-floor`, `second-floor` (Er Qiao) |

## Layout and responsive notes

- Section/grid layouts are tuned for 14" laptop, 27" monitor, and 6–7" phones.
- The Room cards use `picture` area cards and conditional screen media queries
  (2 columns on desktop, 1 column on mobile).
- The Security Map view uses conditional desktop/mobile map cards with
  `auto_fit` and aspect ratios; person tiles and personal `device_tracker`
  entities are stripped by the Veda sanitizer while preserving the Tesla map
  card and Tesla battery/status tiles.
- The Home `home-3d` tab uses `custom:homeslice-card` with `house: home`; the
  house geometry lives on the HA host, not in this repo.
- `overview` links to the Security Alarm tab; room subviews link back to the
  Rooms tab.

## Required custom cards and integrations

See `cards/README.md` and `resources.yaml` for custom cards. External
integrations referenced by the dashboards include Homeslice, Tasshack Dreame
Vacuum, UI-X/theme resources, and the Alarmo panel. The retained WebRTC
resource entry is registered by the WebRTC Camera component even though no
dashboard card references it directly.

## Sanitization

The sync removes `person.*` and `device_tracker.*` entries, cards, badges, and
map entities. It keeps generic signed-in user badges only if they are not
person entities. The Security `map` view is intentionally retained; older
versions dropped the entire view. Coordinates, addresses, and personal names
are not committed.
