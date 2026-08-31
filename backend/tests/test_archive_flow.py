"""历史存档 / 完成归档 / 误报 / 设备状态 / 契约校验 相关验收测试。"""
import json
from datetime import datetime, timedelta

import pytest

from app.models import Alarm, Document, Equipment, Investigation, ParamPoint, User, WorkOrder
from app.schemas.schemas import DiagnosisReport, Fact, Hypothesis, TemporaryMeasure, VerificationStep


def _seed_users(db):
    db.add_all([
        User(id=11, name="张工", role="维修工程师", site="一厂", can_execute=1, can_verify=0),
        User(id=12, name="李工", role="维修工程师", site="一厂", can_execute=1, can_verify=0),
        User(id=21, name="李主管", role="设备主管", site="一厂", can_execute=0, can_verify=1),
        User(id=22, name="张主管", role="设备主管", site="一厂", can_execute=0, can_verify=1),
        User(id=31, name="外厂工", role="维修工程师", site="二厂", can_execute=1, can_verify=0),
    ])


def _seed(session_factory, status="报警中"):
    db = session_factory()
    _seed_users(db)
    eq = Equipment(code="EQ-T1", name="测试设备", device_type="vfd", manufacturer="厂商",
                   model="M1", location="车间", site="一厂", production_line="产线1",
                   supported_alarms=json.dumps([{"code": "E.OC", "name": "过电流"}]),
                   allowed_params=json.dumps(["电流"]), online_status="在线",
                   running_status="正常运行", data_quality="正常")
    db.add(eq)
    db.commit()
    db.refresh(eq)
    a = Alarm(equipment_id=eq.id, equipment_model="M1", alarm_code="E.OC", alarm_name="过电流",
              severity="高", message="测试", started_at="2025-08-27 10:00:00", status=status)
    db.add(a)
    db.commit()
    db.refresh(a)
    db.add(ParamPoint(equipment_id=eq.id, ts="2025-08-27 09:30:00", name="电流", value=100.0,
                      unit="A", quality="正常", source="IoT01", sample_rate="5秒"))
    db.add(Document(name="测试手册.md", doc_type="维护手册", device_type="vfd", model="M1",
                    alarm_codes=json.dumps(["E.OC"]), version="V1", review_status="已生效"))
    db.commit()
    eq_id, a_id = eq.id, a.id
    db.close()
    return eq_id, a_id


def _make_wo(session_factory, alarm_id, status="待验证"):
    db = session_factory()
    wo = WorkOrder(equipment_id=1, alarm_id=alarm_id, title="测试工单", status=status,
                   priority="紧急", assignee="张工")
    db.add(wo)
    db.commit()
    db.refresh(wo)
    wid = wo.id
    db.close()
    return wid


def _payload(**kw):
    base = {
        "final_root_cause": "输出电缆老化", "root_cause_confirmation": "绝缘测试不合格",
        "actual_repair_action": "更换电缆", "processing_result": "recovered",
        "alarm_recovered": True, "observation_duration_minutes": 30,
        "executor_id": 11, "verifier_id": 21, "notes": "测试",
        "safety_checklist": {"停机": True, "断电": True, "泄压": True, "挂牌上锁": True, "主管审批": True},
    }
    base.update(kw)
    return base


def _complete(client, wid, payload=None, user_id=21):
    return client.post(
        f"/api/v1/work-orders/{wid}/complete",
        json=payload or _payload(), headers={"X-User-Id": str(user_id)},
    )


def _processing_wo(session_factory, alarm_id):
    wid = _make_wo(session_factory, alarm_id, status="处理中")
    db = session_factory()
    wo = db.get(WorkOrder, wid)
    wo.executor_id = 11
    wo.assignee = "张工"
    wo.approver = "李主管"
    wo.approval_result = "同意执行"
    db.commit()
    db.close()
    return wid


def _self_check_payload(**kw):
    payload = _payload(**kw)
    payload.pop("verifier_id", None)
    return payload


