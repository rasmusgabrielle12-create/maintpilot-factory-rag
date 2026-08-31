import json
from datetime import datetime

from app.models import Alarm, Document, Equipment, Investigation, ParamPoint, User, WorkOrder
from app.schemas.schemas import DiagnosisReport, Fact, Hypothesis, TemporaryMeasure, VerificationStep
from app.services.simulate import alarms_for_device_type


def _seed_equipment(db, device_type="vfd", model="M1"):
    eq = Equipment(code="T-001", name="测试设备", device_type=device_type, model=model,
                   manufacturer="厂商", location="车间",
                   supported_alarms=json.dumps([{"code": "E.OC", "name": "过电流"}]),
                   allowed_params=json.dumps(["电流"]))
    db.add(eq)
    db.commit()
    db.refresh(eq)
    return eq


def _seed(session_factory, with_doc=True):
    db = session_factory()
    db.add_all([
        User(id=11, name="张工", role="维修工程师", site="一厂", can_execute=1, can_verify=0),
        User(id=12, name="李工", role="维修工程师", site="一厂", can_execute=1, can_verify=0),
        User(id=21, name="李主管", role="设备主管", site="一厂", can_execute=0, can_verify=1),
        User(id=22, name="张主管", role="设备主管", site="一厂", can_execute=0, can_verify=1),
        User(id=41, name="赵工", role="电气专家", site="一厂", can_execute=1, can_verify=0),
    ])
    eq = _seed_equipment(db)
    eq.site = "一厂"
    a = Alarm(equipment_id=eq.id, equipment_model=eq.model, alarm_code="E.OC", alarm_name="过电流",
              severity="高", message="测试报警", started_at="2025-08-27 10:00:00", status="报警中")
    db.add(a)
    db.commit()
    db.refresh(a)
    db.add(ParamPoint(equipment_id=eq.id, ts="2025-08-27 09:30:00", name="电流", value=100.0,
                      unit="A", quality="正常", source="IoT01", sample_rate="5秒"))
    db.add(ParamPoint(equipment_id=eq.id, ts="2025-08-27 10:00:00", name="电流", value=150.0,
                      unit="A", quality="正常", source="IoT01", sample_rate="5秒"))
    if with_doc:
        db.add(Document(name="测试手册.md", doc_type="维护手册", device_type="vfd", model="M1",
                        alarm_codes=json.dumps(["E.OC"]), version="V1", review_status="已生效"))
    db.commit()
    eq_id, a_id = eq.id, a.id
    db.close()
    return eq_id, a_id


def test_list_equipment_and_alarms(client, session_factory):
    eq_id, alarm_id = _seed(session_factory)
    eqs = client.get("/api/v1/equipment").json()
    assert len(eqs) == 1
    assert eqs[0]["supported_alarms"][0]["code"] == "E.OC"
    alarms = client.get("/api/v1/alarms").json()
    assert len(alarms) == 1 and alarms[0]["alarm_code"] == "E.OC"
    assert alarms[0]["equipment_code"] == "T-001"


def test_user_frontend_origin_is_allowed_by_cors(client):
    response = client.options(
        "/api/v1/alarms",
        headers={
            "Origin": "http://127.0.0.1:3000",
            "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Headers": "X-User-Id",
        },
    )
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "http://127.0.0.1:3000"
    assert "X-User-Id" in response.headers["access-control-allow-headers"]


def test_agent_config_is_visible_and_matches_three_page_agents(client, session_factory):
    _seed(session_factory)
    response = client.get("/api/v1/agents/config", headers={"X-User-Id": "21"})
    assert response.status_code == 200
    data = response.json()
    assert data["orchestrator"]["name"] == "总控 Agent"
    assert data["orchestrator"]["execution_order"] == [
        "alarm_overview", "candidate_cause", "verification_disposition",
    ]
    assert [agent["name"] for agent in data["agents"]] == [
        "报警概览 Agent", "候选原因 Agent", "验证与处置 Agent",
    ]
    assert data["human_confirmation"]["is_agent"] is False
    assert data["effective_runtime"]["config_path"].endswith("config/agent_orchestration.json")
    assert data["effective_runtime"]["models_are_distinct"] is False
    editable_agents = [data["orchestrator"], *data["agents"]]
    assert all(agent["prompt_content"] for agent in editable_agents)
    assert all(agent["effective_model"] for agent in editable_agents)
    assert '"api_key"' not in json.dumps(data)


