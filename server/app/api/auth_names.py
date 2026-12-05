from typing import List

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, select

from ..auth_admin import require_admin
from ..auth_station import require_reader
from ..db import get_session
from ..models import AuthName

router = APIRouter(prefix="/api/auth-names", tags=["auth-names"])


class OperatorName(BaseModel):
    name: str


def _name(value: str) -> str:
    """What is stored: the name without the spaces around it."""
    name = value.strip()
    if not name:
        raise HTTPException(422, "Operator name is required")
    return name


def _commit(session: Session) -> None:
    # AuthName.name is unique. The constraint decides, not a lookup before the
    # insert, so two admins adding the same name at once get one row and one
    # clear refusal.
    try:
        session.commit()
    except IntegrityError as exc:
        session.rollback()
        raise HTTPException(409, "Operator already exists") from exc


@router.get("", response_model=List[AuthName], dependencies=[Depends(require_reader)])
def list_auth(session: Session = Depends(get_session)) -> List[AuthName]:
    return session.exec(select(AuthName).order_by(AuthName.name)).all()


@router.post("", response_model=AuthName, dependencies=[Depends(require_admin)])
def create_auth(body: OperatorName, session: Session = Depends(get_session)) -> AuthName:
    a = AuthName(name=_name(body.name))
    session.add(a)
    _commit(session)
    session.refresh(a)
    return a


@router.patch("/{auth_id}", response_model=AuthName, dependencies=[Depends(require_admin)])
def rename_auth(auth_id: int, body: OperatorName, session: Session = Depends(get_session)) -> AuthName:
    """Fixes the spelling. Prints already made keep the name they were made with."""
    a = session.get(AuthName, auth_id)
    if not a:
        raise HTTPException(404, "Auth name not found")
    a.name = _name(body.name)
    session.add(a)
    _commit(session)
    session.refresh(a)
    return a


@router.delete("/{auth_id}", dependencies=[Depends(require_admin)])
def delete_auth(auth_id: int, session: Session = Depends(get_session)) -> dict:
    a = session.get(AuthName, auth_id)
    if not a:
        raise HTTPException(404, "Auth name not found")
    session.delete(a)
    session.commit()
    return {"deleted": auth_id}
