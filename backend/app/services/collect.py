"""信息收集：围绕一条报警，按设备上下文聚合档案、参数、保养、维修与知识库。"""
from datetime import datetime, timedelta

from sqlalchemy.orm import Session

from app.core.config import settings
from app.models import Alarm, Document, Equipment, MaintenanceRecord, ParamPoint, RepairRecord
from app.services.rag import retriever


def _parse(ts):
    if isinstance(ts, datetime):
        return ts
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S"):
        try:
            return datetime.strptime(ts, fmt)
        except (ValueError, TypeError):
            continue
    try:
        return datetime.fromisoformat(ts)
    except (ValueError, TypeError):
        return datetime.now()


def _fmt(ts):
    return _parse(ts).strftime("%Y-%m-%d %H:%M:%S")


def load_document_index(db: Session) -> dict:
    """返回 {来源文件名: 文档元数据}，用于 RAG 硬过滤。"""
    return {
        d.name: {
            "name": d.name, "doc_type": d.doc_type, "manufacturer": d.manufacturer,
            "device_type": d.device_type, "model": d.model,
            "alarm_codes": d.alarm_code_list, "version": d.version,
            "review_status": d.review_status, "risk_level": d.risk_level,
            "reviewer": d.reviewer,
        }
        for d in db.query(Document).all()
    }


def retrieve_knowledge(equipment: dict, alarm: dict, doc_index: dict):
    """基于设备上下文 + 报警码硬过滤，并按多主题与来源多样性组装知识。"""
    filters = {
        "device_type": equipment.get("device_type"),
        "model": equipment.get("model"),
        "alarm_code": alarm.get("alarm_code"),
    }
    identity = (
        f"{equipment.get('name')} {equipment.get('model') or ''} "
        f"{alarm['alarm_code']} {alarm.get('alarm_name') or ''}"
    ).strip()
    queries = [
        f"{identity} 故障机理 候选原因 FMEA 诊断矩阵",
        f"{identity} 参数趋势 数据证据 反对证据 信号测点",
        f"{identity} 调查决策树 测量 专项试验 验证方法",
        f"{identity} 维修SOP 安全隔离 复测 验收 放行",
    ]
    ranked_lists = [
        retriever.retrieve(
            query, top_k=settings.top_k, doc_index=doc_index, filters=filters,
        )
        for query in queries
    ]

    # 先轮询各检索主题，避免第一个宽泛查询占满上下文。
    interleaved = []
    for rank in range(max((len(rows) for rows in ranked_lists), default=0)):
        for rows in ranked_lists:
            if rank < len(rows):
                interleaved.append(rows[rank])

    # 第一轮优先每个来源文档取一个知识块，再用同源高相关块补足。
    seen_chunks, seen_sources = set(), set()
    diverse, deferred = [], []
    for row in interleaved:
        source = row.get("meta", {}).get("source", "")
        key = (source, row.get("meta", {}).get("section", ""), row.get("text", "")[:160])
        if key in seen_chunks:
            continue
        seen_chunks.add(key)
        if source not in seen_sources:
            diverse.append(row)
            seen_sources.add(source)
        else:
            deferred.append(row)

    results = diverse[: settings.top_k]
    if len(results) < settings.top_k:
        results.extend(deferred[: settings.top_k - len(results)])
    return results


def summarize_params(points, alarm_ts):
    if not points:
        return ""
    by_name = {}
    for p in points:
        d = by_name.setdefault(p["name"], {"before": [], "after": [], "unit": p.get("unit") or ""})
        bucket = "after" if p["ts"] >= alarm_ts else "before"
        d[bucket].append(p["value"])

    lines = []
    for name, d in by_name.items():
        for bucket, label in (("before", "报警前"), ("after", "报警后")):
            vals = [v for v in d[bucket] if v is not None]
            if not vals:
                continue
            trend = ""
            if len(vals) >= 2:
                delta = vals[-1] - vals[0]
                trend = "，趋势" + ("上升" if delta > 0 else "下降" if delta < 0 else "平稳")
            lines.append(
                f"{name}({d['unit']}) {label}: 最小 {min(vals):.2f} / 最大 {max(vals):.2f} / "
                f"平均 {sum(vals)/len(vals):.2f}，末值 {vals[-1]:.2f}{trend}，共 {len(vals)} 点"
            )
    return "\n".join(lines)