def test_engineer_self_check_then_supervisor_accepts(client, session_factory):
    eq_id, alarm_id = _seed(session_factory, status="处理中")
    wid = _processing_wo(session_factory, alarm_id)
    submitted = client.post(
        f"/api/v1/work-orders/{wid}/submit-verification",
        json=_self_check_payload(), headers={"X-User-Id": "11"},
    )
    assert submitted.status_code == 200
    assert submitted.json()["status"] == "待验证"
    assert submitted.json()["final_root_cause"] == "输出电缆老化"
    assert submitted.json()["verifier_id"] is None

    verified = client.post(
        f"/api/v1/work-orders/{wid}/verify",
        json={"decision": "approved", "comment": "现场复测通过"},
        headers={"X-User-Id": "21"},
    )
    assert verified.status_code == 200
    assert verified.json()["status"] == "已关闭"
    assert verified.json()["alarm_status"] == "已归档"


@pytest.mark.parametrize(("result", "recovered", "notes", "alarm_status"), [
    ("recovered", True, "", "已恢复待验证"),
    ("partially_recovered", False, "剩余风险及后续维修计划", "处理中"),
    ("unresolved", False, "下一步停机排查方案", "处理中"),
    ("transferred", False, "转交电气专家王工，附测量记录", "处理中"),
])
def test_each_processing_result_uses_matching_recovery_state(
    client, session_factory, result, recovered, notes, alarm_status,
):
    eq_id, alarm_id = _seed(session_factory, status="处理中")
    wid = _processing_wo(session_factory, alarm_id)
    submitted = client.post(
        f"/api/v1/work-orders/{wid}/submit-verification",
        json=_self_check_payload(
            processing_result=result,
            alarm_recovered=recovered,
            observation_duration_minutes=30 if result == "recovered" else None,
            notes=notes,
        ),
        headers={"X-User-Id": "11"},
    )
    assert submitted.status_code == 200
    db = session_factory()
    assert db.get(Alarm, alarm_id).status == alarm_status
    db.close()


def test_processing_result_rejects_conflicting_recovery_state(client, session_factory):
    eq_id, alarm_id = _seed(session_factory, status="处理中")
    wid = _processing_wo(session_factory, alarm_id)
    response = client.post(
        f"/api/v1/work-orders/{wid}/submit-verification",
        json=_self_check_payload(
            processing_result="unresolved", alarm_recovered=True,
            notes="下一步停机排查方案",
        ),
        headers={"X-User-Id": "11"},
    )
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "inconsistent_result"


def test_non_recovered_result_requires_follow_up_details(client, session_factory):
    eq_id, alarm_id = _seed(session_factory, status="处理中")
    wid = _processing_wo(session_factory, alarm_id)
    response = client.post(
        f"/api/v1/work-orders/{wid}/submit-verification",
        json=_self_check_payload(
            processing_result="partially_recovered", alarm_recovered=False,
            observation_duration_minutes=None, notes="",
        ),
        headers={"X-User-Id": "11"},
    )
    assert response.status_code == 400
    assert "剩余风险与后续计划" in response.json()["error"]["message"]


def test_unresolved_result_cannot_be_approved_and_archived(client, session_factory):
    eq_id, alarm_id = _seed(session_factory, status="处理中")
    wid = _processing_wo(session_factory, alarm_id)
    submitted = client.post(
        f"/api/v1/work-orders/{wid}/submit-verification",
        json=_self_check_payload(
            processing_result="unresolved", alarm_recovered=False,
            observation_duration_minutes=None, notes="下一步停机排查方案",
        ),
        headers={"X-User-Id": "11"},
    )
    assert submitted.status_code == 200

    invalid_approval = client.post(
        f"/api/v1/work-orders/{wid}/verify",
        json={"decision": "approved", "comment": "设备运行正常"},
        headers={"X-User-Id": "21"},
    )
    assert invalid_approval.status_code == 400
    assert invalid_approval.json()["error"]["code"] == "invalid_result"

    reviewed = client.post(
        f"/api/v1/work-orders/{wid}/verify",
        json={"decision": "returned", "comment": "确认未恢复，按下一步方案继续处理"},
        headers={"X-User-Id": "21"},
    )
    assert reviewed.status_code == 200
    assert reviewed.json()["status"] == "处理中"
    db = session_factory()
    assert db.get(Alarm, alarm_id).status == "处理中"
    history = json.loads(db.get(WorkOrder, wid).human_edits)
    assert history[-1]["action"] == "主管审核处理进展，继续处理"
    db.close()


