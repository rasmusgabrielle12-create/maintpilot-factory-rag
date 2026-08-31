from types import SimpleNamespace

import pytest

from app.schemas.schemas import DiagnosisReport
from app.services.diagnose import (
    _build_evidence, _call_agent_json, _multi_agent_reasoning, assess_degradation,
    _sanitize_overview, _sanitize_verification, assemble_report, parse_json,
)


def _ctx(with_docs=True, with_params=True, model="GA75", device_type="air_compressor"):
    return {
        "alarm": {"alarm_code": "PRES-LOW", "alarm_name": "排气压力不足", "severity": "高",
                  "message": "排气压力持续低于设定值", "started_at": "2025-08-28 08:20:00",
                  "status": "active", "equipment_model": model},
        "equipment": {"code": "EQ-004", "name": "空压机1#", "device_type": device_type,
                      "manufacturer": "Atlas Copco", "model": model,
                      "allowed_params": ["排气压力", "排气温度", "油压", "电机电流"]},
        "params_summary": "排气压力(MPa) 报警前: 最小 0.62 / 最大 0.76 / 平均 0.70，末值 0.61，趋势下降，共 6 点",
        "params_raw": [
            {"ts": "2025-08-28 07:50:00", "name": "排气压力", "value": 0.76, "unit": "MPa", "quality": "正常"},
            {"ts": "2025-08-28 08:00:00", "name": "排气压力", "value": 0.70, "unit": "MPa", "quality": "正常"},
            {"ts": "2025-08-28 08:10:00", "name": "排气压力", "value": 0.64, "unit": "MPa", "quality": "正常"},
            {"ts": "2025-08-28 08:20:00", "name": "排气压力", "value": 0.61, "unit": "MPa", "quality": "正常"},
        ] if with_params else [],
        "maintenance": [{"date": "2025-05-10", "type": "过滤器检查", "content": "检查进气过滤器压差", "period_days": 90}],
        "repairs": [],
        "knowledge": [],
        "applicable_docs": [
            {"name": "空压机手册.md", "device_type": device_type, "model": model, "review_status": "已生效"}
        ] if with_docs else [],
    }


def test_parse_plain_json():
    assert parse_json('{"a": 1}') == {"a": 1}


def test_parse_json_with_fence():
    assert parse_json('```json\n{"a": 1}\n```') == {"a": 1}


def test_parse_json_with_extra_text():
    assert parse_json('说明 {"a": 1} 后置') == {"a": 1}


def test_agent_json_disables_thinking_for_structured_output(monkeypatch):
    calls = []

    class FakeCompletions:
        def create(self, **kwargs):
            calls.append(kwargs)
            message = SimpleNamespace(content='{"ok": true}')
            return SimpleNamespace(
                choices=[SimpleNamespace(message=message, finish_reason="stop")],
            )

    fake_client = SimpleNamespace(
        chat=SimpleNamespace(completions=FakeCompletions()),
    )
    monkeypatch.setattr("app.services.diagnose._get_client", lambda: fake_client)

    assert _call_agent_json("系统", "用户", '{"ok": true}', model="test-model") == {"ok": True}
    assert calls[0]["extra_body"] == {"thinking": {"type": "disabled"}}
    assert calls[0]["response_format"] == {"type": "json_object"}


def test_agent_json_rejects_empty_content_without_waiting_for_parse(monkeypatch):
    class FakeCompletions:
        def create(self, **kwargs):
            message = SimpleNamespace(content="")
            return SimpleNamespace(
                choices=[SimpleNamespace(message=message, finish_reason="length")],
            )

    fake_client = SimpleNamespace(
        chat=SimpleNamespace(completions=FakeCompletions()),
    )
    monkeypatch.setattr("app.services.diagnose._get_client", lambda: fake_client)

    with pytest.raises(ValueError, match="模型正文为空.*finish_reason=length"):
        _call_agent_json("系统", "用户", '{"ok": true}', model="test-model")


def test_assess_degradation_level1():
    level, reason = assess_degradation(_ctx(with_docs=True, with_params=True))
    assert level == 1


def test_assess_degradation_refuse_without_docs():
    level, reason = assess_degradation(_ctx(with_docs=False, with_params=True))
    assert level == 3
    assert "GA75" in reason


def test_assemble_full_report():
    report = assemble_report(_ctx(with_docs=True, with_params=True))
    assert isinstance(report, DiagnosisReport)
    assert report.degraded is False
    assert len(report.hypotheses) >= 1
    assert len(report.facts) >= 5
    h = report.hypotheses[0]
    assert h.confidence in ("高", "中", "低")
    assert h.confidence_components.data_completeness > 0
    assert h.evidence is not None
    assert report.evidence_gaps == h.evidence.gaps


def test_assemble_refusal_report():
    report = assemble_report(_ctx(with_docs=False, with_params=True))
    assert report.degraded is True
    assert report.degrade_level == 3
    assert report.hypotheses == []
    assert "有效维修资料" in report.summary


