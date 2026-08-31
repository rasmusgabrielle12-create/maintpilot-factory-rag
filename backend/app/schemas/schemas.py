"""Pydantic 输入输出结构（对齐 PRD v0.2）。"""
from typing import List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field


# ---------- 证据 ----------
class DataEvidence(BaseModel):
    param: str
    source: str = ""
    time_range: str = ""
    start_value: str = ""
    end_value: str = ""
    unit: str = ""
    data_quality: str = "正常"
    trend: str = ""


class RecordEvidence(BaseModel):
    record_type: str = ""       # 保养 / 维修
    date: str = ""
    summary: str = ""
    status: str = ""            # 如"已超期"


class KnowledgeBasis(BaseModel):
    doc_name: str
    version: str = ""
    section: str = ""
    quote: str = ""
    applicable_model: str = ""
    doc_status: str = ""
    review_status: str = ""


class Evidence(BaseModel):
    data: List[DataEvidence] = Field(default_factory=list)
    records: List[RecordEvidence] = Field(default_factory=list)
    knowledge: List[KnowledgeBasis] = Field(default_factory=list)
    opposing: List[str] = Field(default_factory=list)
    gaps: List[str] = Field(default_factory=list)


# ---------- 置信度组件（规则计算，非 LLM 生成） ----------
class ConfidenceComponents(BaseModel):
    data_completeness: int = 0      # 0-100
    knowledge_applicability: int = 0
    case_similarity: int = 0
    verification_completeness: int = 0
    opposing_strength: int = 0
    data_quality_risk: int = 0


class Hypothesis(BaseModel):
    rank: int
    hypothesis: str
    priority: str = "中"
    confidence: str = "低"          # 高/中/低
    confidence_components: ConfidenceComponents = Field(default_factory=ConfidenceComponents)
    confidence_reason: str = ""
    evidence: Evidence = Field(default_factory=Evidence)
    verification_methods: List[str] = Field(default_factory=list)


# ---------- 诊断报告 ----------
class Fact(BaseModel):
    label: str
    value: str


class VerificationStep(BaseModel):
    step: int
    action: str
    purpose: str = ""
    safety: str = ""


class TemporaryMeasure(BaseModel):
    measure: str
    note: str = ""


class HumanConclusion(BaseModel):
    status: str = "待验证"
    assignee: str = ""
    root_cause: str = "尚未确认"


class AgentTrace(BaseModel):
    agent: str
    responsibility: str = ""
    status: str = "已完成"
    output_summary: str = ""


class DiagnosisReport(BaseModel):
    summary: str
    facts: List[Fact] = Field(default_factory=list)
    hypotheses: List[Hypothesis] = Field(default_factory=list)
    evidence_gaps: List[str] = Field(default_factory=list)
    verification_steps: List[VerificationStep] = Field(default_factory=list)
    temporary_measures: List[TemporaryMeasure] = Field(default_factory=list)
    safety_warnings: List[str] = Field(default_factory=list)
    sources: List[str] = Field(default_factory=list)
    agent_trace: List[AgentTrace] = Field(default_factory=list)
    human_conclusion: HumanConclusion = Field(default_factory=HumanConclusion)
    degraded: bool = False
    degrade_level: int = 1            # 1 完整 / 2 规则知识 / 3 设备事实 / 4 人工接管
    degrade_reason: str = ""


# ---------- 报警 ----------
class AlarmCreate(BaseModel):
    equipment_id: int
    alarm_code: str
    alarm_name: Optional[str] = None
    severity: Optional[str] = None
    message: Optional[str] = None
    started_at: Optional[str] = None


class AlarmSimulate(BaseModel):
    equipment_id: int
    alarm_code: str
    scenario_id: Optional[str] = None


class AlarmOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    equipment_id: int
    equipment_model: Optional[str] = None
    alarm_code: str
    alarm_name: Optional[str] = None
    severity: Optional[str] = None
    message: Optional[str] = None
    started_at: str
    cleared_at: Optional[str] = None
    status: Optional[str] = None
    investigation_id: Optional[int] = None
    work_order_id: Optional[int] = None
    equipment_code: Optional[str] = None
    equipment_name: Optional[str] = None
    device_type: Optional[str] = None


