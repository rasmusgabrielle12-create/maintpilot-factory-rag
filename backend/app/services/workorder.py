"""工单：草稿 → 人工确认 → 审批 → 状态机流转 → 完成归档（原子）。"""
import json
from datetime import datetime

from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.core.state import (
    ALARM_ARCHIVED, ALARM_HANDLING, ALARM_PENDING_HANDLE, ALARM_RECOVERED_VERIFY,
    ALARM_TERMINAL, PROCESSING_RESULT_CN, WO_CLOSED, WO_PENDING, WO_PENDING_VERIFY, WO_PROCESSING,
    WO_STATUS_FLOW, APPROVAL_TO_STATUS,
)
from app.models import Alarm, Case, Equipment, Investigation, User, WorkOrder
from app.services.telemetry import record_recovery_snapshot

PRIORITY_MAP = {"高": "紧急", "中": "一般", "低": "低"}

EXECUTION_RESULT_RULES = {
    "recovered": {
        "alarm_recovered": True,
        "fields": ("最终根因", "根因确认依据", "实际维修措施"),
        "notes_required": False,
    },
    "partially_recovered": {
        "alarm_recovered": False,
        "fields": ("已确认原因或剩余疑点", "已完成验证与剩余异常", "已采取措施与临时控制"),
        "notes_required": True,
        "notes_label": "剩余风险与后续计划",
    },
    "unresolved": {
        "alarm_recovered": False,
        "fields": ("当前判断原因", "已完成排查与未解决原因", "已尝试措施与风险控制"),
        "notes_required": True,
        "notes_label": "下一步处理方案",
    },
    "transferred": {
        "alarm_recovered": False,
        "fields": ("初步判断原因", "已完成排查与交接依据", "已采取的临时措施"),
        "notes_required": True,
        "notes_label": "转交原因、接收人员与交接内容",
    },
}


def _now():
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def _is_system_admin(actor: User) -> bool:
    return actor.role == "系统管理员"


def _can_act_as_engineer(actor: User) -> bool:
    return actor.role == "维修工程师" or _is_system_admin(actor)


def _can_act_as_supervisor(actor: User) -> bool:
    return actor.role == "设备主管" or _is_system_admin(actor)


def _append_history(wo: WorkOrder, event: dict):
    history = json.loads(wo.human_edits or "[]")
    history.append(event)
    wo.human_edits = json.dumps(history, ensure_ascii=False)


def _check_same_site(db: Session, wo: WorkOrder, actor: User):
    equipment = db.get(Equipment, wo.equipment_id)
    if equipment and equipment.site and actor.site and equipment.site != actor.site:
        raise AppError("permission_denied", "当前账号无权操作其他工厂的工单", 403)


def _validate_execution_outcome(payload) -> None:
    """按处理结果校验字段，并禁止恢复状态与处理结果互相矛盾。"""
    rule = EXECUTION_RESULT_RULES[payload.processing_result]
    if bool(payload.alarm_recovered) != rule["alarm_recovered"]:
        expected = "已恢复" if rule["alarm_recovered"] else "未恢复"
        result = PROCESSING_RESULT_CN.get(payload.processing_result, payload.processing_result)
        raise AppError(
            "inconsistent_result",
            f"处理结果为「{result}」时，报警恢复状态必须为「{expected}」",
        )
    values = (
        payload.final_root_cause,
        payload.root_cause_confirmation,
        payload.actual_repair_action,
    )
    missing = [label for label, value in zip(rule["fields"], values) if not str(value or "").strip()]
    if rule.get("notes_required") and not str(payload.notes or "").strip():
        missing.append(rule["notes_label"])
    if missing:
        raise AppError("incomplete", "请填写完整：" + "、".join(missing))
    observation = payload.observation_duration_minutes
    if rule["alarm_recovered"] and (observation is None or observation <= 0):
        raise AppError("incomplete", "已恢复正常时必须填写大于 0 的稳定观察时间")
    if observation is not None and observation <= 0:
        raise AppError("incomplete", "观察时间必须为大于 0 的整数分钟")


