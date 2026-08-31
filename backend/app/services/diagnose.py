"""诊断生成：降级评估 + 证据组装 + 规则置信度 + 正确拒答 + LLM/mock 推理。"""
import json
import re
import time
from pathlib import Path
from typing import Callable, Iterator, Optional

from app.core.config import settings
from app.services.agent_config import (
    get_agent_config, load_agent_config, load_agent_prompt, resolve_agent_runtime,
)
from app.schemas.schemas import (
    AgentTrace,
    ConfidenceComponents,
    DataEvidence,
    DiagnosisReport,
    Evidence,
    Fact,
    HumanConclusion,
    Hypothesis,
    KnowledgeBasis,
    RecordEvidence,
    TemporaryMeasure,
    VerificationStep,
)

PROMPT_DIR = Path(__file__).resolve().parent / "prompts"
SYSTEM_PROMPT = (PROMPT_DIR / "diagnose_system.txt").read_text(encoding="utf-8")
REASONING_SCHEMA = (PROMPT_DIR / "reasoning_schema.txt").read_text(encoding="utf-8")
ORCHESTRATOR_SCHEMA = """{
  "proceed": true,
  "execution_order": ["alarm_overview", "candidate_cause", "verification_disposition"],
  "focus": ["本次调查重点"],
  "constraints": ["必须遵守的证据或安全约束"],
  "stop_reason": "proceed=false 时说明停止原因"
}"""

ALARM_OVERVIEW_SCHEMA = """{
  "overview_summary": "只概括输入中确认的报警与参数事实",
  "confirmed_facts": ["可直接追溯到输入的事实"],
  "data_gaps": ["影响后续诊断的数据缺口"],
  "knowledge_refs": [1, 2]
}"""

CANDIDATE_CAUSE_SCHEMA = """{
  "summary_draft": "基于证据的诊断范围说明",
  "hypotheses": [
    {
      "rank": 1,
      "hypothesis": "具体待验证故障机制",
      "priority": "高/中/低",
      "knowledge_refs": [1, 3],
      "opposing_evidence": ["当前反对证据"],
      "verification_gaps": ["仍缺少的验证证据"]
    }
  ]
}"""

VERIFICATION_DISPOSITION_SCHEMA = """{
  "verification_steps": [
    {"step": 1, "action": "验证动作", "purpose": "验证目的", "safety": "安全条件"}
  ],
  "temporary_measures": [{"measure": "临时措施", "note": "限制条件"}],
  "safety_warnings": ["整体安全警告"]
}"""

DEVICE_TYPE_CN = {
    "vfd": "变频器", "hydraulic": "液压系统",
    "motor": "电机", "air_compressor": "空压机",
}

_client = None


def _get_client():
    global _client
    if _client is None:
        from openai import OpenAI
        _client = OpenAI(
            api_key=settings.llm_api_key,
            base_url=settings.llm_base_url,
            timeout=settings.llm_timeout_seconds,
            max_retries=0,
        )
    return _client


# ==================== 上下文渲染 ====================
def render_context(ctx: dict) -> str:
    alarm, eq = ctx["alarm"], ctx["equipment"]
    parts = [
        "【报警信息】\n"
        f"报警码：{alarm.get('alarm_code')}  名称：{alarm.get('alarm_name') or ''}\n"
        f"严重程度：{alarm.get('severity') or ''}  发生时间：{alarm.get('started_at')}\n"
        f"原始信息：{alarm.get('message') or ''}",
        "【设备档案】\n"
        f"设备编号：{eq.get('code')}  名称：{eq.get('name')}  型号：{eq.get('model') or ''}\n"
        f"类型：{DEVICE_TYPE_CN.get(eq.get('device_type'), eq.get('device_type') or '')}  "
        f"厂商：{eq.get('manufacturer') or ''}  位置：{eq.get('location') or ''}",
        "【报警前后运行参数】\n" + (ctx.get("params_summary") or "无参数数据"),
    ]

    maint = ctx.get("maintenance") or []
    parts.append("【近期保养记录】\n" + (
        "\n".join(f"- [{m['date']}] {m.get('type') or ''}：{m.get('content') or ''}" for m in maint)
        if maint else "无"))

    repairs = ctx.get("repairs") or []
    parts.append("【历史维修记录】\n" + (
        "\n".join(f"- [{r['date']}] {r.get('alarm_code') or '-'} 现象：{r.get('symptom') or '-'} "
                  f"原因：{r.get('cause') or '-'} 处理：{r.get('action') or '-'}" for r in repairs)
        if repairs else "无"))

    kd = ctx.get("knowledge") or []
    parts.append("【知识库检索结果】\n" + (
        "\n\n".join(f"[{i+1}] {k['meta'].get('source')}（{k['meta'].get('section') or ''}）\n{k['text'][:900]}"
                    for i, k in enumerate(kd)) if kd else "无（未找到适用文档）"))

    return "\n\n".join(parts)


