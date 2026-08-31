"""设备参数快照写入；当前用于 Mock 演示中的维修后恢复与在线心跳。"""
from datetime import datetime, timedelta

from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.state import ALARM_CURRENT
from app.models import Alarm, Equipment, ParamPoint


NORMAL_PARAMS = {
    "vfd": [
        ("电流", "A", 105.0), ("电压", "V", 380.0),
        ("温度", "℃", 55.0), ("频率", "Hz", 48.0),
    ],
    "hydraulic": [
        ("系统压力", "MPa", 17.5), ("油温", "℃", 45.0), ("油位", "mm", 400.0),
    ],
    "motor": [
        ("温度", "℃", 65.0), ("电流", "A", 95.0), ("振动", "mm/s", 1.5),
    ],
    "air_compressor": [
        ("排气压力", "MPa", 0.76), ("排气温度", "℃", 78.0),
        ("油压", "MPa", 0.34), ("电机电流", "A", 138.0),
    ],
}


def record_recovery_snapshot(
    db: Session, equipment: Equipment, ts: str = None, parameters: list = None,
    source: str = "维修后验证", sample_rate: str = "单次快照",
    update_running_status: bool = True,
) -> str:
    """写入一次维修后参数快照；未提供实测值时使用 Mock 正常值。"""
    recorded_at = ts or datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    values = parameters or NORMAL_PARAMS.get(equipment.device_type, [])
    for name, unit, value in values:
        db.add(ParamPoint(
            equipment_id=equipment.id, ts=recorded_at, name=name, value=value,
            unit=unit, quality="正常", source=source, sample_rate=sample_rate,
        ))
    if update_running_status:
        equipment.running_status = "正常运行"
        equipment.data_quality = "正常"
    equipment.last_data_at = recorded_at
    return recorded_at


def refresh_mock_heartbeats(db: Session, equipment_id: int = None) -> None:
    """模拟遥测模式补充在线心跳；是否启用与 LLM 使用真实模型无关。"""
    if settings.telemetry_mode.lower() != "mock":
        return
    query = db.query(Equipment).filter(Equipment.online_status == "在线")
    if equipment_id is not None:
        query = query.filter(Equipment.id == equipment_id)
    now = datetime.now()
    changed = False
    for equipment in query.all():
        has_current_alarm = db.query(Alarm).filter(
            Alarm.equipment_id == equipment.id,
            Alarm.status.in_(ALARM_CURRENT),
        ).first()
        stale_values = []
        for name, unit, value in NORMAL_PARAMS.get(equipment.device_type, []):
            latest = db.query(ParamPoint).filter(
                ParamPoint.equipment_id == equipment.id, ParamPoint.name == name,
            ).order_by(ParamPoint.ts.desc(), ParamPoint.id.desc()).first()
            try:
                is_stale = not latest or datetime.fromisoformat(latest.ts) < (
                    now - timedelta(minutes=settings.param_stale_minutes)
                )
            except (ValueError, TypeError):
                is_stale = True
            if is_stale:
                # 报警期间沿用最新实测/模拟异常值，只更新时间戳，不用正常值覆盖故障趋势。
                if has_current_alarm and latest:
                    stale_values.append((name, latest.unit or unit, latest.value))
                else:
                    stale_values.append((name, unit, value))
        if stale_values:
            record_recovery_snapshot(
                db, equipment, now.strftime("%Y-%m-%d %H:%M:%S"), stale_values,
                source="Mock报警心跳" if has_current_alarm else "Mock在线心跳",
                sample_rate="实时模拟", update_running_status=not bool(has_current_alarm),
            )
            changed = True
    if changed:
        db.commit()
