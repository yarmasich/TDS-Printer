"""Which projects a station may work on.

A station with no ``StationProject`` rows may use every project; so may an
admin token and a legacy install with no stations (both arrive as ``None``).
Anything outside a limited station's projects answers 404, exactly like a
missing row, so another project's names never leak to that station.
"""
from __future__ import annotations

from typing import Optional

from fastapi import HTTPException
from sqlmodel import Session, select

from .models import DataHall, Discipline, Label, Station, StationProject


def project_scope(db: Session, station: object) -> Optional[set[int]]:
    """The station's project ids, or None for "every project". Anything that is
    not a Station (admin, no stations yet, a direct function call) is unlimited."""
    if not isinstance(station, Station):
        return None
    ids = set(db.exec(select(StationProject.project_id).where(StationProject.station_id == station.id)).all())
    return ids or None


def discipline_project(db: Session, discipline_id: Optional[int]) -> Optional[int]:
    if discipline_id is None:
        return None
    return db.exec(select(DataHall.project_id).join(Discipline, Discipline.data_hall_id == DataHall.id)
                   .where(Discipline.id == discipline_id)).first()


def require_discipline(db: Session, station: object, discipline_id: int) -> None:
    scope = project_scope(db, station)
    if scope is not None and discipline_project(db, discipline_id) not in scope:
        raise HTTPException(404, "Discipline not found")


def label_in_scope(db: Session, scope: Optional[set[int]], label: Optional[Label]) -> bool:
    return scope is None or (label is not None and discipline_project(db, label.discipline_id) in scope)


def require_label(db: Session, station: object, label: Optional[Label]) -> None:
    if not label_in_scope(db, project_scope(db, station), label):
        raise HTTPException(404, "Label not found")