# ==================== 降级评估（四级） ====================
def assess_degradation(ctx: dict) -> tuple:
    """返回 (degrade_level, reason)。"""
    alarm, eq = ctx["alarm"], ctx["equipment"]
    params = ctx.get("params_raw") or []
    applicable_docs = ctx.get("applicable_docs") or []

    if not eq.get("model"):
        return 4, "设备型号缺失，无法确认适用知识范围，转交专业工程师。"
    if not params:
        return 4, "未获取到报警前后运行参数，数据不足，转交专业工程师。"

    # 数据质量检查
    bad = [p for p in params if p.get("quality") not in ("正常", None)]
    if bad:
        return 4, f"存在 {len(bad)} 条质量异常数据，无法作为可靠事实使用，转交专业工程师。"

    if not applicable_docs:
        return 3, (
            f"当前知识库没有找到适用于 {eq.get('model')} 的有效维修资料。\n"
            "系统只能展示已确认的设备参数，暂时无法生成可靠的维修步骤。\n"
            "建议：1. 转交维修工程师；2. 补充维护手册；3. 由知识管理员审核后重新调查。"
        )

    return 1, ""


# ==================== 已确认事实 ====================
def _build_facts(ctx: dict) -> list:
    alarm, eq = ctx["alarm"], ctx["equipment"]
    facts = [
        Fact(label="设备", value=f"{eq.get('name')}（{eq.get('model') or '-'}）"),
        Fact(label="设备类型", value=DEVICE_TYPE_CN.get(eq.get("device_type"), eq.get("device_type") or "-")),
        Fact(label="报警", value=f"{alarm.get('alarm_code')} {alarm.get('alarm_name') or ''}"),
        Fact(label="发生时间", value=alarm.get("started_at")),
        Fact(label="当前状态", value="报警持续中" if alarm.get("status") == "active" else "已恢复"),
    ]
    for line in (ctx.get("params_summary") or "").splitlines()[:6]:
        facts.append(Fact(label="参数事实", value=line))
    for m in (ctx.get("maintenance") or []):
        if m.get("period_days"):
            facts.append(Fact(label="保养状态", value=f"{m.get('type')} 上次 {m.get('date')}，周期 {m.get('period_days')} 天，已超期"))
    return facts


# ==================== 证据组装（规则） ====================
def _top_param_evidence(params, top_n=2) -> list:
    if not params:
        return []
    by_name = {}
    for p in params:
        by_name.setdefault(p["name"], []).append(p)
    rows = []
    for name, arr in by_name.items():
        arr.sort(key=lambda x: x["ts"])
        before = [p["value"] for p in arr if p["value"] is not None]
        if len(before) < 2:
            continue
        rows.append({
            "param": name,
            "unit": arr[0].get("unit") or "",
            "start_value": f"{before[0]:.2f}",
            "end_value": f"{before[-1]:.2f}",
            "trend": "上升" if before[-1] > before[0] else "下降" if before[-1] < before[0] else "平稳",
            "change": abs(before[-1] - before[0]),
            "source": arr[0].get("source") or "",
            "data_quality": arr[0].get("quality") or "正常",
        })
    rows.sort(key=lambda r: -r["change"])
    out = []
    for r in rows[:top_n]:
        out.append(DataEvidence(
            param=r["param"], source=r["source"], unit=r["unit"],
            start_value=r["start_value"], end_value=r["end_value"],
            trend=r["trend"], data_quality=r["data_quality"],
            time_range="报警前 30 分钟",
        ))
    return out