def test_build_evidence_uses_explicit_knowledge_refs_and_model_output():
    ctx = _ctx()
    ctx["knowledge"] = [
        {"text": f"知识内容 {i}", "meta": {"source": f"doc-{i}.md", "section": f"章节 {i}"}}
        for i in range(1, 4)
    ]
    ctx["doc_index"] = {
        f"doc-{i}.md": {"version": "R3", "review_status": "已生效"}
        for i in range(1, 4)
    }
    evidence = _build_evidence(
        ctx, rank=1, knowledge_refs=[3, 1],
        opposing=["电流趋势未同步变化"], verification_gaps=["需现场独立复测"],
    )
    assert [item.doc_name for item in evidence.knowledge] == ["doc-3.md", "doc-1.md"]
    assert all(item.version == "R3" for item in evidence.knowledge)
    assert evidence.opposing == ["电流趋势未同步变化"]
    assert evidence.gaps == ["需现场独立复测"]


def test_minimum_sufficient_verification_caps_long_agent_output():
    sanitized = _sanitize_verification({
        "verification_steps": [
            {"step": i, "action": f"验证动作 {i}", "purpose": "区分原因", "safety": "先隔离"}
            for i in range(1, 8)
        ],
        "temporary_measures": [
            {"measure": f"临时措施 {i}", "note": "限制"} for i in range(1, 5)
        ],
        "safety_warnings": [f"安全要求 {i}" for i in range(1, 6)],
    }, {"max_verification_steps": 3})
    assert len(sanitized["verification_steps"]) == 3
    assert len(sanitized["temporary_measures"]) == 2
    assert len(sanitized["safety_warnings"]) == 3


def test_overview_keeps_only_decision_critical_data_gaps():
    overview = _sanitize_overview({
        "overview_summary": "已确认报警事实",
        "confirmed_facts": ["报警存在"],
        "data_gaps": [f"数据缺口 {i}" for i in range(1, 7)],
        "knowledge_refs": [1],
    }, knowledge_count=1)
    assert overview["data_gaps"] == ["数据缺口 1", "数据缺口 2", "数据缺口 3"]


def test_multi_agent_pipeline_matches_three_pages_and_orchestrator(monkeypatch):
    ctx = _ctx()
    ctx["knowledge"] = [
        {"text": f"知识内容 {i}", "meta": {"source": f"doc-{i}.md", "section": f"章节 {i}"}}
        for i in range(1, 4)
    ]
    ctx["doc_index"] = {
        f"doc-{i}.md": {"version": "R3", "review_status": "已生效", "doc_type": "测试"}
        for i in range(1, 4)
    }

    calls = []

    def fake_agent(
        system_prompt, user_content, schema, model=None, temperature=0.1,
        agent_config=None,
    ):
        agent_id = (agent_config or {}).get("id")
        calls.append(agent_id)
        if agent_id == "alarm_overview":
            return {
                "overview_summary": "已确认设备、报警和参数上下文",
                "confirmed_facts": ["设备型号为 GA75", "报警码为 PRES-LOW"],
                "data_gaps": ["缺少现场独立压力复测"],
                "knowledge_refs": [1, 2],
            }
        if agent_id == "candidate_cause":
            assert "报警概览 Agent 已通过门禁的输出" in user_content
            return {
                "summary_draft": "候选原因草稿",
                "hypotheses": [
                    {"rank": 1, "hypothesis": "原因一", "priority": "高", "knowledge_refs": [1],
                     "opposing_evidence": ["尚无独立复测"], "verification_gaps": ["需要测量一"]},
                    {"rank": 2, "hypothesis": "原因二", "priority": "中", "knowledge_refs": [2],
                     "opposing_evidence": ["现有趋势不充分"], "verification_gaps": ["需要测量二"]},
                ],
            }
        assert agent_id == "verification_disposition"
        assert "总控 Agent 已通过门禁的候选原因" in user_content
        return {
            "verification_steps": [
                {"step": i, "action": f"安全验证 {i}", "purpose": "验证", "safety": "先隔离"}
                for i in range(1, 4)
            ],
            "temporary_measures": [{"measure": "保持停机", "note": "原因未明"}],
            "safety_warnings": ["执行危险能量隔离"],
        }

    monkeypatch.setattr("app.services.diagnose._call_agent_json", fake_agent)
    progress = []
    result = _multi_agent_reasoning(ctx, progress=lambda stage, message: progress.append(stage))
    assert len(result["hypotheses"]) == 2
    assert len(result["verification_steps"]) == 3
    assert [item["agent"] for item in result["_agent_trace"]] == [
        "总控 Agent", "报警概览 Agent", "候选原因 Agent", "验证与处置 Agent",
    ]
    assert calls == ["alarm_overview", "candidate_cause", "verification_disposition"]
    assert progress == [
        "orchestrator", "alarm_overview", "candidate_cause", "verification_disposition",
    ]
    assert result["_overview_gaps"] == ["缺少现场独立压力复测"]
