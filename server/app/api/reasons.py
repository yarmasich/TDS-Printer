from typing import List

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, select

from ..auth_admin import require_admin
from ..auth_station import require_reader
from ..db import get_session
from ..models import Reason

router = APIRouter(prefix="/api/reasons", tags=["reasons"])


class ReasonCreate(BaseModel):
    text: str
    sort_order: int = 0


class ReasonRename(BaseModel):
    text: str


def _text(value: str) -> str:
    """What is stored: the reason without the spaces around it."""
    text = value.strip()
    if not text:
        raise HTTPException(422, "Reason text is required")
    return text


def _commit(session: Session) -> None:
    # Reason.text is unique. The constraint decides, not a lookup before the
    # insert, so two admins adding the same reason at once get one row and
    # one clear refusal.
    try:
        session.commit()
    except IntegrityError as exc:
        session.rollback()
        raise HTTPException(409, "Reason already exists") from exc


@router.get("", response_model=List[Reason], dependencies=[Depends(require_reader)])
def list_reasons(session: Session = Depends(get_session)) -> List[Reason]:
    return session.exec(select(Reason).order_by(Reason.sort_order, Reason.text)).all()


@router.post("", response_model=Reason, dependencies=[Depends(require_admin)])
def create_reason(body: ReasonCreate, session: Session = Depends(get_session)) -> Reason:
    r = Reason(text=_text(body.text), sort_order=body.sort_order)
    session.add(r)
    _commit(session)
    session.refresh(r)
    return r


@router.patch("/{reason_id}", response_model=Reason, dependencies=[Depends(require_admin)])
def rename_reason(reason_id: int, body: ReasonRename, session: Session = Depends(get_session)) -> Reason:
    """Fixes the wording. Prints already made keep the text they were made with."""
    r = session.get(Reason, reason_id)
    if not r:
        raise HTTPException(404, "Reason not found")
    r.text = _text(body.text)
    session.add(r)
    _commit(session)
    session.refresh(r)
    return r


@router.delete("/{reason_id}", dependencies=[Depends(require_admin)])
def delete_reason(reason_id: int, session: Session = Depends(get_session)) -> dict:
    r = session.get(Reason, reason_id)
    if not r:
        raise HTTPException(404, "Reason not found")
    session.delete(r)
    session.commit()
    return {"deleted": reason_id}