def _build_evidence(
    ctx: dict, rank: int, knowledge_refs=None, opposing=None, verification_gaps=None,
) -> Evidence:
    alarm_code = ctx["alarm"]["alarm_code"]
    ev = Evidence()

    # 知识依据：优先使用模型明确返回的检索编号；无编号时按候选原因轮换，避免每项重复。
    knowledge = ctx.get("knowledge") or []
    selected = []
    for ref in knowledge_refs or []:
        try:
            idx = int(ref) - 1
        except (TypeError, ValueError):
            continue
        if 0 <= idx < len(knowledge) and knowledge[idx] not in selected:
            selected.append(knowledge[idx])
    if not selected and knowledge:
        start = max(0, (max(rank, 1) - 1) * 2) % len(knowledge)
        selected = [knowledge[(start + offset) % len(knowledge)] for offset in range(min(3, len(knowledge)))]

    for k in selected[:3]:
        meta = k.get("meta", {})
        controlled = (ctx.get("doc_index") or {}).get(meta.get("source", ""), {})
        ev.knowledge.append(KnowledgeBasis(
            doc_name=meta.get("source", ""), section=meta.get("section", ""),
            quote=k.get("text", "")[:240], applicable_model=ctx["equipment"].get("model", ""),
            version=controlled.get("version", ""), doc_status="有效",
            review_status=controlled.get("review_status", "已审核"),
        ))
    # 记录证据：历史维修（同报警码）+ 保养超期
    for r in (ctx.get("repairs") or []):
        if r.get("alarm_code") == alarm_code:
            ev.records.append(RecordEvidence(
                record_type="维修", date=r.get("date") or "",
                summary=f"{r.get('cause') or r.get('symptom') or ''}",
            ))
    for m in (ctx.get("maintenance") or []):
        if m.get("period_days"):
            ev.records.append(RecordEvidence(
                record_type="保养", date=m.get("date") or "",
                summary=m.get("content") or "", status="已超期",
            ))
    # 数据证据
    ev.data = _top_param_evidence(ctx.get("params_raw") or [])
    # 证据缺口
    ev.opposing = [str(item) for item in (opposing or []) if str(item).strip()]
    ev.gaps = [str(item) for item in (verification_gaps or []) if str(item).strip()]
    if not ev.gaps:
        ev.gaps = [
            "尚未完成现场检查与独立仪表复测",
            "尚未获得关键部件的专项检测数据",
        ]
    return ev


# ==================== 置信度（规则） ====================
def _compute_confidence(ctx: dict, evidence: Evidence):
    allowed = len(ctx["equipment"].get("allowed_params") or [])
    found = len({p["name"] for p in (ctx.get("params_raw") or [])})
    data_completeness = min(100, int(found / max(allowed, 1) * 100)) if allowed else 0
    knowledge_applicability = 100 if ctx.get("applicable_docs") else 0
    matching = [r for r in (ctx.get("repairs") or []) if r.get("alarm_code") == ctx["alarm"]["alarm_code"]]
    case_similarity = 65 if matching else 30
    verification_completeness = 0
    opposing_strength = 0
    bad = [p for p in (ctx.get("params_raw") or []) if p.get("quality") not in ("正常", None)]
    data_quality_risk = 30 if bad else 0

    components = ConfidenceComponents(
        data_completeness=data_completeness,
        knowledge_applicability=knowledge_applicability,
        case_similarity=case_similarity,
        verification_completeness=verification_completeness,
        opposing_strength=opposing_strength,
        data_quality_risk=data_quality_risk,
    )
    score = (
        data_completeness * 0.25 + knowledge_applicability * 0.30
        + case_similarity * 0.20 + verification_completeness * 0.15
        - opposing_strength * 0.10 - data_quality_risk * 0.20
    )
    score = max(0, min(100, score))
    # 缺少现场验证不得显示高置信度
    if verification_completeness < 30:
        score = min(score, 60)
    level = "高" if score >= 70 else "中" if score >= 40 else "低"
    reason = (
        f"数据完整度 {data_completeness}%、知识适用性 {knowledge_applicability}%、"
        f"案例相似度 {case_similarity}%、现场验证完成度 {verification_completeness}%。"
        "尚未完成现场验证，因此不能提升为高置信度。"
    )
    return components, level, reason