def test_engineer_cannot_read_agent_prompts(client, session_factory):
    _seed(session_factory)
    response = client.get("/api/v1/agents/config", headers={"X-User-Id": "11"})
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "forbidden"


def test_system_admin_can_manage_agent_and_complete_work_order(client, session_factory):
    eq_id, _ = _seed(session_factory)
    db = session_factory()
    db.add(User(
        id=9000, name="系统管理员", role="系统管理员",
        site=None, can_execute=1, can_verify=1,
    ))
    work_order = WorkOrder(
        equipment_id=eq_id, title="后台全权限测试工单", description="测试",
        plan="检查并处理", priority="一般", status="待处理",
        assignee="张工", executor_id=11,
        approver="系统管理员", approval_result="同意执行",
    )
    db.add(work_order)
    db.commit()
    work_order_id = work_order.id
    db.close()

    headers = {"X-User-Id": "9000"}
    config_response = client.get("/api/v1/agents/config", headers=headers)
    assert config_response.status_code == 200

    started = client.patch(
        f"/api/v1/work-orders/{work_order_id}/status",
        json={"status": "处理中"}, headers=headers,
    )
    assert started.status_code == 200

    submitted = client.post(
        f"/api/v1/work-orders/{work_order_id}/submit-verification",
        json={
            "final_root_cause": "接线端子松动",
            "root_cause_confirmation": "紧固后复测正常",
            "actual_repair_action": "紧固端子并复测",
            "processing_result": "recovered",
            "alarm_recovered": True,
            "observation_duration_minutes": 10,
            "executor_id": 11,
            "notes": "运行稳定",
            "post_repair_parameters": [],
            "safety_checklist": {},
        },
        headers=headers,
    )
    assert submitted.status_code == 200
    assert submitted.json()["executor_id"] == 11
    assert submitted.json()["status"] == "待验证"

    verified = client.post(
        f"/api/v1/work-orders/{work_order_id}/verify",
        json={"decision": "approved", "comment": "验收通过"},
        headers=headers,
    )
    assert verified.status_code == 200
    assert verified.json()["status"] == "已关闭"


def test_supervisor_can_save_agent_model_and_prompt(client, session_factory, monkeypatch):
    _seed(session_factory)
    captured = {}

    def fake_update(agent_id, payload, updated_by):
        captured.update(agent_id=agent_id, payload=payload, updated_by=updated_by)
        return {"saved": True, "agent_id": agent_id}

    monkeypatch.setattr("app.api.routes.agents.update_agent_config", fake_update)
    payload = {
        "model": "provider-model-a",
        "base_url": "https://api.provider.example/v1",
        "api_key_env": "OVERVIEW_AGENT_API_KEY",
        "temperature": 0.2,
        "prompt_content": "你是报警概览 Agent。只输出输入中可以核验的事实，并严格保留知识引用编号。" * 2,
    }
    response = client.put(
        "/api/v1/agents/config/alarm_overview",
        json=payload,
        headers={"X-User-Id": "21"},
    )
    assert response.status_code == 200
    assert response.json() == {"saved": True, "agent_id": "alarm_overview"}
    assert captured == {
        "agent_id": "alarm_overview", "payload": payload, "updated_by": "李主管",
    }


def test_engineer_cannot_save_agent_config(client, session_factory, monkeypatch):
    _seed(session_factory)
    called = False

    def fake_update(*args, **kwargs):
        nonlocal called
        called = True

    monkeypatch.setattr("app.api.routes.agents.update_agent_config", fake_update)
    response = client.put(
        "/api/v1/agents/config/orchestrator",
        json={
            "model": "provider-model-a",
            "base_url": "https://api.provider.example/v1",
            "api_key_env": "ORCHESTRATOR_API_KEY",
            "temperature": 0,
            "prompt_content": "这是一个长度足够的总控 Agent 提示词，只负责规划、约束和调度三个业务 Agent。" * 2,
        },
        headers={"X-User-Id": "11"},
    )
    assert response.status_code == 403
    assert response.json()["error"]["message"] == "只有设备主管或专业专家可以查看和修改 Agent 配置"
    assert called is False