def test_supervisor_can_return_self_check_to_engineer(client, session_factory):
    eq_id, alarm_id = _seed(session_factory, status="处理中")
    wid = _processing_wo(session_factory, alarm_id)
    assert client.post(
        f"/api/v1/work-orders/{wid}/submit-verification",
        json=_self_check_payload(), headers={"X-User-Id": "11"},
    ).status_code == 200

    returned = client.post(
        f"/api/v1/work-orders/{wid}/verify",
        json={"decision": "returned", "comment": "观察时间不足"},
        headers={"X-User-Id": "21"},
    )
    assert returned.status_code == 200
    assert returned.json()["status"] == "处理中"
    db = session_factory()
    assert db.get(Alarm, alarm_id).status == "处理中"
    db.close()


def test_engineer_and_supervisor_permissions_are_separated(client, session_factory):
    eq_id, alarm_id = _seed(session_factory, status="处理中")
    wid = _processing_wo(session_factory, alarm_id)
    supervisor_submit = client.post(
        f"/api/v1/work-orders/{wid}/submit-verification",
        json=_self_check_payload(executor_id=21), headers={"X-User-Id": "21"},
    )
    assert supervisor_submit.status_code == 403
    assert client.post(
        f"/api/v1/work-orders/{wid}/submit-verification",
        json=_self_check_payload(), headers={"X-User-Id": "11"},
    ).status_code == 200
    engineer_accept = client.post(
        f"/api/v1/work-orders/{wid}/verify",
        json={"decision": "approved", "comment": "自验通过"},
        headers={"X-User-Id": "11"},
    )
    assert engineer_accept.status_code == 403


def test_processing_cannot_bypass_self_check_form(client, session_factory):
    eq_id, alarm_id = _seed(session_factory, status="处理中")
    wid = _processing_wo(session_factory, alarm_id)
    bypass = client.patch(
        f"/api/v1/work-orders/{wid}/status",
        json={"status": "待验证"}, headers={"X-User-Id": "11"},
    )
    assert bypass.status_code == 400
    assert bypass.json()["error"]["code"] == "invalid_status"


def test_supervisor_can_reassign_processing_work_order(client, session_factory):
    eq_id, alarm_id = _seed(session_factory, status="处理中")
    wid = _processing_wo(session_factory, alarm_id)
    reassigned = client.patch(
        f"/api/v1/work-orders/{wid}",
        json={"assignee_id": 12}, headers={"X-User-Id": "21"},
    )
    assert reassigned.status_code == 200
    assert reassigned.json()["executor_id"] == 12
    assert reassigned.json()["assignee"] == "李工"
    db = session_factory()
    history = json.loads(db.get(WorkOrder, wid).human_edits)
    assert history[-1]["action"] == "重新指派执行人：李工"
    assert history[-1]["user"] == "李主管"
    db.close()


def test_engineer_cannot_take_over_another_engineers_processing_order(client, session_factory):
    eq_id, alarm_id = _seed(session_factory, status="处理中")
    wid = _processing_wo(session_factory, alarm_id)
    response = client.patch(
        f"/api/v1/work-orders/{wid}",
        json={"assignee_id": 12}, headers={"X-User-Id": "12"},
    )
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "permission_denied"


