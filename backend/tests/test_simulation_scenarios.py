from collections import Counter

from app.services.simulate import (
    ALARM_TYPES, PROFILE_SIGNATURES, SIMULATION_SCENARIOS, scenarios_for_device_type,
)


def test_all_knowledge_fault_scenarios_are_registered_and_consistent():
    assert len(ALARM_TYPES) == 19
    existing_codes = {
        "E.OC", "E.OH", "E.OV", "SYS-P-LOW", "M-OVERHEAT",
        "TEMP-HIGH", "OIL-P-LOW", "PRES-LOW",
    }
    assert all(
        info.get("origin") == "project_event"
        for code, info in ALARM_TYPES.items()
        if code not in existing_codes
    )
    assert len(SIMULATION_SCENARIOS) == 56
    assert len({item["id"] for item in SIMULATION_SCENARIOS}) == 56
    assert Counter(item["device_type"] for item in SIMULATION_SCENARIOS) == {
        "vfd": 12,
        "hydraulic": 9,
        "motor": 12,
        "air_compressor": 23,
    }
    assert {item["alarm_code"] for item in SIMULATION_SCENARIOS} == set(ALARM_TYPES)
    for item in SIMULATION_SCENARIOS:
        assert item["profile"] in PROFILE_SIGNATURES
        assert item["device_type"] in ALARM_TYPES[item["alarm_code"]]["device_types"]
        assert item["name"] and item["observation"] and item["source"]


def test_public_scenario_catalog_hides_internal_profile_name():
    rows = scenarios_for_device_type("hydraulic")
    assert len(rows) == 9
    assert len(scenarios_for_device_type("hydraulic", "SYS-P-LOW")) == 6
    assert {
        item["alarm_code"] for item in rows
    } == {
        "SYS-P-LOW", "HYD-TEMP-HIGH", "HYD-MOTION-UNSTABLE",
        "HYD-HOLD-PRESSURE-LOSS",
    }
    assert all("profile" not in item for item in rows)
    assert {item["id"] for item in rows} >= {
        "HYD-PRESSURE-SENSOR", "HYD-SUCTION-AIR", "HYD-PUMP-WEAR",
        "HYD-RELIEF-BYPASS", "HYD-ACTUATOR-LEAK", "HYD-EXTERNAL-LEAK",
    }