def create_draft_from_investigation(
    db: Session, investigation_id: int, confirmed_by: str = None
) -> WorkOrder:
    inv = db.get(Investigation, investigation_id)
    if not inv:
        raise AppError("not_found", f"调查报告不存在: {investigation_id}", 404)

    from app.schemas.schemas import DiagnosisReport
    report = DiagnosisReport.model_validate(json.loads(inv.report))
    alarm = db.get(Alarm, inv.alarm_id)
    if not alarm:
        raise AppError("not_found", f"关联报警不存在: {inv.alarm_id}", 404)
    if alarm.status in ALARM_TERMINAL:
        raise AppError(
            "invalid_status",
            f"报警已完成处置并进入历史存档，不能再生成工单（当前：{alarm.status}）",
        )
    equipment = db.get(Equipment, alarm.equipment_id)
    if alarm.work_order_id:
        existing = db.get(WorkOrder, alarm.work_order_id)
        if existing:
            return existing

    title = f"{equipment.name} {alarm.alarm_code} {alarm.alarm_name or ''} 检查".strip()
    plan_parts = ["验证步骤："]
    for s in report.verification_steps[:3]:
        plan_parts.append(f"{s.step}. {s.action}")
        if s.safety:
            plan_parts.append(f"   安全要求：{s.safety}")
    plan_parts.append("临时处置：")
    for m in report.temporary_measures[:2]:
        plan_parts.append(f"- {m.measure}")

    work_order = WorkOrder(
        equipment_id=alarm.equipment_id, alarm_id=alarm.id,
        investigation_id=investigation_id, title=title,
        description=report.summary,
        hypothesis=json.dumps([h.model_dump() for h in report.hypotheses], ensure_ascii=False),
        plan="\n".join(plan_parts),
        priority=PRIORITY_MAP.get(alarm.severity, "一般"),
        status="草稿",
        tools=json.dumps(["万用表"], ensure_ascii=False),
        spare_parts=json.dumps([], ensure_ascii=False),
        ai_suggestion=json.dumps(report.model_dump(), ensure_ascii=False),
        human_edits=json.dumps([], ensure_ascii=False),
        confirmed_by=confirmed_by,
    )
    db.add(work_order)
    db.flush()
    inv.status = "已确认"
    alarm.work_order_id = work_order.id
    alarm.status = ALARM_PENDING_HANDLE
    db.commit()
    db.refresh(work_order)
    return work_order


def edit_draft(db: Session, work_order_id: int, edits: dict, actor: User) -> WorkOrder:
    wo = db.get(WorkOrder, work_order_id)
    if not wo:
        raise AppError("not_found", f"工单不存在: {work_order_id}", 404)
    draft_edit = wo.status in ("草稿", "已退回")
    supervisor_reassign = wo.status in (WO_PENDING, WO_PROCESSING) and _can_act_as_supervisor(actor)
    if not draft_edit and not supervisor_reassign:
        if wo.status in (WO_PENDING, WO_PROCESSING):
            raise AppError("permission_denied", "处理中工单只能由设备主管重新指派执行人", 403)
        raise AppError("invalid_status", f"当前状态「{wo.status}」不能编辑或重新指派")
    if draft_edit and not _can_act_as_engineer(actor):
        raise AppError("permission_denied", "只有维修工程师可以编辑维修工单草稿", 403)
    if supervisor_reassign:
        disallowed = [
            field for field, value in edits.items()
            if field not in ("assignee_id", "assignee") and value is not None
        ]
        if disallowed:
            raise AppError("invalid_edit", "处理中仅允许重新指派执行人")
        if edits.get("assignee_id") is None and edits.get("assignee") is None:
            raise AppError("incomplete", "请选择新的执行工程师")
    _check_same_site(db, wo, actor)

    history = json.loads(wo.human_edits or "[]")
    changes = {}
    assignee = None
    if edits.get("assignee_id") is not None:
        assignee = db.get(User, edits["assignee_id"])
    elif edits.get("assignee") is not None:
        assignee = db.query(User).filter(User.name == edits["assignee"]).first()
    if edits.get("assignee_id") is not None or edits.get("assignee") is not None:
        if not assignee or assignee.role != "维修工程师" or not assignee.can_execute:
            raise AppError("invalid_assignee", "请选择有效的维修工程师账号")
        _check_same_site(db, wo, assignee)
        wo.assignee = assignee.name
        wo.executor_id = assignee.id
        changes["负责人"] = assignee.name
    for field in ("title", "description", "plan", "priority", "planned_finish_at"):
        if edits.get(field) is not None:
            changes[field] = edits[field]
            setattr(wo, field, edits[field])
    for field in ("collaborators", "tools", "spare_parts"):
        if edits.get(field) is not None:
            changes[field] = edits[field]
            setattr(wo, field, json.dumps(edits[field], ensure_ascii=False))
    if changes:
        history.append({
            "type": "executor_reassigned" if supervisor_reassign else "draft_edited",
            "at": _now(), "user": actor.name,
            "action": f"重新指派执行人：{wo.assignee}" if supervisor_reassign else "编辑工单草稿",
            "changes": changes,
        })
        wo.human_edits = json.dumps(history, ensure_ascii=False)
    db.commit()
    db.refresh(wo)
    return wo