# ==================== 推理（mock / LLM） ====================
def _mock_reasoning(ctx: dict) -> dict:
    alarm = ctx["alarm"]
    code, name = alarm.get("alarm_code", ""), alarm.get("alarm_name") or ""
    repairs = [r for r in (ctx.get("repairs") or []) if r.get("alarm_code") == code]
    knowledge = ctx.get("knowledge") or []

    hypotheses = []
    if repairs:
        hypotheses.append({"rank": 1, "hypothesis": repairs[0].get("cause") or repairs[0].get("symptom"), "priority": "高", "knowledge_refs": [1, 2]})
    elif knowledge:
        sec = knowledge[0]["meta"].get("section") or name
        hypotheses.append({"rank": 1, "hypothesis": f"{sec}相关的典型故障（需现场验证）", "priority": "高", "knowledge_refs": [1, 2]})
    else:
        hypotheses.append({"rank": 1, "hypothesis": f"{name}（{code}）相关部件异常", "priority": "中"})
    if len(knowledge) > 1:
        hypotheses.append({"rank": 2, "hypothesis": knowledge[1]["meta"].get("section") or "关联部件故障", "priority": "中", "knowledge_refs": [3, 4]})
    hypotheses.append({"rank": len(hypotheses) + 1, "hypothesis": "传感器或仪表读数异常", "priority": "低", "knowledge_refs": [5, 6]})

    return {
        "summary": f"针对 {ctx['equipment'].get('name')} 的「{name}」报警，综合运行参数、历史维修与知识库形成 {len(hypotheses)} 个待验证候选原因。",
        "hypotheses": hypotheses,
        "verification_steps": [
            {"step": 1, "action": "断开主电源并挂牌上锁，完成放电/泄压", "purpose": "保证检修安全", "safety": "防止触电/机械伤害"},
            {"step": 2, "action": f"按知识库流程检查 {name} 相关部件与接线", "purpose": "定位故障点", "safety": ""},
            {"step": 3, "action": "使用独立仪表复测关键参数", "purpose": "排除传感器误差", "safety": ""},
        ],
        "temporary_measures": [
            {"measure": "若不影响安全，可先降载运行观察", "note": "若再次报警立即停机"},
        ],
        "safety_warnings": ["检修前必须断电、验电、挂牌上锁", "高温/高压部件待冷却或泄压后再操作"],
    }


def parse_json(text: str) -> dict:
    text = (text or "").strip()
    m = re.search(r"```(?:json)?\s*(\{.*\})\s*```", text, re.DOTALL)
    if m:
        text = m.group(1)
    else:
        start, end = text.find("{"), text.rfind("}")
        if start != -1 and end != -1:
            text = text[start:end + 1]
    return json.loads(text)


def _call_agent_json(
    system_prompt: str, user_content: str, schema: str,
    model: str = None, temperature: float = 0.1, agent_config: dict = None,
) -> dict:
    """调用一个职责受限的 Agent，并强制返回 JSON。"""
    owns_client = False
    if agent_config:
        from openai import OpenAI
        runtime = resolve_agent_runtime(agent_config)
        client = OpenAI(
            api_key=runtime["api_key"],
            base_url=runtime["base_url"],
            timeout=settings.llm_timeout_seconds,
            max_retries=0,
        )
        owns_client = True
        model = runtime["model"]
        temperature = runtime["temperature"]
    else:
        client = _get_client()
    messages = [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_content + f"\n\n严格按以下 JSON 格式输出：\n{schema}"},
    ]
    last_err = None
    try:
        for attempt in range(2):
            kwargs = {
                "model": model or settings.llm_model,
                "messages": messages,
                "temperature": temperature,
                # 这些 Agent 只需要结构化 JSON。DeepSeek V4 默认开启思考模式时，
                # 复杂提示可能把整段输出预算耗在 reasoning_content，最终 content
                # 为空并一直等到请求超时。显式关闭思考模式可避免页面看似卡住。
                "extra_body": {"thinking": {"type": "disabled"}},
            }
            if attempt == 0:
                kwargs["response_format"] = {"type": "json_object"}
            try:
                response = client.chat.completions.create(**kwargs)
                choice = response.choices[0]
                content = choice.message.content
                if not content or not content.strip():
                    raise ValueError(
                        f"模型正文为空（finish_reason={choice.finish_reason or 'unknown'}）"
                    )
                return parse_json(content)
            except Exception as exc:  # noqa: BLE001
                last_err = exc
        raise ValueError(f"Agent 调用失败：{last_err}")
    finally:
        if owns_client:
            client.close()


