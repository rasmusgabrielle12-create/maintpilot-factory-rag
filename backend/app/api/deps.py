"""公共依赖：数据库与当前操作账号。"""
from fastapi import Depends, Header
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.db import get_db
from app.models import User


def get_current_user(
    x_user_id: int = Header(None, alias="X-User-Id"),
    db: Session = Depends(get_db),
) -> User:
    if x_user_id is None:
        raise AppError("unauthorized", "请先选择当前操作账号", 401)
    user = db.get(User, x_user_id)
    if not user:
        raise AppError("unauthorized", f"当前账号不存在: {x_user_id}", 401)
    return user

__all__ = ["get_db", "get_current_user"]
