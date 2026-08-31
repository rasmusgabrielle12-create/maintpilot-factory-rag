"""维修工单路由（当前工单 + 完成归档）。"""
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, get_db
from app.core.errors import AppError
from app.core.state import WO_CURRENT, WO_TERMINAL
from app.models import User, WorkOrder
from app.schemas.schemas import (
    WorkOrderApprove, WorkOrderComplete, WorkOrderEdit, WorkOrderOut,
    WorkOrderExecutionSubmit, WorkOrderStatusUpdate, WorkOrderSubmit,
    WorkOrderVerification,
)
from app.services import workorder as wo_svc

router = APIRouter(prefix="/work-orders", tags=["work_orders"])

VALID_STATUS = set(WO_CURRENT) | set(WO_TERMINAL)


def _to_out(w: WorkOrder) -> WorkOrderOut:
    return WorkOrderOut(
        id=w.id, equipment_id=w.equipment_id, alarm_id=w.alarm_id,
        investigation_id=w.investigation_id, title=w.title,
        description=w.description, hypothesis=w.hypothesis, plan=w.plan,
        priority=w.priority, status=w.status, assignee=w.assignee,
        executor_id=w.executor_id, verifier_id=w.verifier_id,
        collaborators=w.collaborators, planned_at=w.planned_finish_at,
        tools=w.tools, spare_parts=w.spare_parts, approver=w.approver,
        approval_result=w.approval_result, ai_suggestion=w.ai_suggestion,
        human_edits=w.human_edits, verification=w.verification,
        processing_result=w.processing_result, notes=w.notes,
        observation_duration_minutes=w.observation_duration_minutes,
        closed_at=w.closed_at, final_root_cause=w.final_root_cause,
        root_cause_confirmation=w.root_cause_confirmation,
        actual_repair_action=w.actual_repair_action,
        safety_checklist=w.safety_checklist,
        created_at=w.created_at, confirmed_by=w.confirmed_by, submitted_by=w.confirmed_by,
        equipment_name=w.equipment.name if w.equipment else None,
    )


@router.get("", response_model=list[WorkOrderOut])
def list_work_orders(scope: str = "current", db: Session = Depends(get_db)):
    q = db.query(WorkOrder)
    if scope == "current":
        q = q.filter(WorkOrder.status.in_(WO_CURRENT))
    return [_to_out(w) for w in q.order_by(WorkOrder.id.desc()).all()]


@router.patch("/{work_order_id}", response_model=WorkOrderOut)
def edit_work_order(
    work_order_id: int, body: WorkOrderEdit,
    db: Session = Depends(get_db), actor: User = Depends(get_current_user),
):
    return _to_out(wo_svc.edit_draft(
        db, work_order_id, body.model_dump(exclude_none=True), actor=actor,
    ))


@router.post("/{work_order_id}/submit", response_model=WorkOrderOut)
def submit_work_order(
    work_order_id: int, body: WorkOrderSubmit = None,
    db: Session = Depends(get_db), actor: User = Depends(get_current_user),
):
    body = body or WorkOrderSubmit()
    return _to_out(wo_svc.submit_for_approval(db, work_order_id, actor=actor))


@router.post("/{work_order_id}/approve", response_model=WorkOrderOut)
def approve_work_order(
    work_order_id: int, body: WorkOrderApprove,
    db: Session = Depends(get_db), actor: User = Depends(get_current_user),
):
    return _to_out(wo_svc.approve(
        db, work_order_id, body.approval_result, actor=actor,
        comment=body.comment, transfer_to=body.transfer_to,
        transfer_user_id=body.transfer_user_id, defer_until=body.defer_until,
    ))


@router.patch("/{work_order_id}/status", response_model=WorkOrderOut)
def update_work_order_status(
    work_order_id: int, body: WorkOrderStatusUpdate,
    db: Session = Depends(get_db), actor: User = Depends(get_current_user),
):
    if body.status not in VALID_STATUS:
        raise AppError("invalid_status", f"非法状态: {body.status}，可选 {sorted(VALID_STATUS)}")
    return _to_out(wo_svc.update_status(db, work_order_id, body.status, actor=actor))


@router.post("/{work_order_id}/complete")
def complete_work_order(
    work_order_id: int, body: WorkOrderComplete,
    db: Session = Depends(get_db), actor: User = Depends(get_current_user),
):
    return wo_svc.complete_work_order(db, work_order_id, body, actor=actor)


@router.post("/{work_order_id}/submit-verification", response_model=WorkOrderOut)
def submit_verification(
    work_order_id: int, body: WorkOrderExecutionSubmit,
    db: Session = Depends(get_db), actor: User = Depends(get_current_user),
):
    """执行工程师完成现场自检并提交主管验收。"""
    return _to_out(wo_svc.submit_verification(db, work_order_id, body, actor=actor))


@router.post("/{work_order_id}/verify")
def verify_work_order(
    work_order_id: int, body: WorkOrderVerification,
    db: Session = Depends(get_db), actor: User = Depends(get_current_user),
):
    """设备主管验收通过关闭，或退回工程师继续处理。"""
    return wo_svc.verify_submitted_work_order(db, work_order_id, body, actor=actor)