def test_legacy_pending_order_can_backfill_engineer_self_check(client, session_factory):
    eq_id, alarm_id = _seed(session_factory, status="已恢复待验证")
    wid = _processing_wo(session_factory, alarm_id)
    db = session_factory()
    db.get(WorkOrder, wid).status = "待验证"
    db.commit()
    db.close()
    backfilled = client.post(
        f"/api/v1/work-orders/{wid}/submit-verification",
        json=_self_check_payload(), headers={"X-User-Id": "11"},
    )
    assert backfilled.status_code == 200
    assert backfilled.json()["status"] == "待验证"
    assert backfilled.json()["final_root_cause"] == "输出电缆老化"


def test_complete_success(client, session_factory):
    eq_id, a_id = _seed(session_factory)
    wid = _make_wo(session_factory, a_id)
    r = _complete(client, wid)
    assert r.status_code == 200
    assert r.json()["alarm_status"] == "已归档"
    assert client.get("/api/v1/archives/count").json()["count"] == 1
    assert len(client.get("/api/v1/alarms?scope=current").json()) == 0
    detail = client.get(f"/api/v1/archives/{a_id}").json()
    assert detail["disposal"]["root_cause_confirmation"] == "绝缘测试不合格"
    assert detail["disposal"]["actual_repair_action"] == "更换电缆"
    assert detail["disposal"]["processing_result"] == "已恢复正常"
    db = session_factory()
    latest_current = db.query(ParamPoint).filter(
        ParamPoint.equipment_id == eq_id, ParamPoint.name == "电流",
    ).order_by(ParamPoint.ts.desc()).first()
    assert latest_current.value == 105.0
    assert latest_current.source == "维修后验证"
    assert db.get(Equipment, eq_id).running_status == "正常运行"
    db.close()
    status = client.get(f"/api/v1/equipment/{eq_id}/status").json()
    assert status["overall_status"] == "正常"
    assert {p["name"]: p["value"] for p in status["key_params"]}["电流"] == 105.0
    assert client.get("/api/v1/work-orders?scope=current").json() == []
    completed = client.get("/api/v1/work-orders?scope=all").json()[0]
    assert completed["status"] == "已关闭"
    assert completed["closed_at"]
    assert completed["final_root_cause"] == "输出电缆老化"
    assert completed["verifier_id"] == 21


def test_alarm_status_outranks_stale_data_and_counts_events_separately(
    client, session_factory, monkeypatch,
):
    from app.core.config import settings
    monkeypatch.setattr(settings, "telemetry_mode", "real")
    eq_id, a_id = _seed(session_factory)
    db = session_factory()
    db.add_all([
        ParamPoint(equipment_id=eq_id, ts="2025-08-27 09:30:00", name="电压", value=380,
                   unit="V", quality="正常"),
        ParamPoint(equipment_id=eq_id, ts="2025-08-27 09:30:00", name="温度", value=55,
                   unit="℃", quality="正常"),
        ParamPoint(equipment_id=eq_id, ts="2025-08-27 09:30:00", name="频率", value=48,
                   unit="Hz", quality="正常"),
    ])
    db.commit()
    db.close()
    status = client.get(f"/api/v1/equipment/{eq_id}/status").json()
    assert status["overall_status"] == "报警中"
    assert status["data_status"] == "数据过期"
    overview = client.get("/api/v1/equipment/overview").json()
    assert overview["data_stale"] == 1
    assert overview["data_abnormal"] == 0
    assert overview["alerting"] == 1
    assert overview["current_alarm_count"] == 1
    assert overview["alarm_equipment_count"] == 1
    assert overview["items"][0]["status"] == "报警中"
    assert overview["items"][0]["data_status"] == "数据过期"


def test_mock_overview_refreshes_stale_online_device_without_current_alarm(client, session_factory):
    eq_id, a_id = _seed(session_factory)
    db = session_factory()
    alarm = db.get(Alarm, a_id)
    alarm.status = "已归档"
    db.commit()
    db.close()

    overview = client.get("/api/v1/equipment/overview").json()
    assert overview["normal"] == 1
    assert overview["data_stale"] == 0
    assert overview["items"][0]["status"] == "正常"
    db = session_factory()
    latest = db.query(ParamPoint).filter(
        ParamPoint.equipment_id == eq_id,
    ).order_by(ParamPoint.ts.desc()).first()
    assert latest.source == "Mock在线心跳"
    db.close()