def _build_evidence_packet(ctx: dict) -> dict:
    """确定性构造事实和引用注册表，供报警概览 Agent 使用并接受后置门禁。"""
    registry = []
    for idx, item in enumerate(ctx.get("knowledge") or [], start=1):
        meta = item.get("meta", {})
        source = meta.get("source", "")
        controlled = (ctx.get("doc_index") or {}).get(source, {})
        registry.append({
            "ref": idx,
            "source": source,
            "section": meta.get("section", ""),
            "version": controlled.get("version", ""),
            "doc_type": controlled.get("doc_type", ""),
            "excerpt": item.get("text", "")[:500],
        })
    return {
        "equipment": ctx.get("equipment") or {},
        "alarm": ctx.get("alarm") or {},
        "params_summary": ctx.get("params_summary") or "无参数数据",
        "maintenance": ctx.get("maintenance") or [],
        "repairs": ctx.get("repairs") or [],
        "knowledge_registry": registry,
        "evidence_rules": [
            "knowledge_refs 只能引用知识注册表中存在的编号",
            "模拟案例只能解释机制，不代表本设备真实历史",
            "所有候选原因必须保留现场验证缺口",
        ],
    }


def _sanitize_hypotheses(draft: dict, knowledge_count: int, gates: dict = None) -> list:
    """确定性引用门禁：删除无引用、空泛或结构不完整的候选原因。"""
    gates = gates or {}
    min_refs = int(gates.get("min_knowledge_refs_per_cause", 1))
    require_opposing = bool(gates.get("require_opposing_evidence", True))
    require_gaps = bool(gates.get("require_verification_gap", True))
    max_causes = int(gates.get("max_candidate_causes", 5))
    cleaned = []
    for item in draft.get("hypotheses") or []:
        hypothesis = str(item.get("hypothesis") or "").strip()
        refs = []
        for ref in item.get("knowledge_refs") or []:
            try:
                value = int(ref)
            except (TypeError, ValueError):
                continue
            if 1 <= value <= knowledge_count and value not in refs:
                refs.append(value)
        opposing = [str(value).strip() for value in item.get("opposing_evidence") or [] if str(value).strip()]
        gaps = [str(value).strip() for value in item.get("verification_gaps") or [] if str(value).strip()]
        if (
            not hypothesis or len(refs) < min_refs
            or (require_opposing and not opposing)
            or (require_gaps and not gaps)
        ):
            continue
        cleaned.append({
            "rank": len(cleaned) + 1,
            "hypothesis": hypothesis,
            "priority": item.get("priority") if item.get("priority") in ("高", "中", "低") else "中",
            "knowledge_refs": refs[:3],
            "opposing_evidence": opposing[:4],
            "verification_gaps": gaps[:1],
        })
        if len(cleaned) == max_causes:
            break
    return cleaned


def _sanitize_verification(draft: dict, gates: dict = None) -> dict:
    """清理安全 Agent 输出，保留可审计的有限步骤。"""
    gates = gates or {}
    max_steps = int(gates.get("max_verification_steps", 3))
    prohibited = [str(value) for value in gates.get("prohibited_action_patterns") or []]
    steps = []
    for item in draft.get("verification_steps") or []:
        action = str(item.get("action") or "").strip()
        if not action or any(pattern in action for pattern in prohibited):
            continue
        steps.append({
            "step": len(steps) + 1,
            "action": action,
            "purpose": str(item.get("purpose") or "").strip(),
            "safety": str(item.get("safety") or "").strip(),
        })
        if len(steps) == max_steps:
            break
    measures = [
        {
            "measure": str(item.get("measure") or "").strip(),
            "note": str(item.get("note") or "").strip(),
        }
        for item in (draft.get("temporary_measures") or [])
        if str(item.get("measure") or "").strip()
    ][:2]
    warnings = [str(item).strip() for item in draft.get("safety_warnings") or [] if str(item).strip()][:3]
    return {"verification_steps": steps, "temporary_measures": measures, "safety_warnings": warnings}