def test_investigate_refusal_without_docs(client, session_factory, monkeypatch):
    """无适用文档时应正确拒答（降级 level 3）。"""
    eq_id, alarm_id = _seed(session_factory, with_doc=False)
    monkeypatch.setattr("app.services.collect.retriever.retrieve", lambda *a, **k: [])
    resp = client.post(f"/api/v1/alarms/{alarm_id}/investigate")
    assert resp.status_code == 200
    assert '"done"' in resp.text
    assert "degraded" in resp.text

    db = session_factory()
    inv = db.query(Investigation).first()
    report = json.loads(inv.report)
    assert report["degraded"] is True
    assert report["degrade_level"] == 3
    assert report["hypotheses"] == []
    db.close()


def test_model_failure_report_can_be_retried_after_configuration_is_fixed(
    client, session_factory, monkeypatch,
):
    """模型失败产生的 level-2 降级报告不应永久阻断原报警重试。"""
    _, alarm_id = _seed(session_factory, with_doc=True)
    failed_report = DiagnosisReport(
        summary="规则降级报告",
        degraded=True,
        degrade_level=2,
        degrade_reason="AI 模型不可用，已降级为规则与知识模式：模型正文为空",
    )
    db = session_factory()
    failed = Investigation(
        alarm_id=alarm_id,
        report=failed_report.model_dump_json(),
        status="待人工确认",
    )
    db.add(failed)
    db.flush()
    alarm = db.get(Alarm, alarm_id)
    alarm.investigation_id = failed.id
    alarm.status = "待人工确认"
    failed_id = failed.id
    db.commit()
    db.close()

    successful_report = DiagnosisReport(
        summary="真实模型调查完成",
        facts=[Fact(label="设备", value="测试设备")],
        degraded=False,
        degrade_level=1,
    )
    monkeypatch.setattr(
        "app.api.routes.alarms.diagnose_svc.diagnose",
        lambda ctx, progress=None: successful_report,
    )

    response = client.post(f"/api/v1/alarms/{alarm_id}/investigate")
    assert response.status_code == 200
    assert '"reused": true' not in response.text

    db = session_factory()
    alarm = db.get(Alarm, alarm_id)
    assert alarm.investigation_id != failed_id
    assert db.query(Investigation).filter(Investigation.alarm_id == alarm_id).count() == 2
    latest = db.get(Investigation, alarm.investigation_id)
    assert json.loads(latest.report)["degraded"] is False
    db.close()


def test_work_order_draft_flow(client, session_factory):
    """确认报告 → 草稿 → 提交审批 → 同意执行 → 待处理。"""
    eq_id, alarm_id = _seed(session_factory, with_doc=True)

    # 先插入一份已完成的调查报告
    report = DiagnosisReport(
        summary="测试摘要",
        facts=[Fact(label="设备", value="测试设备")],
        hypotheses=[Hypothesis(rank=1, hypothesis="假设A", priority="高")],
        verification_steps=[VerificationStep(step=1, action="检查")],
        temporary_measures=[TemporaryMeasure(measure="观察")],
    )
    db = session_factory()
    inv = Investigation(alarm_id=alarm_id, report=report.model_dump_json(), status="待人工确认")
    db.add(inv)
    db.commit()
    db.refresh(inv)
    inv_id = inv.id
    db.close()

    # 确认 → 生成草稿
    resp = client.post(f"/api/v1/investigations/{inv_id}/confirm", json={"confirmed_by": "张工"})
    assert resp.status_code == 201
    assert resp.json()["status"] == "草稿"
    wo_id = resp.json()["work_order_id"]

    invalid_assignee = client.patch(
        f"/api/v1/work-orders/{wo_id}", json={"assignee_id": 21},
        headers={"X-User-Id": "11"},
    )
    assert invalid_assignee.status_code == 400
    assert invalid_assignee.json()["error"]["code"] == "invalid_assignee"

    assigned = client.patch(
        f"/api/v1/work-orders/{wo_id}", json={"assignee_id": 12},
        headers={"X-User-Id": "11"},
    )
    assert assigned.status_code == 200
    assert assigned.json()["assignee"] == "李工"
    assert assigned.json()["executor_id"] == 12

    # 提交审批
    resp = client.post(
        f"/api/v1/work-orders/{wo_id}/submit", json={}, headers={"X-User-Id": "11"})
    assert resp.json()["status"] == "待审批"
    assert resp.json()["submitted_by"] == "张工"

    # 审批：同意执行 → 待处理
    resp = client.post(
        f"/api/v1/work-orders/{wo_id}/approve",
        json={"approval_result": "同意执行", "comment": "同意按计划执行"},
        headers={"X-User-Id": "21"},
    )
    assert resp.json()["status"] == "待处理"
    assert resp.json()["approver"] == "李主管"
    history = json.loads(resp.json()["human_edits"])
    assert history[-1]["action"] == "同意执行"
    assert history[-1]["user"] == "李主管"

    # 非法流转：待处理不能直接到已关闭
    bad = client.patch(
        f"/api/v1/work-orders/{wo_id}/status", json={"status": "已关闭"},
        headers={"X-User-Id": "11"},
    )
    assert bad.status_code == 400
    assert bad.json()["error"]["code"] == "invalid_status"


