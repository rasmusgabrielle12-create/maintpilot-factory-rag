"""历史存档：统一数据记录 + 归档状态 + 历史视图（不复制数据）。"""
import json
from datetime import datetime

from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.core.state import ALARM_TERMINAL, PROCESSING_RESULT_CN
from app.models import Alarm, Equipment, Investigation, ParamPoint, User, WorkOrder


def _now():
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def _archive_no(alarm_id: int) -> str:
    return f"ARC-{alarm_id:04d}"


def _user_name(db: Session, user_id):
    u = db.get(User, user_id) if user_id else None
    return u.name if u else None


def _result_cn(v, alarm_status=None):
    if alarm_status == "已确认误报":
        return "已确认误报"
    return PROCESSING_RESULT_CN.get(v, v or "已处理")


def _hypotheses(report: dict) -> list:
    if not report:
        return []
    return [h.get("hypothesis", "") for h in report.get("hypotheses", [])]


def _list_item(db: Session, a: Alarm, eq: Equipment, wo: WorkOrder, inv: Investigation) -> dict:
    report = json.loads(inv.report) if inv and inv.report else {}
    executor = wo.assignee if wo else _user_name(db, a.assigned_user)
    verifier = _user_name(db, wo.verifier_id) if wo else None
    return {
        "archive_no": _archive_no(a.id),
        "alarm_id": a.id,
        "equipment_code": eq.code if eq else None,
        "equipment_name": eq.name if eq else None,
        "device_type": eq.device_type if eq else None,
        "manufacturer": eq.manufacturer if eq else None,
        "equipment_model": eq.model if eq else None,
        "alarm_code": a.alarm_code,
        "alarm_name": a.alarm_name,
        "severity": a.severity,
        "started_at": a.started_at,
        "recovered_at": a.recovered_at or a.cleared_at,
        "investigation_id": a.investigation_id,
        "work_order_id": a.work_order_id,
        "ai_hypotheses": _hypotheses(report),
        "final_root_cause": a.final_root_cause,
        "actual_repair_action": a.actual_repair_action,
        "processing_result": _result_cn(a.processing_result, a.status),
        "work_order_created_at": wo.created_at if wo else None,
        "completed_at": a.closed_at or (wo.closed_at if wo else None),
        "executor": executor,
        "verifier": verifier,
        "approver": wo.approver if wo else None,
        "archived_at": a.archived_at,
        "archive_status": a.status,
        "result": _result_cn(a.processing_result, a.status),
    }


def list_archives(db: Session, filters: dict = None) -> list:
    filters = filters or {}
    q = db.query(Alarm).filter(Alarm.status.in_(ALARM_TERMINAL))
    if filters.get("search") or filters.get("equipment") or filters.get("device_type"):
        q = q.join(Equipment, Alarm.equipment_id == Equipment.id)
    if filters.get("search"):
        keyword = filters["search"]
        q = q.filter(or_(
            Equipment.name.contains(keyword), Equipment.code.contains(keyword),
            Alarm.alarm_code.contains(keyword), Alarm.alarm_name.contains(keyword),
            Alarm.final_root_cause.contains(keyword),
        ))
    if filters.get("equipment"):
        q = q.filter(
            (Equipment.name.contains(filters["equipment"]))
            | (Equipment.code.contains(filters["equipment"]))
        )
    if filters.get("alarm_code"):
        q = q.filter(Alarm.alarm_code.contains(filters["alarm_code"]))
    if filters.get("alarm_name"):
        q = q.filter(Alarm.alarm_name.contains(filters["alarm_name"]))
    if filters.get("root_cause"):
        q = q.filter(Alarm.final_root_cause.contains(filters["root_cause"]))
    if filters.get("severity"):
        q = q.filter(Alarm.severity == filters["severity"])
    if filters.get("device_type"):
        q = q.filter(Equipment.device_type == filters["device_type"])
    if filters.get("handler"):
        q = q.outerjoin(WorkOrder, Alarm.work_order_id == WorkOrder.id).filter(
            (WorkOrder.assignee == filters["handler"]) | (Alarm.assigned_user == filters["handler"]))
    if filters.get("result"):
        if filters["result"] == "已恢复正常":
            q = q.filter(Alarm.processing_result == "recovered")
        elif filters["result"] == "已确认误报":
            q = q.filter(Alarm.status == "已确认误报")
    if filters.get("from_date"):
        q = q.filter(Alarm.closed_at >= filters["from_date"])
    if filters.get("to_date"):
        q = q.filter(Alarm.closed_at <= filters["to_date"])

    alarms = q.order_by(Alarm.closed_at.desc(), Alarm.id.desc()).all()
    items = []
    for a in alarms:
        eq = db.get(Equipment, a.equipment_id)
        wo = db.get(WorkOrder, a.work_order_id) if a.work_order_id else None
        inv = db.get(Investigation, a.investigation_id) if a.investigation_id else None
        items.append(_list_item(db, a, eq, wo, inv))
    return items


def archive_count(db: Session) -> int:
    return db.query(Alarm).filter(Alarm.status.in_(ALARM_TERMINAL)).count()


