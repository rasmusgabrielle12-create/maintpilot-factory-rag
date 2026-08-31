"""历史存档路由（只读为主，支持申请更正）。"""
from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.api.deps import get_db
from app.services import archive as archive_svc

router = APIRouter(prefix="/archives", tags=["archives"])


class ArchiveCorrection(BaseModel):
    user: str = "工程师"
    final_root_cause: str = None
    root_cause_confirmation: str = None
    actual_repair_action: str = None
    processing_result: str = None
    reason: str = ""


@router.get("")
def list_archives(
    search: str = None,
    equipment: str = None, alarm_code: str = None, alarm_name: str = None,
    root_cause: str = None, handler: str = None, device_type: str = None,
    severity: str = None, result: str = None, from_date: str = None,
    to_date: str = None, page: int = None, page_size: int = None,
    db: Session = Depends(get_db),
):
    filters = {k: v for k, v in {
        "search": search,
        "equipment": equipment, "alarm_code": alarm_code, "alarm_name": alarm_name,
        "root_cause": root_cause, "handler": handler, "device_type": device_type,
        "severity": severity, "result": result, "from_date": from_date, "to_date": to_date,
    }.items() if v}
    items = archive_svc.list_archives(db, filters)
    total = len(items)
    # 未传分页参数时保留旧 API 行为；历史存档页会显式请求分页。
    if page is None and page_size is None:
        return {"total": total, "items": items}
    safe_size = min(max(page_size or 8, 1), 50)
    total_pages = max(1, (total + safe_size - 1) // safe_size)
    safe_page = min(max(page or 1, 1), total_pages)
    start = (safe_page - 1) * safe_size
    return {
        "total": total,
        "page": safe_page,
        "page_size": safe_size,
        "total_pages": total_pages,
        "items": items[start:start + safe_size],
    }


@router.get("/count")
def get_archive_count(db: Session = Depends(get_db)):
    return {"count": archive_svc.archive_count(db)}


@router.get("/{archive_id}")
def get_archive(archive_id: int, db: Session = Depends(get_db)):
    return archive_svc.get_archive_detail(db, archive_id)


@router.post("/{archive_id}/correct")
def correct_archive(archive_id: int, body: ArchiveCorrection, db: Session = Depends(get_db)):
    return archive_svc.apply_correction(db, archive_id, body.model_dump(exclude_none=True), body.user)