def test_invalid_device_alarm_combination(client, session_factory):
    """设备不能触发不支持的报警类型。"""
    db = session_factory()
    eq = _seed_equipment(db, device_type="vfd")
    eq_id = eq.id
    db.close()
    resp = client.post("/api/v1/alarms/simulate", json={"equipment_id": eq_id, "alarm_code": "SYS-P-LOW"})
    assert resp.status_code == 400
    assert resp.json()["error"]["code"] == "invalid_alarm"


def test_simulation_scenarios_endpoint_exposes_all_knowledge_faults(client):
    response = client.get("/api/v1/alarms/simulation-scenarios")
    assert response.status_code == 200
    rows = response.json()
    assert len(rows) == 56
    assert {row["device_type"] for row in rows} == {
        "vfd", "hydraulic", "motor", "air_compressor",
    }
    assert all("profile" not in row for row in rows)


def test_simulator_uses_selected_knowledge_fault_scenario(client, session_factory):
    db = session_factory()
    eq = _seed_equipment(db, device_type="vfd")
    eq_id = eq.id
    db.close()
    response = client.post("/api/v1/alarms/simulate", json={
        "equipment_id": eq_id,
        "alarm_code": "E.OC",
        "scenario_id": "VFD-MECHANICAL-JAM",
    })
    assert response.status_code == 201
    assert "[模拟故障场景 VFD-MECHANICAL-JAM]" in response.json()["message"]
    assert "不代表真实设备历史" in response.json()["message"]
    db = session_factory()
    alarm = db.get(Alarm, response.json()["id"])
    assert alarm.template_version == "SIM-VFD-MECHANICAL-JAM"
    points = db.query(ParamPoint).filter(ParamPoint.equipment_id == eq_id).all()
    assert points
    assert {point.source for point in points} == {"模拟场景:VFD-MECHANICAL-JAM"}
    assert {point.name for point in points} >= {"电流", "频率", "温度"}
    db.close()


def test_simulator_rejects_scenario_from_another_device(client, session_factory):
    db = session_factory()
    eq = _seed_equipment(db, device_type="vfd")
    eq_id = eq.id
    db.close()
    response = client.post("/api/v1/alarms/simulate", json={
        "equipment_id": eq_id,
        "alarm_code": "E.OC",
        "scenario_id": "HYD-PUMP-WEAR",
    })
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "invalid_simulation_scenario"


def test_project_level_event_type_can_be_simulated(client, session_factory):
    db = session_factory()
    eq = _seed_equipment(db, device_type="hydraulic")
    eq.supported_alarms = json.dumps(alarms_for_device_type("hydraulic"), ensure_ascii=False)
    eq_id = eq.id
    db.commit()
    db.close()
    response = client.post("/api/v1/alarms/simulate", json={
        "equipment_id": eq_id,
        "alarm_code": "HYD-TEMP-HIGH",
        "scenario_id": "HYD-OIL-CONTAMINATION",
    })
    assert response.status_code == 201
    assert response.json()["alarm_name"] == "液压油温过高"
    assert "模拟观测" in response.json()["message"]
    assert "项目事件" not in response.json()["message"]


