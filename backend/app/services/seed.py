"""初始化数据库并写入示例数据（用户 + 设备上下文 + 当前报警 + 历史归档）。"""
import json
from datetime import datetime, timedelta

from app.core.state import ALARM_ARCHIVED, WO_CLOSED
from app.db import Base, SessionLocal, engine
from app.models import (
    Alarm, Equipment, Investigation, MaintenanceRecord, ParamPoint,
    RepairRecord, User, WorkOrder,
)
from app.schemas.schemas import (
    DiagnosisReport, Fact, HumanConclusion, Hypothesis, TemporaryMeasure, VerificationStep,
)
from app.services.knowledge_catalog import sync_document_catalog
from app.services.simulate import alarms_for_device_type, trigger
from app.services.telemetry import record_recovery_snapshot

DEMO_EXPERTS = [
    User(id=41, name="赵工", role="电气专家", site="一厂", can_execute=1, can_verify=0),
    User(id=42, name="陈工", role="机械专家", site="一厂", can_execute=1, can_verify=0),
    User(id=43, name="周工", role="仪表专家", site="一厂", can_execute=1, can_verify=0),
    User(id=44, name="孙工", role="厂家专家", site="一厂", can_execute=1, can_verify=0),
]
SYSTEM_ADMIN_ID = 9000


def ensure_demo_experts():
    """补齐后台管理员与演示专家，并迁移旧的“专家组”负责人。"""
    db = SessionLocal()
    try:
        admin = db.get(User, SYSTEM_ADMIN_ID)
        if not admin:
            admin = User(
                id=SYSTEM_ADMIN_ID, name="系统管理员", role="系统管理员",
                site=None, can_execute=1, can_verify=1,
            )
            db.add(admin)
        else:
            admin.name = "系统管理员"
            admin.role = "系统管理员"
            admin.site = None
            admin.can_execute = 1
            admin.can_verify = 1
        for template in DEMO_EXPERTS:
            if not db.get(User, template.id):
                db.add(User(
                    id=template.id, name=template.name, role=template.role, site=template.site,
                    can_execute=template.can_execute, can_verify=template.can_verify,
                ))
        db.flush()
        # 无损补齐新增报警/项目异常类型；保留用户自己增加的外部报警模板。
        for equipment in db.query(Equipment).all():
            supported = {
                item.get("code"): item
                for item in equipment.supported_alarm_list
                if item.get("code")
            }
            for template in alarms_for_device_type(equipment.device_type):
                supported[template["code"]] = {
                    **supported.get(template["code"], {}), **template,
                }
            equipment.supported_alarms = json.dumps(
                list(supported.values()), ensure_ascii=False,
            )
        sync_document_catalog(db)
        group_to_user = {
            "电气专家组": 41, "机械专家组": 42,
            "仪表自动化组": 43, "设备厂家支持": 44,
        }
        for group, user_id in group_to_user.items():
            expert = db.get(User, user_id)
            rows = db.query(WorkOrder).filter(
                WorkOrder.approval_result == "转专业人员", WorkOrder.assignee == group,
            ).all()
            for wo in rows:
                wo.assignee = expert.name
                wo.executor_id = expert.id
        # 未关闭工单不预绑验收主管；由实际点击“验收通过并关闭”的主管留痕。
        for wo in db.query(WorkOrder).filter(
            WorkOrder.status != WO_CLOSED, WorkOrder.verifier_id.is_not(None),
        ).all():
            wo.verifier_id = None

        # 兼容修复前已关闭的 Mock 工单：若维修验证时间晚于最后参数，补写恢复快照。
        for eq in db.query(Equipment).all():
            has_current_alarm = db.query(Alarm).filter(
                Alarm.equipment_id == eq.id,
                Alarm.status.notin_((ALARM_ARCHIVED, "已确认误报")),
            ).first()
            if has_current_alarm:
                continue
            recovered = db.query(Alarm).filter(
                Alarm.equipment_id == eq.id,
                Alarm.status == ALARM_ARCHIVED,
                Alarm.processing_result == "recovered",
            ).order_by(Alarm.verified_at.desc()).first()
            latest_param = db.query(ParamPoint).filter(
                ParamPoint.equipment_id == eq.id,
            ).order_by(ParamPoint.ts.desc(), ParamPoint.id.desc()).first()
            if recovered and recovered.verified_at and (
                not latest_param or latest_param.ts < recovered.verified_at
            ):
                record_recovery_snapshot(db, eq)
            # 兼容旧模拟器预写的未来异常点：已关闭后仍出现更晚参数时，以关闭结果补写当前恢复快照。
            latest_terminal = db.query(Alarm).filter(
                Alarm.equipment_id == eq.id,
                Alarm.status.in_((ALARM_ARCHIVED, "已确认误报")),
            ).order_by(Alarm.closed_at.desc()).first()
            if latest_terminal and latest_terminal.closed_at and latest_param and (
                latest_param.ts > latest_terminal.closed_at
            ):
                benign_false_positive = (
                    latest_terminal.status == "已确认误报" and
                    (latest_terminal.false_positive_reason or "").startswith((
                        "维护或调试测试触发", "重复或抖动报警",
                    ))
                )
                already_corrected = latest_param.source in {
                    "维修后验证", "误报关闭恢复", "旧数据自动校正",
                }
                if (latest_terminal.processing_result == "recovered" or benign_false_positive) and not already_corrected:
                    # 旧版模拟器可能已写入了晚于当前时钟的异常点。
                    # 沿用最晚时间并依靠自增 id 定序，既覆盖旧点又不继续制造“未来数据”。
                    record_recovery_snapshot(
                        db, eq, latest_param.ts, source="旧数据自动校正",
                    )
        # 早期恢复快照把 50Hz 写在正常范围上限，会触发边界预警；迁移到稳定运行值。
        for point in db.query(ParamPoint).filter(
            ParamPoint.source == "维修后验证",
            ParamPoint.name == "频率",
            ParamPoint.value == 50.0,
        ).all():
            point.value = 48.0
        db.commit()
    finally:
        db.close()


