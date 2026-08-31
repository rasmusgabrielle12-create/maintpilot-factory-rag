"""SQLAlchemy 模型（对齐 PRD v0.2 数据模型）。"""
import json
from datetime import datetime

from sqlalchemy import Column, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import relationship

from app.db import Base


def _now():
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


class Equipment(Base):
    __tablename__ = "equipment"

    id = Column(Integer, primary_key=True, autoincrement=True)
    code = Column(String, unique=True, nullable=False)
    name = Column(String, nullable=False)
    device_type = Column(String)          # vfd / hydraulic / motor / air_compressor
    manufacturer = Column(String)
    model = Column(String)
    location = Column(String)
    site = Column(String)                 # 所属工厂
    production_line = Column(String)      # 生产线
    spec = Column(Text)
    supported_alarms = Column(Text)       # JSON: [{"code":"E.OC","name":"过电流"}]
    allowed_params = Column(Text)         # JSON: ["电流","电压","温度","频率"]
    online_status = Column(String, default="在线")   # 在线/离线
    running_status = Column(String)                  # 正常运行/报警中/...
    last_data_at = Column(String)                    # 最后数据时间
    data_quality = Column(String, default="正常")    # 正常/数据异常
    created_at = Column(String, default=_now)

    @property
    def supported_alarm_list(self):
        return json.loads(self.supported_alarms or "[]")

    @property
    def allowed_param_list(self):
        return json.loads(self.allowed_params or "[]")


class Document(Base):
    __tablename__ = "documents"

    id = Column(Integer, primary_key=True, autoincrement=True)
    name = Column(String, unique=True, nullable=False)   # 与入库文件名对应
    doc_type = Column(String)            # 维护手册/报警手册/SOP
    manufacturer = Column(String)
    device_type = Column(String)
    model = Column(String)               # "*" 表示适配该类型所有型号
    alarm_codes = Column(Text)           # JSON 数组，适用报警码
    version = Column(String)
    effective_at = Column(String)
    expired_at = Column(String)
    review_status = Column(String, default="已生效")  # 待解析/待审核/已生效/已作废
    risk_level = Column(String)
    uploader = Column(String)
    reviewer = Column(String)
    created_at = Column(String, default=_now)

    @property
    def alarm_code_list(self):
        return json.loads(self.alarm_codes or "[]")


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True)
    name = Column(String, nullable=False)
    role = Column(String)                # 维修工程师/设备主管/验证员/管理员
    site = Column(String)                # 所属工厂
    can_execute = Column(Integer, default=0)   # 是否有执行权限
    can_verify = Column(Integer, default=0)    # 是否有验证权限


class Alarm(Base):
    __tablename__ = "alarms"

    id = Column(Integer, primary_key=True, autoincrement=True)
    equipment_id = Column(Integer, ForeignKey("equipment.id"), nullable=False)
    equipment_model = Column(String)      # 报警发生时设备型号快照
    alarm_code = Column(String, nullable=False)
    alarm_name = Column(String)
    severity = Column(String)
    message = Column(Text)
    started_at = Column(String, nullable=False)
    cleared_at = Column(String)
    status = Column(String, default="报警中")  # 处置状态（见 core.state）
    template_version = Column(String)     # 报警模板版本
    assigned_user = Column(String)        # 当前负责人
    investigation_id = Column(Integer, ForeignKey("investigations.id"))
    work_order_id = Column(Integer, ForeignKey("work_orders.id"))
    recovered_at = Column(String)         # 设备参数恢复时间
    verified_at = Column(String)          # 验证完成时间
    closed_at = Column(String)            # 处置关闭时间
    archived_at = Column(String)          # 归档时间
    final_root_cause = Column(Text)       # 人工确认的最终根因
    actual_repair_action = Column(Text)   # 实际维修措施
    processing_result = Column(Text)      # 处理结果（recovered/partially_recovered/unresolved/transferred）
    archive_version = Column(Integer, default=0)
    false_positive_reason = Column(Text)  # 确认误报原因

    equipment = relationship("Equipment")


class ParamPoint(Base):
    __tablename__ = "param_points"

    id = Column(Integer, primary_key=True, autoincrement=True)
    equipment_id = Column(Integer, ForeignKey("equipment.id"), nullable=False, index=True)
    ts = Column(String, nullable=False, index=True)
    name = Column(String, nullable=False)
    value = Column(Float)
    unit = Column(String)
    quality = Column(String, default="正常")   # 正常/可疑/过期/缺失/单位异常/传感器故障/来源不可用
    source = Column(String)                    # 数据来源（如 IoT网关01）
    sample_rate = Column(String)               # 采样频率（如 5秒）


