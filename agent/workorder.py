"""工单：人工确认诊断报告后创建维修工单。"""
import json

from db import repo

PRIORITY_MAP = {"高": "紧急", "中": "一般", "低": "低"}


def create_from_investigation(investigation_id, assignee=None, confirmed_by=None):
    inv = repo.get_investigation(investigation_id)
    if not inv:
        raise ValueError(f"调查报告不存在: {investigation_id}")

    report = json.loads(inv["report"])
    alarm = repo.get_alarm(inv["alarm_id"])
    equipment = repo.get_equipment(alarm["equipment_id"])

    title = f"{equipment['name']} {alarm['alarm_code']} {alarm.get('alarm_name') or ''} 维修工单".strip()
    description = report.get("summary", "")
    hypothesis = json.dumps(report.get("hypotheses", []), ensure_ascii=False)
    plan_parts = []
    plan_parts.append("验证步骤：")
    for s in report.get("verification_steps", []):
        plan_parts.append(f"{s.get('step')}. {s.get('action')}")
    plan_parts.append("临时处置：")
    for m in report.get("temporary_measures", []):
        plan_parts.append(f"- {m.get('measure')}")
    plan = "\n".join(plan_parts)
    priority = PRIORITY_MAP.get(alarm.get("severity"), "一般")

    work_order_id = repo.create_work_order(
        equipment_id=alarm["equipment_id"],
        alarm_id=alarm["id"],
        investigation_id=investigation_id,
        title=title,
        description=description,
        hypothesis=hypothesis,
        plan=plan,
        priority=priority,
        assignee=assignee,
        confirmed_by=confirmed_by,
    )
    repo.update_investigation_status(investigation_id, "ordered")
    return work_order_id
