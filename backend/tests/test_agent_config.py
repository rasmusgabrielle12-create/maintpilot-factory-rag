import json

from app.services import agent_config


def test_update_agent_config_persists_model_and_prompt_without_exposing_key(tmp_path, monkeypatch):
    prompt_dir = tmp_path / "backend" / "app" / "services" / "prompts"
    config_dir = tmp_path / "config"
    prompt_dir.mkdir(parents=True)
    config_dir.mkdir()
    agent_ids = ["orchestrator", "alarm_overview", "candidate_cause", "verification_disposition"]
    prompt_paths = {}
    for agent_id in agent_ids:
        path = prompt_dir / f"{agent_id}.txt"
        path.write_text("原始提示词内容足够长，用于测试配置读取和更新。" * 4, encoding="utf-8")
        prompt_paths[agent_id] = str(path.relative_to(tmp_path))

    config = {
        "version": "test",
        "orchestrator": {
            "id": "orchestrator",
            "name": "总控 Agent",
            "enabled": True,
            "model": "inherit",
            "base_url": "https://api.example.com/v1",
            "api_key_env": "LLM_API_KEY",
            "temperature": 0,
            "prompt_file": prompt_paths["orchestrator"],
            "execution_order": [
                "alarm_overview", "candidate_cause", "verification_disposition",
            ],
        },
        "agents": [
            {
                "id": agent_id,
                "name": agent_id,
                "enabled": True,
                "model": "inherit",
                "base_url": "https://api.example.com/v1",
                "api_key_env": "LLM_API_KEY",
                "temperature": 0.1,
                "prompt_file": prompt_paths[agent_id],
            }
            for agent_id in agent_ids[1:]
        ],
    }
    config_path = config_dir / "agent_orchestration.json"
    config_path.write_text(json.dumps(config, ensure_ascii=False), encoding="utf-8")
    (tmp_path / ".env").write_text("OVERVIEW_AGENT_API_KEY=test-secret\n", encoding="utf-8")
    monkeypatch.setattr(agent_config, "PROJECT_ROOT", tmp_path)
    monkeypatch.setattr(agent_config, "AGENT_CONFIG_PATH", config_path)

    new_prompt = "你是报警概览 Agent，只能整理输入中可追溯的事实和有效知识编号，不得生成故障根因。" * 2
    result = agent_config.update_agent_config(
        "alarm_overview",
        {
            "model": "provider-model-overview",
            "base_url": "https://provider.example/v1/",
            "api_key_env": "OVERVIEW_AGENT_API_KEY",
            "temperature": 0.2,
            "prompt_content": new_prompt,
        },
        "李主管",
    )

    saved = json.loads(config_path.read_text(encoding="utf-8"))
    overview = next(item for item in saved["agents"] if item["id"] == "alarm_overview")
    assert overview["model"] == "provider-model-overview"
    assert overview["base_url"] == "https://provider.example/v1"
    assert overview["api_key_env"] == "OVERVIEW_AGENT_API_KEY"
    assert saved["updated_by"] == "李主管"
    assert (tmp_path / prompt_paths["alarm_overview"]).read_text(encoding="utf-8").strip() == new_prompt
    public_overview = next(item for item in result["agents"] if item["id"] == "alarm_overview")
    assert public_overview["api_key_configured"] is True
    assert '"api_key"' not in json.dumps(result)