# ---------- 调查报告 ----------
class ConfirmRequest(BaseModel):
    assignee: Optional[str] = None
    confirmed_by: Optional[str] = None


class InvestigationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    alarm_id: int
    report: Optional[str] = None
    status: Optional[str] = None
    confidence: Optional[str] = None
    version: Optional[int] = None
    created_at: Optional[str] = None


# ---------- 工单 ----------
class WorkOrderOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    equipment_id: int
    alarm_id: Optional[int] = None
    investigation_id: Optional[int] = None
    title: str
    description: Optional[str] = None
    hypothesis: Optional[str] = None
    plan: Optional[str] = None
    priority: Optional[str] = None
    status: Optional[str] = None
    assignee: Optional[str] = None
    executor_id: Optional[int] = None
    verifier_id: Optional[int] = None
    collaborators: Optional[str] = None
    planned_at: Optional[str] = None
    tools: Optional[str] = None
    spare_parts: Optional[str] = None
    approver: Optional[str] = None
    approval_result: Optional[str] = None
    ai_suggestion: Optional[str] = None
    human_edits: Optional[str] = None
    verification: Optional[str] = None
    processing_result: Optional[str] = None
    notes: Optional[str] = None
    observation_duration_minutes: Optional[int] = None
    closed_at: Optional[str] = None
    final_root_cause: Optional[str] = None
    root_cause_confirmation: Optional[str] = None
    actual_repair_action: Optional[str] = None
    safety_checklist: Optional[str] = None
    created_at: Optional[str] = None
    confirmed_by: Optional[str] = None
    submitted_by: Optional[str] = None
    equipment_name: Optional[str] = None


class WorkOrderEdit(BaseModel):
    title: Optional[str] = None
    description: Optional[str] = None
    plan: Optional[str] = None
    priority: Optional[str] = None
    assignee: Optional[str] = None
    assignee_id: Optional[int] = None
    collaborators: Optional[List[str]] = None
    planned_at: Optional[str] = None
    tools: Optional[List[str]] = None
    spare_parts: Optional[List[str]] = None


class WorkOrderSubmit(BaseModel):
    approver: Optional[str] = None


class WorkOrderApprove(BaseModel):
    approval_result: str          # 同意执行 / 退回修改 / 转专业人员 / 暂不处理
    approver: Optional[str] = None
    comment: Optional[str] = None
    transfer_to: Optional[str] = None
    transfer_user_id: Optional[int] = None
    defer_until: Optional[str] = None


class WorkOrderStatusUpdate(BaseModel):
    status: str


class PostRepairParameter(BaseModel):
    tag: str
    value: float
    unit: str = ""
    status: str = "normal"   # normal / abnormal


class WorkOrderExecutionSubmit(BaseModel):
    final_root_cause: str                         # 最终根因（必填）
    root_cause_confirmation: str                  # 根因确认方式（必填）
    actual_repair_action: str                     # 实际维修措施（必填）
    processing_result: Literal["recovered", "partially_recovered", "unresolved", "transferred"]
    alarm_recovered: bool                         # 报警是否恢复
    observation_duration_minutes: Optional[int] = None
    executor_id: int                              # 执行人 User.id（必填）
    notes: str = ""
    post_repair_parameters: List[PostRepairParameter] = Field(default_factory=list)
    safety_checklist: dict = Field(default_factory=dict)


class WorkOrderComplete(WorkOrderExecutionSubmit):
    verifier_id: int                              # 最终验收人 User.id（必填）
    idempotency_key: Optional[str] = None


class WorkOrderVerification(BaseModel):
    decision: Literal["approved", "returned"]
    comment: str = ""
    idempotency_key: Optional[str] = None


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    role: Optional[str] = None
    site: Optional[str] = None
    can_execute: int = 0
    can_verify: int = 0


class FalsePositiveRequest(BaseModel):
    reason: str
    operator: str = ""


# ---------- 知识库 ----------
class IngestRequest(BaseModel):
    docs_dir: Optional[str] = None


class KnowledgeStats(BaseModel):
    chunk_count: int
    model: str
    index_dir: str
    effective_docs: int = 0
    pending_docs: int = 0
    expired_docs: int = 0
    covered_models: int = 0
