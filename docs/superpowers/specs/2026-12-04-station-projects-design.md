# Stations limited to projects

## Intent
A station login today sees every project; it is limited only by its allowed
printers. The user wants two kinds of station: one that can do everything, and
one that works only on its project(s) and does not see the others.

## Approaches
- **Project list on the station, enforced by the server (chosen).** Empty list
  = all projects; existing stations stay as they are.
- Hide other projects in the UI only: trivially bypassed by calling the API.
- Limit by hall or discipline: finer than asked for.

## Design
- New link table station ↔ project (migration; no rows = all projects).
- Station create/edit takes `project_ids`; the station card shows
  "Projects: XAI" or "Projects: All".
- Every station-reachable read or write that names a project, hall,
  discipline or label checks the station's projects: project/hall/discipline
  lists are filtered; label search, bundles, count, preview, cart add and
  print refuse labels outside them (404, so other projects stay invisible).
- Admin tokens, integrations (FloorHub), reasons and RFID names are unchanged.

## Non-goals
No per-hall or per-discipline limits; no change to printer permissions.