def test_mock_telemetry_is_independent_from_llm_and_preserves_alarm_values(
    client, session_factory, monkeypatch,
):
    from app.core.config import settings
    monkeypatch.setattr(settings, "llm_mode", "real")
    monkeypatch.setattr(settings, "telemetry_mode", "mock")
    eq_id, a_id = _seed(session_factory)
    db = session_factory()
    eq = db.get(Equipment, eq_id)
    eq.running_status = "异常运行"
    db.add(ParamPoint(
        equipment_id=eq_id, ts="2025-08-27 09:31:00", name="电流", value=150.0,
        unit="A", quality="正常", source="报警模拟",
    ))
    db.commit()
    db.close()

    status = client.get(f"/api/v1/equipment/{eq_id}/status").json()
    assert status["overall_status"] == "报警中"
    assert status["data_status"] == "正常"
    assert {p["name"]: p["value"] for p in status["key_params"]}["电流"] == 150.0
    db = session_factory()
    latest = db.query(ParamPoint).filter(
        ParamPoint.equipment_id == eq_id, ParamPoint.name == "电流",
    ).order_by(ParamPoint.ts.desc(), ParamPoint.id.desc()).first()
    assert latest.source == "Mock报警心跳"
    assert latest.value == 150.0
    assert db.get(Equipment, eq_id).running_status == "异常运行"
    db.close()


def test_pending_handle_alarm_is_counted_as_handling(client, session_factory):
    eq_id, a_id = _seed(session_factory, status="待处理")
    status = client.get(f"/api/v1/equipment/{eq_id}/status").json()
    assert status["overall_status"] == "处理中"
    overview = client.get("/api/v1/equipment/overview").json()
    assert overview["handling"] == 1
    assert overview["alerting"] == 0
    assert overview["current_alarm_count"] == 1
    assert overview["alarm_equipment_count"] == 1


def test_latest_equipment_status_keeps_low_frequency_parameters_visible(client, session_factory):
    db = session_factory()
    eq = Equipment(
        code="EQ-MULTI", name="多频率参数设备", device_type="vfd", model="M1",
        site="一厂", online_status="在线", data_quality="正常",
        supported_alarms="[]", allowed_params=json.dumps(["电流", "电压", "温度", "频率"]),
    )
    db.add(eq)
    db.commit()
    db.refresh(eq)
    base = datetime.now() - timedelta(minutes=1)
    for name, value, unit in (("电流", 100, "A"), ("电压", 380, "V"), ("温度", 60, "℃"), ("频率", 48, "Hz")):
        db.add(ParamPoint(
            equipment_id=eq.id, ts=base.strftime("%Y-%m-%d %H:%M:%S"),
            name=name, value=value, unit=unit, quality="正常",
        ))
    for i in range(15):
        db.add(ParamPoint(
            equipment_id=eq.id,
            ts=(base + timedelta(seconds=i + 1)).strftime("%Y-%m-%d %H:%M:%S"),
            name="温度", value=60 + i / 10, unit="℃", quality="正常",
        ))
    db.commit()
    eq_id = eq.id
    db.close()

    status = client.get(f"/api/v1/equipment/{eq_id}/status").json()
    params = {p["name"]: p for p in status["key_params"]}
    assert params["电压"]["value"] == 380
    assert params["频率"]["value"] == 48
    assert all(p["status"] != "缺失" for p in params.values())


def test_unrecovered_completion_keeps_last_abnormal_parameter(client, session_factory):
    eq_id, a_id = _seed(session_factory)
    wid = _make_wo(session_factory, a_id)
    db = session_factory()
    db.add(ParamPoint(
        equipment_id=eq_id, ts="2025-08-27 10:00:00", name="电流", value=150.0,
        unit="A", quality="正常", source="IoT01", sample_rate="5秒",
    ))
    db.commit()
    db.close()
    r = _complete(client, wid, _payload(
        alarm_recovered=False, processing_result="unresolved",
    ))
    assert r.status_code == 200
    db = session_factory()
    latest_current = db.query(ParamPoint).filter(
        ParamPoint.equipment_id == eq_id, ParamPoint.name == "电流",
    ).order_by(ParamPoint.ts.desc()).first()
    assert latest_current.value == 150.0
    assert latest_current.source != "维修后验证"
    db.close()


