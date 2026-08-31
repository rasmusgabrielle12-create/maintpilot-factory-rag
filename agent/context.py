"""信息收集：围绕一条报警，聚合设备档案、参数、保养、历史维修与知识库。"""
from datetime import datetime, timedelta

import config
from db import repo
from rag import retriever

# 报警前后取参数的时间窗口（分钟）
BEFORE_MIN = int(getattr(config, "PARAM_BEFORE_MIN", "30"))
AFTER_MIN = int(getattr(config, "PARAM_AFTER_MIN", "10"))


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


def _fmt_ts(ts):
    return _parse(ts).strftime("%Y-%m-%d %H:%M:%S")


def retrieve_knowledge(equipment, alarm):
    """基于设备型号 + 报警码做 RAG 检索（说明书/报警手册/SOP）。"""
    queries = [
        f"{alarm['alarm_code']} {alarm['alarm_name'] or ''}".strip(),
        f"{equipment['name']} {equipment.get('model') or ''} "
        f"{alarm['alarm_name'] or ''} 维修步骤 故障处理".strip(),
    ]
    seen, results = set(), []
    for q in queries:
        for r in retriever.retrieve(q, top_k=config.TOP_K):
            key = r["text"][:80]
            if key in seen:
                continue
            seen.add(key)
            results.append(r)
    return results[: config.TOP_K]


def summarize_params(points, alarm_ts):
    """把参数点按「报警前 / 报警后」汇总为可读文本，供 LLM 使用。"""
    if not points:
        return ""
    by_name = {}
    for p in points:
        by_name.setdefault(p["name"], {"before": [], "after": [], "unit": p.get("unit") or ""})
        bucket = "after" if p["ts"] >= alarm_ts else "before"
        by_name[p["name"]][bucket].append(p["value"])

    lines = []
    for name, d in by_name.items():
        for bucket, label in (("before", "报警前"), ("after", "报警后")):
            vals = [v for v in d[bucket] if v is not None]
            if not vals:
                continue
            unit = d["unit"]
            trend = ""
            if len(vals) >= 2:
                delta = vals[-1] - vals[0]
                trend = "，趋势" + ("上升" if delta > 0 else "下降" if delta < 0 else "平稳")
            lines.append(
                f"{name}({unit}) {label}: 最小 {min(vals):.1f} / 最大 {max(vals):.1f} / "
                f"平均 {sum(vals)/len(vals):.1f}，末值 {vals[-1]:.1f}{trend}，共 {len(vals)} 点"
            )
    return "\n".join(lines)


def collect_context(alarm_id):
    """收集一条报警的完整调查上下文。"""
    alarm = repo.get_alarm(alarm_id)
    if not alarm:
        raise ValueError(f"报警不存在: {alarm_id}")

    equipment = repo.get_equipment(alarm["equipment_id"]) or {}
    alarm_ts = alarm["started_at"]
    start = _fmt_ts(_parse(alarm_ts) - timedelta(minutes=BEFORE_MIN))
    end = _fmt_ts(_parse(alarm_ts) + timedelta(minutes=AFTER_MIN))

    params = repo.get_params(alarm["equipment_id"], start, end)
    maintenance = repo.list_maintenance(alarm["equipment_id"], limit=5)
    repairs = repo.list_repairs(alarm["equipment_id"], limit=10)
    knowledge = retrieve_knowledge(equipment, alarm)

    return {
        "alarm": alarm,
        "equipment": equipment,
        "params_summary": summarize_params(params, alarm_ts),
        "params_raw": params,
        "maintenance": maintenance,
        "repairs": repairs,
        "knowledge": knowledge,
    }