def _sanitize_overview(draft: dict, knowledge_count: int) -> dict:
    summary = str(draft.get("overview_summary") or "").strip()
    facts = [str(item).strip() for item in draft.get("confirmed_facts") or [] if str(item).strip()][:10]
    gaps = [str(item).strip() for item in draft.get("data_gaps") or [] if str(item).strip()][:3]
    refs = []
    for ref in draft.get("knowledge_refs") or []:
        try:
            value = int(ref)
        except (TypeError, ValueError):
            continue
        if 1 <= value <= knowledge_count and value not in refs:
            refs.append(value)
    if not summary or not facts or not refs:
        raise ValueError("报警概览 Agent 输出未通过事实与引用门禁")
    return {
        "overview_summary": summary,
        "confirmed_facts": facts,
        "data_gaps": gaps,
        "knowledge_refs": refs,
    }


def _effective_model_name(agent: dict) -> str:
    return settings.llm_model if agent.get("model") == "inherit" else str(agent.get("model") or "未配置")


def _multi_agent_reasoning(
    ctx: dict,
    progress: Optional[Callable[[str, str], None]] = None,
) -> dict:
    """总控 Agent：报警概览 → 候选原因 → 验证与处置 → 确定性合并。"""
    config = load_agent_config()
    orchestrator = config.get("orchestrator") or {}
    gates = orchestrator.get("gates") or {}
    if not orchestrator.get("enabled", False):
        raise ValueError("总控 Agent 未启用")
    overview_agent = get_agent_config("alarm_overview", config)
    cause_agent = get_agent_config("candidate_cause", config)
    disposition_agent = get_agent_config("verification_disposition", config)
    for agent in (overview_agent, cause_agent, disposition_agent):
        if not agent.get("enabled", False):
            raise ValueError(f"{agent.get('name') or agent.get('id')} 未启用")

    def emit(stage: str, message: str):
        if progress:
            progress(stage, message)

    context_text = render_context(ctx)
    # 总控只负责编排与门禁，使用确定性状态机，避免一次无必要的模型等待。
    expected_order = orchestrator.get("execution_order") or []
    orchestration_plan = {
        "proceed": True,
        "execution_order": expected_order,
        "focus": ["核对报警事实、知识引用、反对证据与安全边界"],
        "constraints": ["最终根因必须由工程师确认"],
        "stop_reason": "",
    }
    emit("orchestrator", "总控正在检查任务状态、执行顺序和安全门禁")

    # 第 1 页：报警概览 Agent 调用独立模型，输出再经过事实与引用门禁。
    emit("alarm_overview", "报警概览 Agent 正在整理设备、报警、参数和知识证据")
    evidence_packet = _build_evidence_packet(ctx)
    overview_draft = _call_agent_json(
        load_agent_prompt(overview_agent), context_text, ALARM_OVERVIEW_SCHEMA,
        agent_config=overview_agent,
    )
    overview = _sanitize_overview(
        overview_draft, len(evidence_packet["knowledge_registry"]),
    )
    evidence_packet["agent_overview"] = overview

    # 第 2 页：候选原因 Agent 只能使用编号知识生成候选原因。
    emit("candidate_cause", "候选原因 Agent 正在生成带引用和反对证据的待验证原因")
    cause_context = (
        context_text
        + "\n\n【总控 Agent 调查约束】\n"
        + json.dumps(orchestration_plan, ensure_ascii=False)
        + "\n\n【报警概览 Agent 已通过门禁的输出】\n"
        + json.dumps(overview, ensure_ascii=False)
    )
    diagnosis_draft = _call_agent_json(
        load_agent_prompt(cause_agent), cause_context, CANDIDATE_CAUSE_SCHEMA,
        agent_config=cause_agent,
    )
    hypotheses = _sanitize_hypotheses(
        diagnosis_draft, len(evidence_packet["knowledge_registry"]), gates,
    )
    min_causes = int(gates.get("min_candidate_causes", 2))
    if len(hypotheses) < min_causes:
        raise ValueError(f"候选原因 Agent 通过总控引用门禁的原因少于 {min_causes} 项")

    # 第 3 页：验证与处置 Agent 只接收已经通过门禁的候选原因。
    emit("verification_disposition", "验证与处置 Agent 正在生成验证顺序和安全条件")
    disposition_context = (
        context_text
        + "\n\n【总控 Agent 已通过门禁的候选原因】\n"
        + json.dumps(hypotheses, ensure_ascii=False)
    )
    verification_draft = _call_agent_json(
        load_agent_prompt(disposition_agent), disposition_context,
        VERIFICATION_DISPOSITION_SCHEMA,
        agent_config=disposition_agent,
    )
    verification = _sanitize_verification(verification_draft, gates)
    min_steps = int(gates.get("min_verification_steps", 2))
    if len(verification["verification_steps"]) < min_steps:
        raise ValueError(f"验证与处置 Agent 通过总控安全门禁的步骤少于 {min_steps} 项")

    alarm = ctx.get("alarm") or {}
    equipment = ctx.get("equipment") or {}
    summary = (
        f"总控 Agent 已按报警概览、候选原因、验证与处置三个阶段完成调查。"
        f"针对 {equipment.get('name') or '当前设备'} 的 {alarm.get('alarm_code') or ''} "
        f"{alarm.get('alarm_name') or ''}，共有 {len(hypotheses)} 项待验证候选原因通过引用门禁，"
        f"形成 {len(verification['verification_steps'])} 项现场验证步骤；最终根因仍须由工程师确认。"
    )
    return {
        "summary": summary,
        "hypotheses": hypotheses,
        "verification_steps": verification["verification_steps"],
        "temporary_measures": verification["temporary_measures"],
        "safety_warnings": verification["safety_warnings"],
        "_overview_gaps": overview["data_gaps"],
        "_agent_trace": [
            {
                "agent": orchestrator.get("name", "总控 Agent"),
                "responsibility": orchestrator.get("responsibility", "调度与门禁"),
                "status": "已通过",
                "output_summary": (
                    "确定性总控已锁定三个业务 Agent 的执行顺序和安全门禁"
                ),
            },
            {
                "agent": overview_agent.get("name", "报警概览 Agent"),
                "responsibility": overview_agent.get("responsibility", "整理报警事实"),
                "status": "已通过",
                "output_summary": (
                    f"模型 {_effective_model_name(overview_agent)} 已整理 "
                    f"{len(evidence_packet['knowledge_registry'])} 个知识块，"
                    f"覆盖 {len({item['source'] for item in evidence_packet['knowledge_registry']})} 份文档"
                ),
            },
            {
                "agent": cause_agent.get("name", "候选原因 Agent"),
                "responsibility": cause_agent.get("responsibility", "生成候选原因"),
                "status": "已通过",
                "output_summary": (
                    f"模型 {_effective_model_name(cause_agent)} 输出经引用门禁后，"
                    f"保留 {len(hypotheses)} 项待验证候选原因"
                ),
            },
            {
                "agent": disposition_agent.get("name", "验证与处置 Agent"),
                "responsibility": disposition_agent.get("responsibility", "生成验证与处置计划"),
                "status": "已通过",
                "output_summary": (
                    f"模型 {_effective_model_name(disposition_agent)} 输出经安全门禁后，"
                    f"保留 {len(verification['verification_steps'])} 项验证步骤"
                ),
            },
        ],
    }