def submit_for_approval(db: Session, work_order_id: int, actor: User) -> WorkOrder:
    wo = db.get(WorkOrder, work_order_id)
    if not wo:
        raise AppError("not_found", f"工单不存在: {work_order_id}", 404)
    if wo.status not in ("草稿", "已退回"):
        raise AppError("invalid_status", f"当前状态 {wo.status} 不能提交审批")
    if not _can_act_as_engineer(actor):
        raise AppError("permission_denied", "只有维修工程师可以提交维修工单审批", 403)
    _check_same_site(db, wo, actor)
    wo.status = "待审批"
    wo.confirmed_by = actor.name
    wo.approver = None
    wo.approval_result = None
    _append_history(wo, {
        "type": "submit_approval", "at": _now(), "user": actor.name,
        "action": "提交审批",
    })
    db.commit()
    db.refresh(wo)
    return wo


def approve(
    db: Session, work_order_id: int, approval_result: str, actor: User,
    comment: str = None, transfer_to: str = None, transfer_user_id: int = None,
    defer_until: str = None,
) -> WorkOrder:
    wo = db.get(WorkOrder, work_order_id)
    if not wo:
        raise AppError("not_found", f"工单不存在: {work_order_id}", 404)
    if wo.status != "待审批":
        raise AppError("invalid_status", f"当前状态 {wo.status} 不能审批")
    if approval_result not in APPROVAL_TO_STATUS:
        raise AppError("invalid_approval", f"非法审批结果：{approval_result}")
    if not _can_act_as_supervisor(actor):
        raise AppError("permission_denied", "只有设备主管可以审批维修工单", 403)
    _check_same_site(db, wo, actor)
    if wo.confirmed_by and wo.confirmed_by == actor.name and not _is_system_admin(actor):
        raise AppError("self_approval_forbidden", "提交人不能审批自己提交的工单", 403)

    comment = (comment or "").strip()
    transfer_to = (transfer_to or "").strip()
    defer_until = (defer_until or "").strip()
    if approval_result == "退回修改" and not comment:
        raise AppError("incomplete", "退回修改必须填写原因")
    if approval_result == "转专业人员":
        expert = db.get(User, transfer_user_id) if transfer_user_id else None
        if not expert or "专家" not in (expert.role or "") or not expert.can_execute:
            raise AppError("incomplete", "请选择有效的专家账号")
        _check_same_site(db, wo, expert)
        if not comment:
            raise AppError("incomplete", "转交专家必须填写转交原因")
        transfer_to = expert.name
        wo.assignee = expert.name
        wo.executor_id = expert.id
    if approval_result == "暂不处理":
        if not comment:
            raise AppError("incomplete", "暂缓处理必须填写原因")
        if not defer_until:
            raise AppError("incomplete", "暂缓处理必须填写复查时间")

    wo.approval_result = approval_result
    wo.approver = actor.name
    # 审批人与验证人是两次独立操作。进入执行阶段时不预先绑定某个主管，
    # 待验证后由同厂任一设备主管实际验证，并记录实际验证账号。
    wo.verifier_id = None
    wo.status = APPROVAL_TO_STATUS[approval_result]
    _append_history(wo, {
        "type": "approval", "at": _now(), "user": actor.name,
        "action": approval_result, "comment": comment,
        "transfer_to": transfer_to or None, "defer_until": defer_until or None,
    })

    if approval_result in ("同意执行", "转专业人员"):
        inv = db.get(Investigation, wo.investigation_id) if wo.investigation_id else None
        if inv:
            inv.status = "已生成工单"
    db.commit()
    db.refresh(wo)
    return wo