def get_archive_detail(db: Session, alarm_id: int) -> dict:
    a = db.get(Alarm, alarm_id)
    if not a or a.status not in ALARM_TERMINAL:
        raise AppError("not_found", f"历史存档不存在: {alarm_id}", 404)

    eq = db.get(Equipment, a.equipment_id)
    wo = db.get(WorkOrder, a.work_order_id) if a.work_order_id else None
    inv = db.get(Investigation, a.investigation_id) if a.investigation_id else None
    report = json.loads(inv.report) if inv and inv.report else {}

    params = [
        {"ts": p.ts, "name": p.name, "value": p.value, "unit": p.unit,
         "quality": p.quality, "source": p.source}
        for p in db.query(ParamPoint)
        .filter(ParamPoint.equipment_id == a.equipment_id)
        .order_by(ParamPoint.ts.desc()).limit(50).all()
    ]

    logs = []
    if inv:
        logs.append({"at": inv.created_at, "action": "生成诊断报告", "user": "系统"})
    if wo:
        logs.append({"at": wo.created_at, "action": "创建维修工单草稿", "user": wo.confirmed_by or "工程师"})
        edits = json.loads(wo.human_edits or "[]")
        for e in edits:
            logs.append({"at": e.get("at"), "action": e.get("action") or "人工修改工单",
                         "user": e.get("user", "工程师")})
        if wo.approval_result and not any(e.get("type") == "approval" for e in edits):
            logs.append({"at": wo.closed_at or wo.actual_finish_at or wo.created_at,
                         "action": f"审批：{wo.approval_result}", "user": wo.approver or "主管"})
        if wo.actual_finish_at:
            logs.append({"at": wo.actual_finish_at, "action": "完成维修处理",
                         "user": wo.assignee or ""})
        if wo.verifier_id and wo.closed_at:
            logs.append({"at": wo.closed_at, "action": "验证通过并关闭工单",
                         "user": _user_name(db, wo.verifier_id) or ""})
    if a.archived_at:
        logs.append({"at": a.archived_at, "action": "归档", "user": "系统"})
    logs.sort(key=lambda x: x.get("at") or "")

    return {
        "archive_no": _archive_no(a.id),
        "alarm": {
            "id": a.id, "equipment_id": a.equipment_id, "alarm_code": a.alarm_code,
            "alarm_name": a.alarm_name, "severity": a.severity, "message": a.message,
            "started_at": a.started_at, "recovered_at": a.recovered_at or a.cleared_at,
            "status": a.status, "false_positive_reason": a.false_positive_reason,
        },
        "equipment": {
            "code": eq.code if eq else None, "name": eq.name if eq else None,
            "device_type": eq.device_type if eq else None,
            "manufacturer": eq.manufacturer if eq else None,
            "model": eq.model if eq else None, "location": eq.location if eq else None,
            "production_line": eq.production_line if eq else None,
        },
        "investigation": {
            "id": a.investigation_id, "created_at": inv.created_at if inv else None,
            "status": inv.status if inv else None, "report": report,
        },
        "work_order": {
            "id": a.work_order_id, "title": wo.title if wo else None,
            "created_at": wo.created_at if wo else None,
            "closed_at": wo.closed_at if wo else None,
            "actual_finish_at": wo.actual_finish_at if wo else None,
            "assignee": wo.assignee if wo else None,
            "executor_id": wo.executor_id if wo else None,
            "verifier_id": wo.verifier_id if wo else None,
            "verifier": _user_name(db, wo.verifier_id) if wo else None,
            "approver": wo.approver if wo else None,
            "approval_result": wo.approval_result if wo else None,
            "human_edits": json.loads(wo.human_edits or "[]") if wo else [],
            "execution_records": json.loads(wo.execution_records or "[]") if wo else [],
            "safety_checklist": json.loads(wo.safety_checklist or "{}") if wo else {},
            "post_repair_parameters": json.loads(wo.post_repair_parameters or "[]") if wo else [],
        },
        "disposal": {
            "final_root_cause": a.final_root_cause,
            "root_cause_confirmation": wo.root_cause_confirmation if wo else None,
            "actual_repair_action": a.actual_repair_action,
            "processing_result": _result_cn(a.processing_result, a.status),
            "observation_duration_minutes": wo.observation_duration_minutes if wo else None,
            "notes": wo.notes if wo else None,
            "archived_at": a.archived_at,
            "archive_version": a.archive_version,
        },
        "params": params,
        "logs": logs,
    }


def apply_correction(db: Session, alarm_id: int, correction: dict, user: str) -> dict:
    a = db.get(Alarm, alarm_id)
    if not a or a.status not in ALARM_TERMINAL:
        raise AppError("not_found", f"历史存档不存在: {alarm_id}", 404)

    wo = db.get(WorkOrder, a.work_order_id) if a.work_order_id else None
    original = {
        "final_root_cause": a.final_root_cause,
        "root_cause_confirmation": wo.root_cause_confirmation if wo else None,
        "actual_repair_action": a.actual_repair_action,
        "processing_result": a.processing_result,
    }
    requested = {
        k: v for k, v in correction.items()
        if k in original and v is not None and (not isinstance(v, str) or v.strip())
    }
    if not requested:
        raise AppError("incomplete", "请至少填写一项需要更正的内容")
    log = {
        "at": _now(), "user": user, "original": original,
        "reason": correction.get("reason", ""), "changes": requested,
    }
    for field in ("final_root_cause", "actual_repair_action", "processing_result"):
        if field in requested:
            setattr(a, field, requested[field])
    if wo:
        for field in ("final_root_cause", "root_cause_confirmation", "actual_repair_action", "processing_result"):
            if field in requested:
                setattr(wo, field, requested[field])
    a.archive_version = (a.archive_version or 0) + 1
    if wo:
        edits = json.loads(wo.human_edits or "[]")
        edits.append({"type": "archive_correction", **log})
        wo.human_edits = json.dumps(edits, ensure_ascii=False)
    db.commit()
    return {"archive_no": _archive_no(a.id), "archive_version": a.archive_version,
            "original": original, "applied": log["changes"]}