def collect_context(db: Session, alarm_id: int) -> dict:
    alarm = db.get(Alarm, alarm_id)
    if not alarm:
        raise ValueError(f"报警不存在: {alarm_id}")

    equipment = db.get(Equipment, alarm.equipment_id)
    alarm_dict = {
        "id": alarm.id, "equipment_id": alarm.equipment_id,
        "equipment_model": alarm.equipment_model, "alarm_code": alarm.alarm_code,
        "alarm_name": alarm.alarm_name, "severity": alarm.severity,
        "message": alarm.message, "started_at": alarm.started_at,
        "cleared_at": alarm.cleared_at, "status": alarm.status,
        "template_version": alarm.template_version,
    }
    equipment_dict = {
        "id": equipment.id, "code": equipment.code, "name": equipment.name,
        "device_type": equipment.device_type, "manufacturer": equipment.manufacturer,
        "model": equipment.model, "location": equipment.location, "spec": equipment.spec,
        "supported_alarms": equipment.supported_alarm_list,
        "allowed_params": equipment.allowed_param_list,
    } if equipment else {}

    alarm_ts = alarm.started_at
    start = _fmt(_parse(alarm_ts) - timedelta(minutes=settings.param_before_min))
    end = _fmt(_parse(alarm_ts) + timedelta(minutes=settings.param_after_min))

    params = [
        {"ts": p.ts, "name": p.name, "value": p.value, "unit": p.unit,
         "quality": p.quality, "source": p.source, "sample_rate": p.sample_rate}
        for p in db.query(ParamPoint)
        .filter(ParamPoint.equipment_id == alarm.equipment_id, ParamPoint.ts >= start, ParamPoint.ts <= end)
        .order_by(ParamPoint.ts)
        .all()
    ]
    maintenance = [
        {"date": m.date, "type": m.type, "content": m.content, "operator": m.operator,
         "period_days": m.period_days}
        for m in db.query(MaintenanceRecord)
        .filter(MaintenanceRecord.equipment_id == alarm.equipment_id)
        .order_by(MaintenanceRecord.date.desc())
        .limit(5)
        .all()
    ]
    repairs = [
        {"date": r.date, "alarm_code": r.alarm_code, "symptom": r.symptom,
         "cause": r.cause, "action": r.action, "result": r.result,
         "operator": r.operator, "recurrence": r.recurrence}
        for r in db.query(RepairRecord)
        .filter(RepairRecord.equipment_id == alarm.equipment_id)
        .order_by(RepairRecord.date.desc())
        .limit(10)
        .all()
    ]

    doc_index = load_document_index(db)
    knowledge = retrieve_knowledge(equipment_dict, alarm_dict, doc_index)

    # 该设备型号是否有有效文档（用于降级/拒答判断）
    applicable_docs = [
        d for d in doc_index.values()
        if d.get("review_status") == "已生效"
        and (not equipment_dict.get("device_type") or d.get("device_type") == equipment_dict.get("device_type"))
        and (not equipment_dict.get("model") or d.get("model") in ("*", equipment_dict.get("model")))
    ]

    return {
        "alarm": alarm_dict,
        "equipment": equipment_dict,
        "params_summary": summarize_params(params, alarm_ts),
        "params_raw": params,
        "maintenance": maintenance,
        "repairs": repairs,
        "knowledge": knowledge,
        "doc_index": doc_index,
        "applicable_docs": applicable_docs,
    }