def _llm_reasoning(ctx: dict) -> dict:
    client = _get_client()
    messages = [
        {"role": "system", "content": SYSTEM_PROMPT},
        {"role": "user", "content": render_context(ctx) + f"\n\n请严格按以下 JSON 格式输出：\n{REASONING_SCHEMA}"},
    ]
    last_err = None
    for attempt in range(2):
        kwargs = {
            "model": settings.llm_model,
            "messages": messages,
            "temperature": 0.2,
            "extra_body": {"thinking": {"type": "disabled"}},
        }
        if attempt == 0:
            kwargs["response_format"] = {"type": "json_object"}
        try:
            resp = client.chat.completions.create(**kwargs)
            choice = resp.choices[0]
            content = choice.message.content
            if not content or not content.strip():
                raise ValueError(
                    f"模型正文为空（finish_reason={choice.finish_reason or 'unknown'}）"
                )
            return parse_json(content)
        except Exception as e:  # noqa: BLE001
            last_err = e
    raise ValueError(f"模型推理失败：{last_err}")


# ==================== 组装报告 ====================
def assemble_report(
    ctx: dict,
    progress: Optional[Callable[[str, str], None]] = None,
) -> DiagnosisReport:
    level, reason = assess_degradation(ctx)
    facts = _build_facts(ctx)

    if level == 4:
        return DiagnosisReport(
            summary=reason, facts=facts,
            evidence_gaps=["数据或设备信息不足，无法形成有依据的候选原因"],
            human_conclusion=HumanConclusion(status="需转人工"),
            degraded=True, degrade_level=4, degrade_reason=reason,
            safety_warnings=["请勿在信息不足时进行任何维修操作"],
        )

    if level == 3:
        # 正确拒答：缺少适用文档，拒绝生成维修结论
        return DiagnosisReport(
            summary=reason, facts=facts,
            evidence_gaps=["当前型号缺少有效维修资料"],
            human_conclusion=HumanConclusion(status="需转人工"),
            degraded=True, degrade_level=3, degrade_reason=reason,
            safety_warnings=["缺少适用资料，请勿依据其他型号文档进行维修操作"],
        )

    # level 1（完整）；level 2（LLM 失败则降级为规则模式）
    try:
        if settings.use_mock:
            reasoning = _mock_reasoning(ctx)
        elif settings.agent_mode == "multi":
            reasoning = _multi_agent_reasoning(ctx, progress=progress)
        else:
            reasoning = _llm_reasoning(ctx)
    except Exception as e:  # noqa: BLE001
        level = 2
        if progress:
            progress("fallback", "模型输出异常，正在切换规则与知识模式生成报告")
        reasoning = _mock_reasoning(ctx)
        reason = f"AI 模型不可用，已降级为规则与知识模式：{e}"

    hypotheses = []
    for rh in reasoning.get("hypotheses", []):
        ev = _build_evidence(
            ctx, rh.get("rank", 0), rh.get("knowledge_refs"),
            rh.get("opposing_evidence"), rh.get("verification_gaps"),
        )
        comp, conf, conf_reason = _compute_confidence(ctx, ev)
        hypotheses.append(Hypothesis(
            rank=rh.get("rank", 0), hypothesis=rh.get("hypothesis", ""),
            priority=rh.get("priority", "中"), confidence=conf,
            confidence_components=comp, confidence_reason=conf_reason,
            evidence=ev, verification_methods=[s.get("action", "") for s in reasoning.get("verification_steps", [])],
        ))

    evidence_gaps = [str(item) for item in reasoning.get("_overview_gaps", []) if str(item).strip()][:3]
    for hypothesis in hypotheses:
        if len(evidence_gaps) >= 3:
            break
        for gap in (hypothesis.evidence.gaps if hypothesis.evidence else []):
            if gap and gap not in evidence_gaps:
                evidence_gaps.append(gap)
            if len(evidence_gaps) >= 3:
                break
        if len(evidence_gaps) >= 3:
            break

    return DiagnosisReport(
        summary=reasoning.get("summary", ""),
        facts=facts,
        hypotheses=hypotheses,
        evidence_gaps=evidence_gaps,
        verification_steps=[VerificationStep(**s) for s in reasoning.get("verification_steps", [])],
        temporary_measures=[TemporaryMeasure(**m) for m in reasoning.get("temporary_measures", [])],
        safety_warnings=reasoning.get("safety_warnings", []),
        sources=sorted({
            item.get("meta", {}).get("source", "")
            for item in (ctx.get("knowledge") or [])
            if item.get("meta", {}).get("source")
        }),
        agent_trace=[AgentTrace(**item) for item in reasoning.get("_agent_trace", [])],
        human_conclusion=HumanConclusion(status="待验证"),
        degraded=(level > 1), degrade_level=level, degrade_reason=reason if level > 1 else "",
    )


def validate_report(text: str) -> DiagnosisReport:
    return DiagnosisReport.model_validate(parse_json(text))


def diagnose(
    ctx: dict,
    progress: Optional[Callable[[str, str], None]] = None,
) -> DiagnosisReport:
    return assemble_report(ctx, progress=progress)


def stream_diagnose(ctx: dict) -> Iterator[str]:
    """流式返回组装后的报告 JSON（模拟流式展示）。"""
    report = assemble_report(ctx)
    text = json.dumps(report.model_dump(), ensure_ascii=False)
    step = 80
    for i in range(0, len(text), step):
        yield text[i:i + step]
        time.sleep(0.015)