def test_create_alarm_also_enforces_device_alarm_combination(client, session_factory):
    db = session_factory()
    eq = _seed_equipment(db, device_type="vfd")
    eq_id = eq.id
    db.close()
    resp = client.post("/api/v1/alarms", json={
        "equipment_id": eq_id, "alarm_code": "SYS-P-LOW", "message": "外部接入",
    })
    assert resp.status_code == 400
    assert resp.json()["error"]["code"] == "invalid_alarm"


def test_simulator_blocks_duplicate_active_alarm_for_same_device_and_code(client, session_factory):
    db = session_factory()
    eq = _seed_equipment(db, device_type="vfd")
    eq_id = eq.id
    db.close()
    first = client.post("/api/v1/alarms/simulate", json={
        "equipment_id": eq_id, "alarm_code": "E.OC",
    })
    assert first.status_code == 201
    duplicate = client.post("/api/v1/alarms/simulate", json={
        "equipment_id": eq_id, "alarm_code": "E.OC",
    })
    assert duplicate.status_code == 409
    assert duplicate.json()["error"]["code"] == "duplicate_active_alarm"
    db = session_factory()
    assert db.query(Alarm).filter(Alarm.equipment_id == eq_id, Alarm.alarm_code == "E.OC").count() == 1
    latest_param = db.query(ParamPoint).filter(
        ParamPoint.equipment_id == eq_id,
    ).order_by(ParamPoint.ts.desc()).first()
    assert latest_param.ts <= first.json()["started_at"]
    db.close()


def test_warning_can_be_promoted_to_alarm_and_assigned_to_actor(client, session_factory):
    db = session_factory()
    db.add(User(id=11, name="张工", role="维修工程师", site="一厂", can_execute=1, can_verify=0))
    eq = _seed_equipment(db, device_type="vfd")
    eq.site = "一厂"
    eq.supported_alarms = json.dumps([{"code": "E.OH", "name": "散热器过热", "severity": "中"}])
    ts = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    db.add_all([
        ParamPoint(equipment_id=eq.id, ts=ts, name="电流", value=100, unit="A", quality="正常"),
        ParamPoint(equipment_id=eq.id, ts=ts, name="电压", value=380, unit="V", quality="正常"),
        ParamPoint(equipment_id=eq.id, ts=ts, name="温度", value=92, unit="℃", quality="正常"),
        ParamPoint(equipment_id=eq.id, ts=ts, name="频率", value=48, unit="Hz", quality="正常"),
    ])
    db.commit()
    eq_id = eq.id
    db.close()

    before = client.get(f"/api/v1/equipment/{eq_id}/status").json()
    assert before["overall_status"] == "预警"
    promoted = client.post(
        f"/api/v1/equipment/{eq_id}/warning-to-alarm",
        headers={"X-User-Id": "11"},
    )
    assert promoted.status_code == 201
    assert promoted.json()["alarm_code"] == "E.OH"
    db = session_factory()
    alarm = db.get(Alarm, promoted.json()["alarm_id"])
    assert alarm.assigned_user == "张工"
    assert "温度=92.0℃" in alarm.message
    db.close()


def test_investigate_failure_resets_alarm_to_retryable(client, session_factory, monkeypatch):
    eq_id, alarm_id = _seed(session_factory)

    def broken_diagnose(_ctx, progress=None):
        raise RuntimeError("secret provider detail")

    monkeypatch.setattr("app.api.routes.alarms.diagnose_svc.diagnose", broken_diagnose)
    resp = client.post(f"/api/v1/alarms/{alarm_id}/investigate")
    assert '"type": "error"' in resp.text
    assert "secret provider detail" not in resp.text
    db = session_factory()
    assert db.get(Alarm, alarm_id).status == "待调查"
    db.close()