def update_status(db: Session, work_order_id: int, new_status: str, actor: User) -> WorkOrder:
    wo = db.get(WorkOrder, work_order_id)
    if not wo:
        raise AppError("not_found", f"工单不存在: {work_order_id}", 404)
    allowed = WO_STATUS_FLOW.get(wo.status, set())
    if new_status not in allowed:
        raise AppError(
            "invalid_status",
            f"工单不能从「{wo.status}」流转到「{new_status}」，允许：{sorted(allowed)}",
        )
    _check_same_site(db, wo, actor)
    if wo.status == "暂缓处理" and new_status == "待审批":
        if not _can_act_as_supervisor(actor):
            raise AppError("permission_denied", "只有设备主管可以恢复审批", 403)
    elif new_status in (WO_PROCESSING, WO_PENDING_VERIFY):
        if not actor.can_execute:
            raise AppError("permission_denied", "当前账号没有维修执行权限", 403)
        if wo.approval_result == "转专业人员":
            if "专家" not in (actor.role or "") and not _is_system_admin(actor):
                raise AppError("permission_denied", "该工单已转交专家，只能由指定专家处理", 403)
        elif not _can_act_as_engineer(actor):
            raise AppError("permission_denied", "普通维修工单只能由维修工程师处理", 403)
        if wo.executor_id and wo.executor_id != actor.id and not _is_system_admin(actor):
            raise AppError("permission_denied", f"该工单已移交给 {wo.assignee}，其他账号不能代为处理", 403)
        if new_status == WO_PROCESSING and not wo.executor_id:
            if _is_system_admin(actor):
                raise AppError("incomplete", "后台开始处理前必须先指派实际执行工程师")
            wo.executor_id = actor.id
            wo.assignee = actor.name
    wo.status = new_status
    # 同步报警处置状态
    alarm = db.get(Alarm, wo.alarm_id) if wo.alarm_id else None
    if alarm:
        if new_status == WO_PROCESSING:
            alarm.status = ALARM_HANDLING
        elif new_status == WO_PENDING_VERIFY:
            if not alarm.recovered_at:
                alarm.recovered_at = _now()
            alarm.status = ALARM_RECOVERED_VERIFY
    db.commit()
    db.refresh(wo)
    return wo


HIGH_RISK_CHECKLIST = ["停机", "断电", "泄压", "挂牌上锁", "主管审批"]


