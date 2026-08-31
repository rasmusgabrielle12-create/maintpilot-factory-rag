"""当前设备状态：动态关键参数 + 状态计算（数据正确优先）。"""
from datetime import datetime, timedelta

from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.errors import AppError
from app.core.state import (
    ALARM_ALERTING, ALARM_CURRENT, ALARM_HANDLING, ALARM_PENDING_HANDLE,
    ALARM_RECOVERED_VERIFY,
    DEVICE_STATUS_ALERTING, DEVICE_STATUS_DATA_ABNORMAL, DEVICE_STATUS_HANDLING,
    DEVICE_STATUS_NORMAL, DEVICE_STATUS_RECOVERED_VERIFY, DEVICE_STATUS_WARNING,
    DEVICE_STATUS_DATA_STALE,
)
from app.models import Alarm, Equipment, Investigation, ParamPoint, WorkOrder
from app.services.telemetry import refresh_mock_heartbeats

WARNING_ALARM_MAP = {
    ("vfd", "电流"): "E.OC",
    ("vfd", "温度"): "E.OH",
    ("vfd", "电压"): "E.OV",
    ("hydraulic", "系统压力"): "SYS-P-LOW",
    ("motor", "温度"): "M-OVERHEAT",
    ("air_compressor", "排气温度"): "TEMP-HIGH",
    ("air_compressor", "油压"): "OIL-P-LOW",
    ("air_compressor", "排气压力"): "PRES-LOW",
}

# 各设备类型动态关键参数
KEY_PARAMS = {
    "air_compressor": ["排气压力", "排气温度", "油压", "电机电流"],
    "vfd": ["电流", "电压", "温度", "频率"],
    "hydraulic": ["系统压力", "油温", "油位"],
    "motor": ["温度", "电流", "振动"],
}

# 参数正常范围（示例阈值，用于判断正常/异常/预警）
PARAM_RANGES = {
    "排气压力": ("MPa", 0.65, 0.85),
    "排气温度": ("℃", 60, 95),
    "油压": ("MPa", 0.20, 0.45),
    "电机电流": ("A", 100, 160),
    "电流": ("A", 80, 130),
    "电压": ("V", 370, 390),
    "温度": ("℃", 40, 90),
    "频率": ("Hz", 40, 50),
    "系统压力": ("MPa", 10, 19),
    "油温": ("℃", 30, 60),
    "油位": ("mm", 330, 420),
    "振动": ("mm/s", 0.5, 3.5),
}