def reset_db():
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)


def _report(hypotheses_text, root_cause):
    return DiagnosisReport(
        summary="综合运行参数、历史维修与知识库形成的诊断报告。",
        facts=[Fact(label="设备", value="见设备档案"), Fact(label="报警", value="见报警信息")],
        hypotheses=[Hypothesis(rank=1, hypothesis=h, priority="高", confidence="中") for h in hypotheses_text],
        verification_steps=[VerificationStep(step=1, action="现场检查并复测关键参数", purpose="确认根因")],
        temporary_measures=[TemporaryMeasure(measure="临时降载运行观察")],
        human_conclusion=HumanConclusion(status="已确认", root_cause=root_cause),
    )


def _archive_record(db, eq, code, t0, root_cause, confirmation, action, executor_id, verifier_id, approver, hypotheses_text):
    trigger(db, eq.id, code, t0)
    alarm = db.query(Alarm).filter(Alarm.equipment_id == eq.id, Alarm.alarm_code == code).first()
    inv = Investigation(
        alarm_id=alarm.id,
        report=_report(hypotheses_text, root_cause).model_dump_json(),
        status="已确认", created_at=t0.strftime("%Y-%m-%d %H:%M:%S"),
    )
    db.add(inv)
    db.flush()

    closed_at = (t0 + timedelta(hours=2)).strftime("%Y-%m-%d %H:%M:%S")
    executor = db.get(User, executor_id)
    verifier = db.get(User, verifier_id)
    wo = WorkOrder(
        equipment_id=eq.id, alarm_id=alarm.id, investigation_id=inv.id,
        title=f"{eq.name} {code} 检查", description="历史维修工单",
        plan="1. 现场检查\n2. 处理\n3. 验证", priority="紧急",
        status=WO_CLOSED, executor_id=executor_id, verifier_id=verifier_id,
        assignee=executor.name if executor else None,
        approver=approver, approval_result="同意执行",
        actual_finish_at=closed_at, closed_at=closed_at,
        final_root_cause=root_cause, root_cause_confirmation=confirmation,
        actual_repair_action=action, processing_result="recovered",
        observation_duration_minutes=30, notes="处理后连续运行30分钟，未再次报警",
        created_at=t0.strftime("%Y-%m-%d %H:%M:%S"), confirmed_by=executor.name if executor else None,
    )
    db.add(wo)
    db.flush()

    alarm.status = ALARM_ARCHIVED
    alarm.archived_at = closed_at
    alarm.closed_at = closed_at
    alarm.recovered_at = closed_at
    alarm.cleared_at = closed_at
    alarm.verified_at = closed_at
    alarm.investigation_id = inv.id
    alarm.work_order_id = wo.id
    alarm.final_root_cause = root_cause
    alarm.actual_repair_action = action
    alarm.processing_result = "recovered"
    alarm.assigned_user = executor.name if executor else None
    alarm.archive_version = 0

    # 归档设备写入新鲜正常参数（now），使其设备状态为“正常”，旧参数仅作历史参考
    record_recovery_snapshot(db, eq)
    db.commit()