def submit_verification(db: Session, work_order_id: int, payload, actor: User) -> WorkOrder:
    """维修工程师完成处置和现场自检，提交设备主管验收。"""
    wo = db.get(WorkOrder, work_order_id)
    if not wo:
        raise AppError("not_found", f"工单不存在: {work_order_id}", 404)
    legacy_pending = wo.status == WO_PENDING_VERIFY and not all((
        wo.final_root_cause, wo.root_cause_confirmation, wo.actual_repair_action, wo.processing_result,
    ))
    if wo.status != WO_PROCESSING and not legacy_pending:
        raise AppError("invalid_status", f"当前状态 {wo.status} 不能提交验收，必须先开始处理")
    _check_same_site(db, wo, actor)
    if not actor.can_execute:
        raise AppError("permission_denied", "当前账号没有维修执行权限", 403)
    if wo.approval_result == "转专业人员":
        if "专家" not in (actor.role or "") and not _is_system_admin(actor):
            raise AppError("permission_denied", "该工单已转交专家，只能由指定专家提交验收", 403)
    elif not _can_act_as_engineer(actor):
        raise AppError("permission_denied", "普通维修工单只能由维修工程师提交验收", 403)
    if wo.executor_id and wo.executor_id != actor.id and not _is_system_admin(actor):
        raise AppError("permission_denied", f"该工单已由 {wo.assignee} 执行，其他账号不能代为提交", 403)
    if payload.executor_id != actor.id and not _is_system_admin(actor):
        raise AppError("permission_denied", "执行人员必须是当前登录的工程师", 403)

    executor = actor if not _is_system_admin(actor) else db.get(User, payload.executor_id)
    if not executor or not executor.can_execute or executor.role == "系统管理员":
        raise AppError("permission_denied", "请选择具备执行权限的实际工程师或专家", 403)

    _validate_execution_outcome(payload)

    alarm = db.get(Alarm, wo.alarm_id) if wo.alarm_id else None
    checklist = dict(payload.safety_checklist or {})
    # 进入执行阶段前已经由主管审批，系统自动记录，不要求工程师重复勾选。
    checklist["主管审批"] = bool(wo.approver and wo.approval_result in ("同意执行", "转专业人员"))
    if alarm and alarm.severity == "高":
        missing = [item for item in HIGH_RISK_CHECKLIST if not checklist.get(item)]
        if missing:
            raise AppError("incomplete", "高风险工单缺少安全确认：" + "、".join(missing))

    now = _now()
    wo.status = WO_PENDING_VERIFY
    wo.executor_id = executor.id
    wo.assignee = executor.name
    wo.final_root_cause = payload.final_root_cause.strip()
    wo.root_cause_confirmation = payload.root_cause_confirmation.strip()
    wo.actual_repair_action = payload.actual_repair_action.strip()
    wo.post_repair_parameters = json.dumps(
        [p.model_dump() for p in (payload.post_repair_parameters or [])], ensure_ascii=False)
    wo.processing_result = payload.processing_result
    wo.notes = payload.notes
    wo.observation_duration_minutes = payload.observation_duration_minutes
    wo.safety_checklist = json.dumps(checklist, ensure_ascii=False)
    wo.execution_records = json.dumps([{
        "at": now, "executor_id": executor.id, "executor": executor.name,
        "action": payload.actual_repair_action,
        "result": PROCESSING_RESULT_CN.get(payload.processing_result, payload.processing_result),
        "notes": payload.notes,
        "observation_duration_minutes": payload.observation_duration_minutes,
    }], ensure_ascii=False)
    wo.verification = json.dumps({
        "submitted_at": now, "submitted_by": actor.name,
        "root_cause_confirmation": payload.root_cause_confirmation,
        "alarm_recovered": payload.alarm_recovered,
    }, ensure_ascii=False)
    _append_history(wo, {
        "type": "self_verification", "at": now, "user": actor.name,
        "action": "完成维修与现场自检，提交主管验收",
    })
    if alarm:
        if payload.alarm_recovered:
            alarm.status = ALARM_RECOVERED_VERIFY
            if not alarm.recovered_at:
                alarm.recovered_at = now
        else:
            alarm.status = ALARM_HANDLING
    db.commit()
    db.refresh(wo)
    return wo