def test_any_same_site_supervisor_can_verify_and_is_recorded(client, session_factory):
    eq_id, a_id = _seed(session_factory)
    wid = _make_wo(session_factory, a_id)
    db = session_factory()
    db.get(WorkOrder, wid).verifier_id = 21  # 兼容旧数据中曾预绑定李主管的工单
    db.commit()
    db.close()

    r = _complete(client, wid, _payload(verifier_id=22), user_id=22)
    assert r.status_code == 200
    db = session_factory()
    wo = db.get(WorkOrder, wid)
    assert wo.verifier_id == 22
    history = json.loads(wo.human_edits or "[]")
    assert history[-1]["user"] == "张主管"
    db.close()


def test_archive_generic_search_matches_equipment_alarm_and_root_cause(client, session_factory):
    eq_id, a_id = _seed(session_factory)
    wid = _make_wo(session_factory, a_id)
    assert _complete(client, wid).status_code == 200
    for keyword in ("EQ-T1", "E.OC", "输出电缆老化"):
        data = client.get("/api/v1/archives", params={"search": keyword}).json()
        assert data["total"] == 1

    paged = client.get("/api/v1/archives", params={"page": 1, "page_size": 8}).json()
    assert paged["page"] == 1
    assert paged["page_size"] == 8
    assert paged["total_pages"] == 1
    assert len(paged["items"]) == 1


def test_archive_correction_updates_contract_fields_and_rejects_blank(client, session_factory):
    eq_id, a_id = _seed(session_factory)
    wid = _make_wo(session_factory, a_id)
    assert _complete(client, wid).status_code == 200

    blank = client.post(f"/api/v1/archives/{a_id}/correct", json={
        "user": "张工", "final_root_cause": "",
    })
    assert blank.status_code == 400
    assert blank.json()["error"]["code"] == "incomplete"

    changed = client.post(f"/api/v1/archives/{a_id}/correct", json={
        "user": "张工", "root_cause_confirmation": "复测确认",
        "actual_repair_action": "更换电缆并加固", "reason": "复盘更正",
    })
    assert changed.status_code == 200
    assert changed.json()["archive_version"] == 1
    detail = client.get(f"/api/v1/archives/{a_id}").json()
    assert detail["disposal"]["root_cause_confirmation"] == "复测确认"
    assert detail["disposal"]["actual_repair_action"] == "更换电缆并加固"


def test_false_positive_is_archived_with_reason_and_business_result(client, session_factory):
    eq_id, a_id = _seed(session_factory)
    resp = client.post(f"/api/v1/alarms/{a_id}/confirm-false-positive", json={
        "reason": " 传感器校准测试触发 ", "operator": "张工",
    })
    assert resp.status_code == 200
    assert resp.json()["status"] == "已确认误报"
    item = client.get("/api/v1/archives", params={"result": "已确认误报"}).json()["items"][0]
    assert item["result"] == "已确认误报"
    detail = client.get(f"/api/v1/archives/{a_id}").json()
    assert detail["alarm"]["false_positive_reason"] == "传感器校准测试触发"

    duplicate = client.post(f"/api/v1/alarms/{a_id}/confirm-false-positive", json={"reason": "重复"})
    assert duplicate.status_code == 400
    assert duplicate.json()["error"]["code"] == "invalid_status"


