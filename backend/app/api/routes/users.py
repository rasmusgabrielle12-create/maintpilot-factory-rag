"""用户路由（人员选择器）。"""
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.api.deps import get_db
from app.models import User
from app.schemas.schemas import UserOut

router = APIRouter(prefix="/users", tags=["users"])


@router.get("", response_model=list[UserOut])
def list_users(site: str = None, can_execute: int = None, can_verify: int = None,
               db: Session = Depends(get_db)):
    q = db.query(User)
    if site:
        q = q.filter(User.site == site)
    if can_execute is not None:
        q = q.filter(User.can_execute == can_execute)
    if can_verify is not None:
        q = q.filter(User.can_verify == can_verify)
    return q.order_by(User.id).all()