def _minutes(ts) -> int:
    try:
        return int((datetime.now() - datetime.fromisoformat(ts)).total_seconds() // 60)
    except (ValueError, TypeError):
        return 0


def _is_stale(ts) -> bool:
    try:
        return datetime.fromisoformat(ts) < datetime.now() - timedelta(minutes=settings.param_stale_minutes)
    except (ValueError, TypeError):
        return False


def _latest_params(db: Session, equipment_id: int, names: list) -> list:
    if not names:
        return []
    out = []
    for name in names:
        # 每个参数独立取最新一条，避免高频参数占满统一 limit 后误判其他参数缺失。
        p = db.query(ParamPoint).filter(
            ParamPoint.equipment_id == equipment_id, ParamPoint.name == name,
        ).order_by(ParamPoint.ts.desc(), ParamPoint.id.desc()).first()
        if not p:
            out.append({"name": name, "value": None, "unit": "", "status": "缺失",
                        "range": "", "last_updated": None, "quality": "缺失", "stale": True})
            continue
        unit, lo, hi = PARAM_RANGES.get(name, ("", None, None))
        stale = _is_stale(p.ts)
        status = "过期" if stale else "正常"
        if not stale and p.value is not None and lo is not None:
            if p.value < lo or p.value > hi:
                status = "异常"
            elif p.value < lo + (hi - lo) * 0.1 or p.value > hi - (hi - lo) * 0.1:
                status = "预警"
        out.append({"name": name, "value": p.value, "unit": p.unit or unit,
                    "status": status, "range": f"{lo}~{hi}{unit}" if lo is not None else "",
                    "last_updated": p.ts, "quality": p.quality or "正常",
                    "stale": stale})
    return out


def _data_status(eq: Equipment, params: list) -> str:
    """数据链路/质量状态；与设备业务主状态分开计算。"""
    if eq.online_status != "在线":
        return "离线"
    if eq.data_quality != "正常":
        return DEVICE_STATUS_DATA_ABNORMAL
    if any(p["quality"] not in ("正常", None) for p in params):
        return DEVICE_STATUS_DATA_ABNORMAL
    if any(p.get("stale") for p in params):
        return DEVICE_STATUS_DATA_STALE
    return DEVICE_STATUS_NORMAL


def _overall_status(eq: Equipment, alarms: list, params: list) -> str:
    # 主状态优先级：处置中 → 未闭环报警 → 已恢复待验证 → 数据问题 → 参数预警 → 正常。
    # 数据过期是独立维度，不能覆盖真实存在的当前报警。
    if any(a.status in (ALARM_PENDING_HANDLE, ALARM_HANDLING) for a in alarms):
        return DEVICE_STATUS_HANDLING
    unresolved = [a for a in alarms if a.status != ALARM_RECOVERED_VERIFY]
    if unresolved:
        return DEVICE_STATUS_ALERTING
    if alarms:
        return DEVICE_STATUS_RECOVERED_VERIFY
    data_status = _data_status(eq, params)
    if data_status != DEVICE_STATUS_NORMAL:
        return data_status
    fresh = [p for p in params if not p.get("stale")]
    if any(p["status"] == "异常" or p["status"] == "预警" for p in fresh):
        return DEVICE_STATUS_WARNING
    return DEVICE_STATUS_NORMAL


def get_equipment_status(db: Session, equipment_id: int) -> dict:
    refresh_mock_heartbeats(db, equipment_id)
    eq = db.get(Equipment, equipment_id)
    if not eq:
        raise AppError("not_found", f"设备不存在: {equipment_id}", 404)

    alarms = (
        db.query(Alarm)
        .filter(Alarm.equipment_id == equipment_id, Alarm.status.in_(ALARM_CURRENT))
        .order_by(Alarm.started_at.desc())
        .all()
    )
    params = _latest_params(db, equipment_id, KEY_PARAMS.get(eq.device_type, []))
    last_data_at = max((p["last_updated"] for p in params if p["last_updated"]), default=None)

    def _alarm_out(a):
        return {
            "id": a.id, "alarm_code": a.alarm_code, "alarm_name": a.alarm_name,
            "severity": a.severity, "started_at": a.started_at,
            "duration_minutes": _minutes(a.started_at),
            "status": a.status, "assigned_user": a.assigned_user,
            "investigation_id": a.investigation_id, "work_order_id": a.work_order_id,
        }

    return {
        "equipment": {
            "id": eq.id, "code": eq.code, "name": eq.name, "device_type": eq.device_type,
            "manufacturer": eq.manufacturer, "model": eq.model, "location": eq.location,
            "site": eq.site, "production_line": eq.production_line,
            "online_status": eq.online_status, "last_data_at": last_data_at or eq.last_data_at,
            "data_quality": eq.data_quality,
        },
        "overall_status": _overall_status(eq, alarms, params),
        "data_status": _data_status(eq, params),
        "alarms": [_alarm_out(a) for a in alarms],
        "key_params": params,
        "data_connection": "正常" if eq.online_status == "在线" else "中断",
    }


def get_overview(db: Session) -> dict:
    refresh_mock_heartbeats(db)
    equipment = db.query(Equipment).order_by(Equipment.id).all()
    counts = {"total": len(equipment), "normal": 0, "warning": 0, "alerting": 0,
              "handling": 0, "recovered_verify": 0, "offline": 0,
              "data_stale": 0, "data_abnormal": 0}
    items = []
    current_alarm_count = 0
    alarm_equipment_count = 0
    for eq in equipment:
        alarms = (
            db.query(Alarm)
            .filter(Alarm.equipment_id == eq.id, Alarm.status.in_(ALARM_CURRENT))
            .all()
        )
        params = _latest_params(db, eq.id, KEY_PARAMS.get(eq.device_type, []))
        st = _overall_status(eq, alarms, params)
        data_status = _data_status(eq, params)
        current_alarm_count += len(alarms)
        if alarms:
            alarm_equipment_count += 1
        abnormal_params = [p for p in params if not p.get("stale") and p["status"] in ("异常", "预警")]
        stale_params = [p for p in params if p.get("stale")]
        if st == DEVICE_STATUS_DATA_STALE:
            reason = "参数数据已超过实时性阈值"
        elif st == DEVICE_STATUS_DATA_ABNORMAL:
            reason = "数据质量、传感器或参数完整性异常"
        elif st == DEVICE_STATUS_ALERTING:
            reason = f"{len(alarms)} 条未闭环报警"
        elif st == DEVICE_STATUS_HANDLING:
            reason = "报警工单正在处理中"
        elif st == DEVICE_STATUS_RECOVERED_VERIFY:
            reason = "设备已恢复，等待人工验证"
        elif st == DEVICE_STATUS_WARNING and abnormal_params:
            reason = "；".join(
                f"{p['name']} {p['value']}{p['unit']} {p['status']}" for p in abnormal_params[:2]
            )
        elif st == DEVICE_STATUS_WARNING and stale_params:
            reason = f"{('、'.join(p['name'] for p in stale_params[:3]))}数据过期"
        elif st == "离线":
            reason = "设备连接中断"
        else:
            reason = "运行参数正常"
        items.append({
            "equipment_id": eq.id, "name": eq.name, "status": st,
            "data_status": data_status, "reason": reason, "last_data_at": max(
                (p["last_updated"] for p in params if p["last_updated"]), default=eq.last_data_at,
            ),
        })
        # 数据质量计数是独立维度，允许与报警/处理中等主状态重叠。
        if data_status == DEVICE_STATUS_DATA_STALE:
            counts["data_stale"] += 1
        elif data_status == DEVICE_STATUS_DATA_ABNORMAL:
            counts["data_abnormal"] += 1
        if st == "离线":
            counts["offline"] += 1
        elif st in (DEVICE_STATUS_DATA_ABNORMAL, DEVICE_STATUS_DATA_STALE):
            # 主状态仍需落入唯一分类；计数已在上面的独立数据维度完成。
            pass
        elif st == DEVICE_STATUS_ALERTING:
            counts["alerting"] += 1
        elif st == DEVICE_STATUS_HANDLING:
            counts["handling"] += 1
        elif st == DEVICE_STATUS_RECOVERED_VERIFY:
            counts["recovered_verify"] += 1
        elif st == DEVICE_STATUS_WARNING:
            counts["warning"] += 1
        else:
            counts["normal"] += 1
    counts["current_alarm_count"] = current_alarm_count
    counts["alarm_equipment_count"] = alarm_equipment_count
    counts["items"] = items
    return counts


def promote_warning_to_alarm(db: Session, equipment_id: int, actor) -> Alarm:
    """把当前参数预警升级为可调查、可派工、可闭环的报警事件。"""
    if actor.role not in ("维修工程师", "设备主管", "系统管理员"):
        raise AppError("permission_denied", "只有维修工程师或设备主管可以发起预警处置", 403)
    status = get_equipment_status(db, equipment_id)
    eq = db.get(Equipment, equipment_id)
    if eq.site and actor.site and eq.site != actor.site:
        raise AppError("permission_denied", "当前账号无权处理其他工厂的设备预警", 403)
    if status["overall_status"] != DEVICE_STATUS_WARNING:
        raise AppError("invalid_status", f"当前设备状态为「{status['overall_status']}」，无需发起预警处置")
    abnormal = [
        p for p in status["key_params"]
        if not p.get("stale") and p["status"] in ("异常", "预警")
    ]
    mapped = next((
        (p, WARNING_ALARM_MAP.get((eq.device_type, p["name"])))
        for p in abnormal if WARNING_ALARM_MAP.get((eq.device_type, p["name"]))
    ), None)
    if not mapped:
        raise AppError("no_alarm_mapping", "当前预警参数没有对应的报警处置模板，请联系管理员配置")
    param, alarm_code = mapped
    from app.services.simulate import trigger
    alarm = trigger(db, equipment_id, alarm_code)
    alarm.assigned_user = actor.name
    alarm.message = (
        f"由设备预警人工升级：{param['name']}={param['value']}{param['unit']}，"
        f"正常范围 {param['range']}"
    )
    db.commit()
    db.refresh(alarm)
    return alarm