def test_investigate_reuses_existing_report_and_repairs_stale_status(client, session_factory, monkeypatch):
    _, alarm_id = _seed(session_factory)
    report = DiagnosisReport(
        summary="已有调查报告",
        facts=[Fact(label="设备", value="测试设备")],
        hypotheses=[Hypothesis(rank=1, hypothesis="候选原因", priority="中")],
        verification_steps=[VerificationStep(step=1, action="检查")],
    )
    db = session_factory()
    alarm = db.get(Alarm, alarm_id)
    inv = Investigation(alarm_id=alarm_id, report=report.model_dump_json(), status="待人工确认")
    db.add(inv)
    db.flush()
    alarm.investigation_id = inv.id
    alarm.status = "调查中"
    db.commit()
    inv_id = inv.id
    db.close()

    def should_not_run(*args, **kwargs):
        raise AssertionError("已有报告时不应重新调用模型")

    monkeypatch.setattr("app.api.routes.alarms.diagnose_svc.diagnose", should_not_run)
    response = client.post(f"/api/v1/alarms/{alarm_id}/investigate")
    assert '"reused": true' in response.text
    assert f'"investigation_id": {inv_id}' in response.text
    db = session_factory()
    assert db.get(Alarm, alarm_id).status == "待人工确认"
    assert db.query(Investigation).count() == 1
    db.close()


def test_confirm_investigation_is_idempotent(client, session_factory):
    eq_id, alarm_id = _seed(session_factory)
    report = DiagnosisReport(
        summary="测试摘要",
        facts=[Fact(label="设备", value="测试设备")],
        hypotheses=[Hypothesis(rank=1, hypothesis="假设A", priority="高")],
        verification_steps=[VerificationStep(step=1, action="检查")],
        temporary_measures=[TemporaryMeasure(measure="观察")],
    )
    db = session_factory()
    inv = Investigation(alarm_id=alarm_id, report=report.model_dump_json(), status="待人工确认")
    db.add(inv)
    db.commit()
    inv_id = inv.id
    db.close()

    first = client.post(f"/api/v1/investigations/{inv_id}/confirm", json={"confirmed_by": "张工"})
    second = client.post(f"/api/v1/investigations/{inv_id}/confirm", json={"confirmed_by": "张工"})
    assert first.status_code == second.status_code == 201
    assert first.json()["work_order_id"] == second.json()["work_order_id"]
    db = session_factory()
    assert db.query(WorkOrder).count() == 1
    db.close()


def test_terminal_alarm_cannot_generate_work_order_again(client, session_factory):
    _, alarm_id = _seed(session_factory, with_doc=True)
    report = DiagnosisReport(
        summary="已完成的诊断",
        facts=[Fact(label="设备", value="测试设备")],
        hypotheses=[Hypothesis(rank=1, hypothesis="候选原因", priority="高")],
        verification_steps=[VerificationStep(step=1, action="检查")],
    )
    db = session_factory()
    alarm = db.get(Alarm, alarm_id)
    alarm.status = "已归档"
    inv = Investigation(alarm_id=alarm_id, report=report.model_dump_json(), status="已确认")
    db.add(inv)
    db.commit()
    db.refresh(inv)
    inv_id = inv.id
    db.close()

    response = client.post(
        f"/api/v1/investigations/{inv_id}/confirm", json={"confirmed_by": "张工"},
    )
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "invalid_status"
    assert "不能再生成工单" in response.json()["error"]["message"]
    db = session_factory()
    assert db.query(WorkOrder).count() == 0
    db.close()


def test_equipment_status_tracks_handling_and_recovered_stages(client, session_factory):
    db = session_factory()
    eq = _seed_equipment(db, device_type="vfd")
    eq_id = eq.id
    db.close()
    alarm = client.post("/api/v1/alarms/simulate", json={
        "equipment_id": eq_id, "alarm_code": "E.OC",
    }).json()

    db = session_factory()
    row = db.get(Alarm, alarm["id"])
    row.status = "处理中"
    db.commit()
    db.close()
    assert client.get(f"/api/v1/equipment/{eq_id}/status").json()["overall_status"] == "处理中"

    db = session_factory()
    row = db.get(Alarm, alarm["id"])
    row.status = "已恢复待验证"
    db.commit()
    db.close()
    assert client.get(f"/api/v1/equipment/{eq_id}/status").json()["overall_status"] == "已恢复待验证"


def _pending_approval(session_factory, submitted_by="张工"):
    db = session_factory()
    eq = db.query(Equipment).first()
    alarm = db.query(Alarm).first()
    db.close()
    if not eq or not alarm:
        eq_id, alarm_id = _seed(session_factory)
    else:
        eq_id, alarm_id = eq.id, alarm.id
    db = session_factory()
    wo = WorkOrder(
        equipment_id=eq_id, alarm_id=alarm_id, title="权限测试工单",
        status="待审批", confirmed_by=submitted_by, human_edits="[]",
    )
    db.add(wo)
    db.commit()
    wo_id = wo.id
    db.close()
    return wo_id