def seed():
    reset_db()
    db = SessionLocal()
    try:
        # ---- 用户 ----
        db.add_all([
            User(id=11, name="张工", role="维修工程师", site="一厂", can_execute=1, can_verify=0),
            User(id=12, name="李工", role="维修工程师", site="一厂", can_execute=1, can_verify=0),
            User(id=13, name="王工", role="维修工程师", site="一厂", can_execute=1, can_verify=0),
            User(id=21, name="李主管", role="设备主管", site="一厂", can_execute=0, can_verify=1),
            User(id=22, name="张主管", role="设备主管", site="一厂", can_execute=0, can_verify=1),
            User(id=23, name="王主管", role="设备主管", site="一厂", can_execute=0, can_verify=1),
            User(id=41, name="赵工", role="电气专家", site="一厂", can_execute=1, can_verify=0),
            User(id=42, name="陈工", role="机械专家", site="一厂", can_execute=1, can_verify=0),
            User(id=43, name="周工", role="仪表专家", site="一厂", can_execute=1, can_verify=0),
            User(id=44, name="孙工", role="厂家专家", site="一厂", can_execute=1, can_verify=0),
        ])

        def eq(code, name, dtype, mfr, model, location, site, line, params):
            e = Equipment(
                code=code, name=name, device_type=dtype, manufacturer=mfr, model=model,
                location=location, site=site, production_line=line, spec="",
                supported_alarms=json.dumps(alarms_for_device_type(dtype), ensure_ascii=False),
                allowed_params=json.dumps(params, ensure_ascii=False),
                online_status="在线", running_status="正常运行",
                last_data_at=datetime.now().strftime("%Y-%m-%d %H:%M:%S"), data_quality="正常",
            )
            db.add(e)
            return e

        vfd = eq("EQ-001", "挤出机变频器1#", "vfd", "汇川技术", "VFD-110KW", "挤出车间", "一厂", "挤出产线", ["电流", "电压", "温度", "频率"])
        hyd = eq("EQ-002", "液压站1#", "hydraulic", "某液压机械", "YS-250", "冲压车间", "一厂", "冲压产线", ["系统压力", "油温", "油位"])
        motor = eq("EQ-003", "主传动电机1#", "motor", "某电机厂", "YE3-315", "挤出车间", "一厂", "挤出产线", ["温度", "电流", "振动"])
        air = eq("EQ-004", "空压机1#", "air_compressor", "Atlas Copco", "GA75", "动力站A区", "一厂", "动力站", ["排气压力", "排气温度", "油压", "电机电流"])
        db.commit()

        sync_document_catalog(db)

        # 当前报警
        trigger(db, vfd.id, "E.OC", datetime.now() - timedelta(minutes=8))
        trigger(db, air.id, "PRES-LOW", datetime.now() - timedelta(minutes=40))

        # 历史归档
        _archive_record(db, hyd, "SYS-P-LOW", datetime.now() - timedelta(days=2),
                        root_cause="溢流阀弹簧疲劳，调定值漂移",
                        confirmation="系统压力持续下降，更换溢流阀后恢复",
                        action="更换溢流阀并重新调压",
                        executor_id=12, verifier_id=23, approver="张主管",
                        hypotheses_text=["溢流阀调压弹簧疲劳", "油泵内泄", "系统外泄漏"])
        _archive_record(db, motor, "M-OVERHEAT", datetime.now() - timedelta(days=3),
                        root_cause="通风道积尘堵塞，散热不良",
                        confirmation="清理风道后温度恢复",
                        action="清理风道与散热筋",
                        executor_id=13, verifier_id=21, approver="张主管",
                        hypotheses_text=["通风道积尘堵塞", "轴承损坏", "绕组匝间短路"])

        db.add_all([
            MaintenanceRecord(equipment_id=vfd.id, date="2025-08-10", type="季度保养",
                              content="清理散热风道、紧固端子", operator="张工", period_days=90),
            MaintenanceRecord(equipment_id=air.id, date="2025-05-10", type="过滤器检查",
                              content="检查进气过滤器压差", operator="李工", period_days=90),
            RepairRecord(equipment_id=vfd.id, date="2025-06-15", alarm_code="E.OC",
                         symptom="过流跳闸", cause="输出电缆绝缘老化", action="更换电缆",
                         result="恢复", operator="张工", recurrence="否"),
        ])
        db.commit()
        return {"equipment": 4, "users": 10, "current_alarms": 2, "archives": 2, "documents": 3}
    finally:
        db.close()


if __name__ == "__main__":
    r = seed()
    print("✅ 示例数据已写入：", r)
