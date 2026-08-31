"""报警相关路由（当前待处理报警 + 调查 + 恢复 + 误报归档）。"""
import json
import queue
import threading
import time
from datetime import datetime

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.api.deps import get_db
from app.core.errors import AppError
from app.core.state import ALARM_CURRENT, ALARM_INVESTIGATING, ALARM_PENDING_CONFIRM
from app.models import Alarm, Equipment, Investigation
from app.schemas.schemas import AlarmCreate, AlarmOut, AlarmSimulate, FalsePositiveRequest
from app.services import diagnose as diagnose_svc
from app.services import workorder as wo_svc
from app.services.collect import collect_context
from app.services.simulate import scenarios_for_device_type, trigger
from app.services.telemetry import record_recovery_snapshot

router = APIRouter(prefix="/alarms", tags=["alarms"])
_investigation_guard = threading.Lock()
_active_investigations: set[int] = set()


def _now():
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def _to_out(a: Alarm) -> AlarmOut:
    return AlarmOut(
        id=a.id, equipment_id=a.equipment_id, alarm_code=a.alarm_code,
        alarm_name=a.alarm_name, severity=a.severity, message=a.message,
        started_at=a.started_at, cleared_at=a.cleared_at, status=a.status,
        investigation_id=a.investigation_id, work_order_id=a.work_order_id,
        equipment_model=a.equipment_model,
        equipment_code=a.equipment.code if a.equipment else None,
        equipment_name=a.equipment.name if a.equipment else None,
        device_type=a.equipment.device_type if a.equipment else None,
    )


def _sse(payload: dict) -> str:
    return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"


def _claim_investigation(alarm_id: int) -> bool:
    with _investigation_guard:
        if alarm_id in _active_investigations:
            return False
        _active_investigations.add(alarm_id)
        return True


def _release_investigation(alarm_id: int) -> None:
    with _investigation_guard:
        _active_investigations.discard(alarm_id)


@router.get("/types")
def alarm_types():
    from app.services.simulate import ALARM_TYPES
    return ALARM_TYPES


@router.get("/simulation-scenarios")
def simulation_scenarios(device_type: str = None, alarm_code: str = None):
    """返回知识库覆盖的演示故障场景，不包含真实维修历史。"""
    if device_type:
        return scenarios_for_device_type(device_type, alarm_code)
    from app.services.simulate import DEVICE_TYPES
    return [
        item
        for dtype in DEVICE_TYPES
        for item in scenarios_for_device_type(dtype, alarm_code)
    ]


@router.get("", response_model=list[AlarmOut])
def list_alarms(scope: str = "current", status: str = None, limit: int = 50,
                db: Session = Depends(get_db)):
    q = db.query(Alarm)
    if scope == "current":
        q = q.filter(Alarm.status.in_(ALARM_CURRENT))
    elif scope == "archived":
        from app.core.state import ALARM_TERMINAL
        q = q.filter(Alarm.status.in_(ALARM_TERMINAL))
    if status:
        q = q.filter(Alarm.status == status)
    return [_to_out(a) for a in q.order_by(Alarm.started_at.desc()).limit(limit).all()]


@router.post("/simulate", response_model=AlarmOut, status_code=201)
def simulate_alarm(body: AlarmSimulate, db: Session = Depends(get_db)):
    return _to_out(trigger(
        db, body.equipment_id, body.alarm_code, scenario_id=body.scenario_id,
    ))


@router.post("", response_model=AlarmOut, status_code=201)
def create_alarm(body: AlarmCreate, db: Session = Depends(get_db)):
    equipment = db.get(Equipment, body.equipment_id)
    if not equipment:
        raise AppError("not_found", f"设备不存在: {body.equipment_id}", 404)
    templates = {item.get("code"): item for item in equipment.supported_alarm_list}
    template = templates.get(body.alarm_code)
    if not template:
        raise AppError(
            "invalid_alarm",
            f"设备「{equipment.name}」不支持报警 {body.alarm_code}，支持：{sorted(templates)}",
        )
    a = Alarm(
        equipment_id=body.equipment_id, alarm_code=body.alarm_code,
        equipment_model=equipment.model,
        alarm_name=body.alarm_name or template.get("name"),
        severity=body.severity or template.get("severity"), message=body.message,
        started_at=body.started_at or _now(), status="报警中", template_version="API-V1.0",
    )
    db.add(a)
    db.commit()
    db.refresh(a)
    return _to_out(a)


@router.get("/{alarm_id}", response_model=AlarmOut)
def get_alarm(alarm_id: int, db: Session = Depends(get_db)):
    a = db.get(Alarm, alarm_id)
    if not a:
        raise AppError("not_found", f"报警不存在: {alarm_id}", 404)
    return _to_out(a)


@router.post("/{alarm_id}/recover", response_model=AlarmOut)
def recover_alarm(alarm_id: int, db: Session = Depends(get_db)):
    return _to_out(wo_svc.recover_alarm(db, alarm_id))