def test_approval_requires_supervisor_account(client, session_factory):
    wo_id = _pending_approval(session_factory)
    resp = client.post(
        f"/api/v1/work-orders/{wo_id}/approve",
        json={"approval_result": "同意执行"}, headers={"X-User-Id": "11"},
    )
    assert resp.status_code == 403
    assert resp.json()["error"]["code"] == "permission_denied"


def test_any_same_site_supervisor_can_approve(client, session_factory):
    wo_id = _pending_approval(session_factory)
    resp = client.post(
        f"/api/v1/work-orders/{wo_id}/approve",
        json={"approval_result": "同意执行", "comment": "张主管审批"},
        headers={"X-User-Id": "22"},
    )
    assert resp.status_code == 200
    assert resp.json()["approver"] == "张主管"
    assert resp.json()["verifier_id"] is None


def test_submitter_cannot_approve_own_work_order(client, session_factory):
    wo_id = _pending_approval(session_factory, submitted_by="李主管")
    resp = client.post(
        f"/api/v1/work-orders/{wo_id}/approve",
        json={"approval_result": "同意执行"}, headers={"X-User-Id": "21"},
    )
    assert resp.status_code == 403
    assert resp.json()["error"]["code"] == "self_approval_forbidden"


def test_return_transfer_and_defer_require_details(client, session_factory):
    wo_id = _pending_approval(session_factory)
    missing = client.post(
        f"/api/v1/work-orders/{wo_id}/approve",
        json={"approval_result": "退回修改"}, headers={"X-User-Id": "21"},
    )
    assert missing.status_code == 400
    assert missing.json()["error"]["code"] == "incomplete"

    returned = client.post(
        f"/api/v1/work-orders/{wo_id}/approve",
        json={"approval_result": "退回修改", "comment": "补充安全步骤"},
        headers={"X-User-Id": "21"},
    )
    assert returned.json()["status"] == "已退回"

    wo2 = _pending_approval(session_factory)
    transferred = client.post(
        f"/api/v1/work-orders/{wo2}/approve",
        json={"approval_result": "转专业人员", "transfer_user_id": 41, "comment": "需专业检测"},
        headers={"X-User-Id": "21"},
    )
    assert transferred.json()["status"] == "待处理"
    assert transferred.json()["assignee"] == "赵工"
    assert transferred.json()["executor_id"] == 41
    assert transferred.json()["verifier_id"] is None
    forbidden = client.patch(
        f"/api/v1/work-orders/{wo2}/status", json={"status": "处理中"},
        headers={"X-User-Id": "11"},
    )
    assert forbidden.status_code == 403
    accepted = client.patch(
        f"/api/v1/work-orders/{wo2}/status", json={"status": "处理中"},
        headers={"X-User-Id": "41"},
    )
    assert accepted.json()["status"] == "处理中"

    wo3 = _pending_approval(session_factory)
    deferred = client.post(
        f"/api/v1/work-orders/{wo3}/approve",
        json={"approval_result": "暂不处理", "comment": "等待停机窗口", "defer_until": "2026-08-28 09:00"},
        headers={"X-User-Id": "21"},
    )
    assert deferred.json()["status"] == "暂缓处理"


def test_expert_cannot_claim_normal_engineer_work_order(client, session_factory):
    wo_id = _pending_approval(session_factory)
    approved = client.post(
        f"/api/v1/work-orders/{wo_id}/approve",
        json={"approval_result": "同意执行", "comment": "正常派工"},
        headers={"X-User-Id": "21"},
    )
    assert approved.status_code == 200
    denied = client.patch(
        f"/api/v1/work-orders/{wo_id}/status", json={"status": "处理中"},
        headers={"X-User-Id": "41"},
    )
    assert denied.status_code == 403
    accepted = client.patch(
        f"/api/v1/work-orders/{wo_id}/status", json={"status": "处理中"},
        headers={"X-User-Id": "12"},
    )
    assert accepted.status_code == 200
    assert accepted.json()["assignee"] == "李工"