class MaintenanceRecord(Base):
    __tablename__ = "maintenance_records"

    id = Column(Integer, primary_key=True, autoincrement=True)
    equipment_id = Column(Integer, ForeignKey("equipment.id"), nullable=False)
    date = Column(String)
    type = Column(String)
    content = Column(Text)
    operator = Column(String)
    period_days = Column(Integer)          # 计划检查周期（天）


class RepairRecord(Base):
    __tablename__ = "repair_records"

    id = Column(Integer, primary_key=True, autoincrement=True)
    equipment_id = Column(Integer, ForeignKey("equipment.id"), nullable=False)
    date = Column(String)
    alarm_code = Column(String)
    symptom = Column(Text)
    cause = Column(Text)
    action = Column(Text)
    result = Column(Text)
    operator = Column(String)
    recurrence = Column(String)            # 是否复发


class Investigation(Base):
    __tablename__ = "investigations"

    id = Column(Integer, primary_key=True, autoincrement=True)
    alarm_id = Column(Integer, ForeignKey("alarms.id"), nullable=False)
    report = Column(Text)                  # JSON 字符串
    status = Column(String, default="待人工确认")
    confidence = Column(String)            # 整体置信度
    version = Column(Integer, default=1)
    created_at = Column(String, default=_now)


class WorkOrder(Base):
    __tablename__ = "work_orders"

    id = Column(Integer, primary_key=True, autoincrement=True)
    equipment_id = Column(Integer, ForeignKey("equipment.id"), nullable=False)
    alarm_id = Column(Integer, ForeignKey("alarms.id"))
    investigation_id = Column(Integer, ForeignKey("investigations.id"))
    title = Column(String, nullable=False)
    description = Column(Text)
    hypothesis = Column(Text)              # JSON
    plan = Column(Text)
    priority = Column(String)
    status = Column(String, default="草稿")
    assignee = Column(String)
    collaborators = Column(String)         # JSON 数组
    planned_at = Column(String)            # 计划完成时间
    tools = Column(String)                 # JSON 数组
    spare_parts = Column(String)           # JSON 数组
    approver = Column(String)
    approval_result = Column(String)       # 同意执行/退回修改/转专业人员/暂不处理
    ai_suggestion = Column(Text)           # JSON：AI 原始建议
    human_edits = Column(Text)             # JSON：人工修改记录
    verification = Column(Text)            # JSON：执行记录/验证结果/最终根因
    created_at = Column(String, default=_now)
    confirmed_by = Column(String)
    verifier_id = Column(Integer)          # 验证人员（User.id）
    executor_id = Column(Integer)          # 执行人员（User.id）
    planned_finish_at = Column(String)     # 计划完成时间
    actual_finish_at = Column(String)      # 实际完成时间
    closed_at = Column(String)             # 关闭时间
    final_root_cause = Column(Text)        # 最终根因
    root_cause_confirmation = Column(Text) # 根因确认方式
    actual_repair_action = Column(Text)    # 实际维修措施
    post_repair_parameters = Column(Text)  # JSON：处理后参数
    processing_result = Column(Text)       # 处理结果（枚举）
    notes = Column(Text)                   # 备注
    observation_duration_minutes = Column(Integer)  # 观察时间（分钟）
    idempotency_key = Column(String)       # 幂等键
    safety_checklist = Column(Text)        # JSON：安全确认清单
    execution_records = Column(Text)       # JSON：执行记录

    equipment = relationship("Equipment")


class Feedback(Base):
    __tablename__ = "feedback"

    id = Column(Integer, primary_key=True, autoincrement=True)
    investigation_id = Column(Integer, ForeignKey("investigations.id"), nullable=False)
    hypothesis_rank = Column(Integer)
    feedback_type = Column(String)
    comment = Column(Text)
    created_at = Column(String, default=_now)


class Case(Base):
    __tablename__ = "cases"

    id = Column(Integer, primary_key=True, autoincrement=True)
    equipment_type = Column(String)
    model = Column(String)
    alarm_code = Column(String)
    symptom = Column(Text)
    root_cause = Column(Text)
    verification = Column(Text)
    measures = Column(Text)
    result = Column(Text)
    recurrence = Column(String)
    review_status = Column(String, default="待审核")
    created_at = Column(String, default=_now)
