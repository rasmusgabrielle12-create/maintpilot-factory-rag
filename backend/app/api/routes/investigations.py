"""调查报告相关路由。"""
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.api.deps import get_db
from app.core.errors import AppError
from app.models import Investigation
from app.schemas.schemas import ConfirmRequest, InvestigationOut
from app.services.workorder import create_draft_from_investigation

router = APIRouter(prefix="/investigations", tags=["investigations"])


@router.get("/{inv_id}", response_model=InvestigationOut)
def get_investigation(inv_id: int, db: Session = Depends(get_db)):
    inv = db.get(Investigation, inv_id)
    if not inv:
        raise AppError("not_found", f"调查报告不存在: {inv_id}", 404)
    return InvestigationOut(
        id=inv.id, alarm_id=inv.alarm_id, report=inv.report,
        status=inv.status, confidence=inv.confidence,
        version=inv.version, created_at=inv.created_at,
    )


@router.post("/{inv_id}/confirm", status_code=201)
def confirm_investigation(inv_id: int, body: ConfirmRequest = None, db: Session = Depends(get_db)):
    """人工确认后生成工单草稿（不直接创建正式工单）。"""
    body = body or ConfirmRequest()
    wo = create_draft_from_investigation(db, inv_id, confirmed_by=body.confirmed_by)
    return {
        "work_order_id": wo.id,
        "title": wo.title,
        "priority": wo.priority,
        "status": wo.status,
    }