@router.post("/{alarm_id}/confirm-false-positive", response_model=AlarmOut)
def confirm_false_positive(alarm_id: int, body: FalsePositiveRequest, db: Session = Depends(get_db)):
    a = db.get(Alarm, alarm_id)
    if not a:
        raise AppError("not_found", f"报警不存在: {alarm_id}", 404)
    if a.status not in ALARM_CURRENT:
        raise AppError("invalid_status", f"当前状态 {a.status} 不能确认误报")
    if not body.reason.strip():
        raise AppError("incomplete", "确认误报必须填写原因")
    reason = body.reason.strip()
    a.status = "已确认误报"
    a.false_positive_reason = reason
    a.closed_at = _now()
    a.archived_at = a.closed_at
    equipment = db.get(Equipment, a.equipment_id)
    if equipment:
        if reason.startswith("维护或调试测试触发") or reason.startswith("重复或抖动报警"):
            record_recovery_snapshot(db, equipment, a.closed_at, source="误报关闭恢复")
        elif reason.startswith("传感器故障或测量漂移"):
            equipment.data_quality = "传感器异常"
        elif reason.startswith("通信或数据采集异常"):
            equipment.data_quality = "采集异常"
    db.commit()
    db.refresh(a)
    return _to_out(a)


@router.post("/{alarm_id}/investigate")
def investigate(alarm_id: int, db: Session = Depends(get_db)):
    alarm = db.get(Alarm, alarm_id)
    if not alarm:
        raise AppError("not_found", f"报警不存在: {alarm_id}", 404)

    # 已有有效报告时直接复用。因模型调用失败产生的 level-2 降级报告
    # 不算有效 AI 报告；在尚未生成工单时允许用户修复配置后重试。
    existing = db.get(Investigation, alarm.investigation_id) if alarm.investigation_id else None
    if existing and existing.report:
        report = json.loads(existing.report)
        retryable_model_failure = (
            bool(report.get("degraded"))
            and int(report.get("degrade_level") or 0) == 2
            and "AI 模型不可用" in str(report.get("degrade_reason") or "")
            and not alarm.work_order_id
        )
        if not retryable_model_failure:
            if alarm.status == ALARM_INVESTIGATING:
                alarm.status = "已恢复待验证" if alarm.recovered_at else ALARM_PENDING_CONFIRM
                db.commit()
            return StreamingResponse(iter([_sse({
                "type": "done",
                "investigation_id": existing.id,
                "report": report,
                "reused": True,
            })]), media_type="text/event-stream")

    if not _claim_investigation(alarm_id):
        raise AppError("investigation_in_progress", "该报警正在调查，请勿重复提交", 409)

    alarm.status = ALARM_INVESTIGATING
    db.commit()
    try:
        ctx = collect_context(db, alarm_id)
    except Exception:
        _release_investigation(alarm_id)
        alarm.status = "待调查"
        db.commit()
        raise

    def gen():
        events: queue.Queue = queue.Queue()
        completed = False

        def progress(stage: str, message: str):
            events.put(("progress", {"stage": stage, "message": message}))

        def worker():
            try:
                events.put(("result", diagnose_svc.diagnose(ctx, progress=progress)))
            except Exception as exc:  # noqa: BLE001
                events.put(("error", exc))

        threading.Thread(target=worker, daemon=True, name=f"investigation-{alarm_id}").start()
        deadline = time.monotonic() + float(diagnose_svc.settings.investigation_timeout_seconds)
        try:
            yield _sse({"type": "progress", "stage": "starting", "message": "正在准备报警调查上下文"})
            report = None
            while report is None:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise TimeoutError("整条 AI 调查超过最大等待时间")
                try:
                    event_type, payload = events.get(timeout=min(1.0, remaining))
                except queue.Empty:
                    continue
                if event_type == "progress":
                    yield _sse({"type": "progress", **payload})
                elif event_type == "error":
                    raise payload
                else:
                    report = payload

            inv = Investigation(
                alarm_id=alarm_id,
                report=json.dumps(report.model_dump(), ensure_ascii=False),
                status="待人工确认",
            )
            db.add(inv)
            db.flush()
            alarm.investigation_id = inv.id
            alarm.status = "已恢复待验证" if alarm.recovered_at else ALARM_PENDING_CONFIRM
            db.commit()
            db.refresh(inv)
            completed = True
            yield _sse({
                "type": "done",
                "investigation_id": inv.id,
                "report": report.model_dump(),
            })
        except Exception as exc:  # noqa: BLE001
            db.rollback()
            failed_alarm = db.get(Alarm, alarm_id)
            if failed_alarm:
                failed_alarm.status = "已恢复待验证" if failed_alarm.recovered_at else "待调查"
                db.commit()
            yield _sse({
                "type": "error",
                "error": {
                    "code": "diagnose_timeout" if isinstance(exc, TimeoutError) else "diagnose_failed",
                    "message": "AI 调查超时，已自动结束本次任务，请重试或转人工处理"
                    if isinstance(exc, TimeoutError) else "AI 调查失败，请重试或转人工处理",
                },
            })
        finally:
            if not completed:
                db.rollback()
            _release_investigation(alarm_id)

    return StreamingResponse(gen(), media_type="text/event-stream")