def verify_submitted_work_order(db: Session, work_order_id: int, payload, actor: User) -> dict:
    """设备主管对工程师自检结果做最终验收或退回。"""
    wo = db.get(WorkOrder, work_order_id)
    if not wo:
        raise AppError("not_found", f"工单不存在: {work_order_id}", 404)
    if wo.status == WO_CLOSED:
        raise AppError("already_closed", "该工单已关闭，请勿重复提交")
    if wo.status != WO_PENDING_VERIFY:
        raise AppError("invalid_status", f"当前状态 {wo.status} 不能验收")
    if not _can_act_as_supervisor(actor) or not actor.can_verify:
        raise AppError("permission_denied", "只有设备主管可以验收维修结果", 403)
    _check_same_site(db, wo, actor)

    if payload.decision == "approved" and wo.processing_result != "recovered":
        result = PROCESSING_RESULT_CN.get(wo.processing_result, wo.processing_result or "未填写")
        raise AppError(
            "invalid_result",
            f"处理结果为「{result}」时不能验收关闭；只能审核进展并继续处理",
        )

    comment = (payload.comment or "").strip()
    if payload.decision == "returned":
        if not comment:
            raise AppError("incomplete", "退回继续处理必须填写原因")
        wo.status = WO_PROCESSING
        wo.verifier_id = None
        progress_review = wo.processing_result != "recovered"
        _append_history(wo, {
            "type": "verification_returned", "at": _now(), "user": actor.name,
            "action": "主管审核处理进展，继续处理" if progress_review else "验收退回，继续处理",
            "comment": comment,
        })
        alarm = db.get(Alarm, wo.alarm_id) if wo.alarm_id else None
        if alarm:
            alarm.status = ALARM_HANDLING
        db.commit()
        return {"work_order_id": wo.id, "status": wo.status, "decision": "returned"}

    if not all((wo.final_root_cause, wo.root_cause_confirmation, wo.actual_repair_action, wo.executor_id)):
        raise AppError("incomplete", "工程师提交的自检结果不完整，不能验收关闭")
    from app.schemas.schemas import WorkOrderComplete
    alarm = db.get(Alarm, wo.alarm_id) if wo.alarm_id else None
    try:
        submitted_verification = json.loads(wo.verification or "{}")
    except (TypeError, ValueError):
        submitted_verification = {}
    complete_payload = WorkOrderComplete(
        final_root_cause=wo.final_root_cause,
        root_cause_confirmation=wo.root_cause_confirmation,
        actual_repair_action=wo.actual_repair_action,
        processing_result=wo.processing_result,
        alarm_recovered=bool(submitted_verification.get(
            "alarm_recovered", bool(alarm and alarm.recovered_at),
        )),
        observation_duration_minutes=wo.observation_duration_minutes,
        executor_id=wo.executor_id,
        verifier_id=actor.id,
        notes=wo.notes or comment,
        post_repair_parameters=json.loads(wo.post_repair_parameters or "[]"),
        safety_checklist=json.loads(wo.safety_checklist or "{}"),
        idempotency_key=payload.idempotency_key,
    )
    _append_history(wo, {
        "type": "acceptance_review", "at": _now(), "user": actor.name,
        "action": "主管验收通过", "comment": comment,
    })
    return complete_work_order(db, work_order_id, complete_payload, actor=actor)