def test_benign_false_positive_restores_mock_parameters(client, session_factory):
    eq_id, a_id = _seed(session_factory)
    db = session_factory()
    db.add(ParamPoint(
        equipment_id=eq_id, ts=datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        name="温度", value=95.0, unit="℃", quality="正常", source="IoT网关01",
    ))
    db.commit()
    db.close()
    response = client.post(f"/api/v1/alarms/{a_id}/confirm-false-positive", json={
        "reason": "维护或调试测试触发", "operator": "张工",
    })
    assert response.status_code == 200
    status = client.get(f"/api/v1/equipment/{eq_id}/status").json()
    assert status["overall_status"] == "正常"
    assert {p["name"]: p["value"] for p in status["key_params"]}["温度"] == 55.0


def test_missing_final_root_cause_returns_field_error(client, session_factory):
    eq_id, a_id = _seed(session_factory)
    wid = _make_wo(session_factory, a_id)
    p = _payload(); p.pop("final_root_cause")
    r = _complete(client, wid, p)
    assert r.status_code == 422
    fields = r.json()["error"]["fields"]
    assert any(f["field"] == "final_root_cause" for f in fields)


def test_executor_id_string_returns_error(client, session_factory):
    eq_id, a_id = _seed(session_factory)
    wid = _make_wo(session_factory, a_id)
    r = _complete(client, wid, _payload(executor_id="abc"))
    assert r.status_code == 422
    assert any(f["field"] == "executor_id" for f in r.json()["error"]["fields"])


def test_observation_minutes_string_returns_error(client, session_factory):
    eq_id, a_id = _seed(session_factory)
    wid = _make_wo(session_factory, a_id)
    r = _complete(client, wid, _payload(observation_duration_minutes="30分钟"))
    assert r.status_code == 422
    assert any(f["field"] == "observation_duration_minutes" for f in r.json()["error"]["fields"])


def test_processing_result_enum_error(client, session_factory):
    eq_id, a_id = _seed(session_factory)
    wid = _make_wo(session_factory, a_id)
    r = _complete(client, wid, _payload(processing_result="已恢复正常"))
    assert r.status_code == 422
    assert any(f["field"] == "processing_result" for f in r.json()["error"]["fields"])


def test_executor_not_exist(client, session_factory):
    eq_id, a_id = _seed(session_factory)
    wid = _make_wo(session_factory, a_id)
    r = _complete(client, wid, _payload(executor_id=999))
    assert r.status_code == 400
    assert r.json()["error"]["code"] == "user_not_found"


def test_verifier_no_permission(client, session_factory):
    eq_id, a_id = _seed(session_factory)
    wid = _make_wo(session_factory, a_id)
    r = _complete(client, wid, _payload(verifier_id=12), user_id=12)
    assert r.status_code == 403
    assert r.json()["error"]["code"] == "permission_denied"


def test_high_risk_separation_of_duty(client, session_factory):
    eq_id, a_id = _seed(session_factory)
    wid = _make_wo(session_factory, a_id)
    r = _complete(client, wid, _payload(verifier_id=11, executor_id=11), user_id=11)
    assert r.status_code == 403
    assert r.json()["error"]["code"] == "permission_denied"


def test_duplicate_submit_no_duplicate_archive(client, session_factory):
    eq_id, a_id = _seed(session_factory)
    wid = _make_wo(session_factory, a_id)
    assert _complete(client, wid).status_code == 200
    r2 = _complete(client, wid)
    assert r2.status_code == 400
    assert r2.json()["error"]["code"] in ("already_closed", "already_archived")
    assert client.get("/api/v1/archives/count").json()["count"] == 1


def test_complete_rollback_on_failure(client, session_factory):
    """校验失败时工单不应被关闭、报警不应被归档（事务回滚）。"""
    eq_id, a_id = _seed(session_factory)
    wid = _make_wo(session_factory, a_id)
    # 工程师无验证权限 → 校验在写库前失败，事务不应有任何提交
    r = _complete(client, wid, _payload(verifier_id=11), user_id=11)
    assert r.status_code == 403
    db = session_factory()
    wo = db.get(WorkOrder, wid)
    assert wo.status == "待验证"       # 未被关闭
    alarm = db.get(Alarm, a_id)
    assert alarm.status == "报警中"     # 未被归档
    assert client.get("/api/v1/archives/count").json()["count"] == 0
    db.close()
