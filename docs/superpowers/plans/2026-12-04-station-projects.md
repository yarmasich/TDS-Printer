# Station Projects Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A station can be limited to chosen projects; with none chosen it keeps seeing all.

**Architecture:** `StationProject` link table; `app/station_scope.py` answers "which projects may this station use" (`None` = all) and guards a discipline or label; station-reachable endpoints call it. Admin form gets a Projects multi-select.

**Tech Stack:** FastAPI + SQLModel + Alembic (SQLite), Vue 3 + PrimeVue.

**Spec:** `docs/superpowers/specs/2026-12-04-station-projects-design.md`

## Global Constraints
- No rows for a station = all projects; existing stations unchanged by the migration.
- Out-of-scope discipline/label answers 404 (same text as a missing one).
- Admin tokens and legacy no-station installs are never limited.

## Review Focus
- Deleting a project a station is limited to must not silently widen that station to all projects → refused with 409 naming the station.
- A cart item queued before the station was limited → not printed, per-item error; other items still print.
- Search with a `project_id` of another project → empty, not an error leak.
- A leg discipline's linked trunk discipline is in the same project (link rule), so search through legs stays in scope.
- Direct function callers (tests calling `list_disciplines(session=s)`) get no station → unlimited.

---

### Task 1: Model, migration, station API
**Files:** `server/app/models.py`, `server/alembic/versions/<new>_station_projects.py`, `server/app/api/stations.py`, `server/app/api/projects.py` (delete_project guard), `server/tests/test_station_projects.py`, `server/tests/test_stations.py` (dto keys).
**Interfaces:** `StationProject(station_id, project_id)`; station DTO gains `projects: [{id, name}]`; create/patch accept `project_ids: list[int]` (unknown id → 422).
- [ ] Tests: create with `project_ids`, DTO lists names; patch to `[]` clears; unknown project 422; deleting a project still assigned → 409; migration up/down keeps stations.
- [ ] Implement; run tests.

### Task 2: Enforcement
**Files:** `server/app/station_scope.py`, `server/app/api/projects.py`, `server/app/api/labels.py`, `server/app/api/cart.py`, `server/app/api/print.py`, tests in `server/tests/test_station_projects.py`.
**Interfaces:** `project_scope(db, station) -> set[int] | None`; `require_discipline(db, station, discipline_id) -> None` and `require_label(db, station, label) -> None` raise 404.
- [ ] Tests: limited station sees only its projects/halls/disciplines; search/by-bundle/bundles/count/preview/cart add/direct print refuse other projects; unlimited station and admin see all; pre-queued foreign cart item gets an error while the in-scope item prints.
- [ ] Implement; full server suite green.

### Task 3: Admin UI
**Files:** `frontend/src/components/admin/StationsSection.vue`, `frontend/src/api/types.ts`.
- [ ] Projects MultiSelect (empty = "All projects") in create/edit; card shows "Projects: All" or names.
- [ ] `npm test`, `npm run build`, screenshot.