def complete_work_order(db: Session, work_order_id: int, payload, actor: User) -> dict:
    """完成工单：校验 → 关闭工单 → 报警归档（同一事务，幂等）。"""
    wo = db.get(WorkOrder, work_order_id)
    if not wo:
        raise AppError("not_found", f"工单不存在: {work_order_id}", 404)
    if wo.status == WO_CLOSED:
        raise AppError("already_closed", "该工单已关闭，请勿重复提交")
    if wo.status != WO_PENDING_VERIFY:
        raise AppError("invalid_status", f"当前状态 {wo.status} 不能验收关闭，必须先由执行工程师提交完工自检")
    if not _can_act_as_supervisor(actor) or not actor.can_verify:
        raise AppError("permission_denied", "只有设备主管可以验收并关闭工单", 403)
    _check_same_site(db, wo, actor)
    if payload.verifier_id != actor.id:
        raise AppError("permission_denied", "验收人员必须是当前登录的设备主管", 403)

    alarm = db.get(Alarm, wo.alarm_id) if wo.alarm_id else None
    if alarm and alarm.status == ALARM_ARCHIVED:
        raise AppError("already_archived", "该报警已归档，请勿重复提交")
    _validate_execution_outcome(payload)

    # 幂等键去重
    if payload.idempotency_key:
        dup = db.query(WorkOrder).filter(WorkOrder.idempotency_key == payload.idempotency_key).first()
        if dup and dup.id != work_order_id and dup.status == WO_CLOSED:
            raise AppError("duplicate", "重复提交：该幂等键已完成过工单")

    # 人员校验
    executor = db.get(User, payload.executor_id)
    verifier = actor
    if not executor:
        raise AppError("user_not_found", f"执行人员不存在: {payload.executor_id}")
    if alarm and alarm.severity == "高" and payload.executor_id == payload.verifier_id:
        raise AppError("separation_of_duty", "高风险工单执行人与验证人不能为同一人")
    eq = db.get(Equipment, wo.equipment_id)
    if eq and eq.site:
        if executor.site and executor.site != eq.site:
            raise AppError("permission_denied", "执行人员不属于当前工厂")
        if verifier.site and verifier.site != eq.site:
            raise AppError("permission_denied", "验收人员不属于当前工厂")
    if not executor.can_execute:
        raise AppError("permission_denied", f"{executor.name} 无执行权限")

    # 高风险安全清单校验
    if alarm and alarm.severity == "高":
        checklist = payload.safety_checklist or {}
        missing = [item for item in HIGH_RISK_CHECKLIST if not checklist.get(item)]
        if missing:
            raise AppError("incomplete", "高风险工单缺少安全确认：" + "、".join(missing))

    now = _now()
    wo.status = WO_CLOSED
    wo.actual_finish_at = now
    wo.closed_at = now
    wo.executor_id = payload.executor_id
    wo.verifier_id = actor.id
    wo.assignee = executor.name          # 负责人/执行人姓名快照
    wo.final_root_cause = payload.final_root_cause
    wo.root_cause_confirmation = payload.root_cause_confirmation
    wo.actual_repair_action = payload.actual_repair_action
    wo.post_repair_parameters = json.dumps(
        [p.model_dump() for p in (payload.post_repair_parameters or [])], ensure_ascii=False)
    wo.processing_result = payload.processing_result
    wo.notes = payload.notes
    wo.observation_duration_minutes = payload.observation_duration_minutes
    wo.idempotency_key = payload.idempotency_key
    wo.safety_checklist = json.dumps(payload.safety_checklist or {}, ensure_ascii=False)
    wo.execution_records = json.dumps([{
        "at": now, "executor_id": payload.executor_id, "executor": executor.name,
        "action": payload.actual_repair_action,
        "result": PROCESSING_RESULT_CN.get(payload.processing_result, payload.processing_result),
        "notes": payload.notes,
        "observation_duration_minutes": payload.observation_duration_minutes,
    }], ensure_ascii=False)
    _append_history(wo, {
        "type": "verification", "at": now, "user": actor.name,
        "action": "主管验收通过并关闭工单",
    })

    if alarm:
        alarm.work_order_id = work_order_id
        alarm.status = ALARM_ARCHIVED
        alarm.closed_at = now
        alarm.archived_at = now
        alarm.verified_at = now
        if payload.alarm_recovered and not alarm.recovered_at:
            alarm.recovered_at = now
        alarm.final_root_cause = payload.final_root_cause
        alarm.actual_repair_action = payload.actual_repair_action
        alarm.processing_result = payload.processing_result
        alarm.archive_version = 0

    # Mock 演示中没有真实 IoT 回传。用户确认“报警已恢复”后写入维修后快照，
    # 避免工单已关闭但设备卡片仍长期显示报警时的异常参数。
    if alarm and eq and payload.alarm_recovered:
        measured = [
            (p.tag, p.unit, p.value) for p in (payload.post_repair_parameters or [])
            if p.status == "normal"
        ]
        record_recovery_snapshot(db, eq, now, measured or None)

    # 生成结构化维修案例草稿（待审核）
    if alarm and eq:
        db.add(Case(
            equipment_type=eq.device_type, model=eq.model, alarm_code=alarm.alarm_code,
            symptom=alarm.message or alarm.alarm_name, root_cause=payload.final_root_cause,
            verification=payload.root_cause_confirmation, measures=payload.actual_repair_action,
            result=PROCESSING_RESULT_CN.get(payload.processing_result, payload.processing_result),
            recurrence="", review_status="待审核",
        ))

    db.commit()
    return {
        "work_order_id": wo.id, "status": wo.status,
        "alarm_id": alarm.id if alarm else None,
        "alarm_status": alarm.status if alarm else None,
        "archived_at": alarm.archived_at if alarm else None,
    }


def recover_alarm(db: Session, alarm_id: int) -> Alarm:
    """设备参数恢复（IoT 事件），标记已恢复待验证。"""
    alarm = db.get(Alarm, alarm_id)
    if not alarm:
        raise AppError("not_found", f"报警不存在: {alarm_id}", 404)
    from app.core.state import ALARM_CURRENT, ALARM_RECOVERED_VERIFY as RV
    if alarm.status in ALARM_CURRENT and alarm.status != RV:
        alarm.status = RV
    if not alarm.recovered_at:
        alarm.recovered_at = _now()
    if not alarm.cleared_at:
        alarm.cleared_at = alarm.recovered_at
    # 设备运行状态恢复
    eq = db.get(Equipment, alarm.equipment_id)
    if eq:
        record_recovery_snapshot(db, eq, alarm.recovered_at)
    db.commit()
    db.refresh(alarm)
    return alarm
