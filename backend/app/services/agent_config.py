"""Agent 编排配置：文件是唯一配置来源，接口与运行时读取同一份内容。"""
import json
import os
import re
from datetime import datetime
from pathlib import Path

from dotenv import dotenv_values

from app.core.config import settings


PROJECT_ROOT = Path(__file__).resolve().parents[3]
AGENT_CONFIG_PATH = PROJECT_ROOT / "config" / "agent_orchestration.json"
REQUIRED_AGENT_IDS = {"alarm_overview", "candidate_cause", "verification_disposition"}
EDITABLE_AGENT_IDS = REQUIRED_AGENT_IDS | {"orchestrator"}


def load_agent_config() -> dict:
    data = json.loads(AGENT_CONFIG_PATH.read_text(encoding="utf-8"))
    agents = data.get("agents") or []
    ids = {agent.get("id") for agent in agents}
    missing = REQUIRED_AGENT_IDS - ids
    if missing:
        raise ValueError(f"Agent 配置缺少角色: {sorted(missing)}")
    order = data.get("orchestrator", {}).get("execution_order") or []
    if order != ["alarm_overview", "candidate_cause", "verification_disposition"]:
        raise ValueError("总控 Agent 执行顺序必须与三个业务页面一致")
    return data


def get_agent_config(agent_id: str, config: dict = None) -> dict:
    config = config or load_agent_config()
    if agent_id == "orchestrator":
        return config.get("orchestrator") or {}
    for agent in config.get("agents") or []:
        if agent.get("id") == agent_id:
            return agent
    raise ValueError(f"Agent 配置不存在: {agent_id}")


def load_agent_prompt(agent: dict) -> str:
    relative = agent.get("prompt_file")
    if not relative:
        return ""
    path = (PROJECT_ROOT / relative).resolve()
    if PROJECT_ROOT not in path.parents:
        raise ValueError("Agent prompt_file 超出项目目录")
    return path.read_text(encoding="utf-8")


def resolve_agent_runtime(agent: dict) -> dict:
    env_name = agent.get("api_key_env") or "LLM_API_KEY"
    api_key = _read_api_key(env_name)
    if not api_key:
        raise ValueError(f"{agent.get('name') or agent.get('id')} 缺少环境变量 {env_name}")
    model = settings.llm_model if agent.get("model") == "inherit" else agent.get("model")
    if not model:
        raise ValueError(f"{agent.get('name') or agent.get('id')} 未配置模型")
    return {
        "model": model,
        "base_url": agent.get("base_url") or settings.llm_base_url,
        "api_key": api_key,
        "temperature": float(agent.get("temperature", 0.1)),
    }


def _read_api_key(env_name: str) -> str:
    """只在服务端读取密钥；公开配置响应不得返回该值。"""
    file_env = dotenv_values(PROJECT_ROOT / ".env")
    return os.getenv(env_name) or file_env.get(env_name) or ""


def public_agent_config() -> dict:
    data = load_agent_config()
    editable_agents = [data.get("orchestrator") or {}, *(data.get("agents") or [])]
    for agent in editable_agents:
        agent["prompt_content"] = load_agent_prompt(agent)
        deterministic = str(agent.get("engine") or "").startswith("deterministic_")
        agent["effective_model"] = (
            "不调用模型（确定性状态机）"
            if deterministic
            else settings.llm_model if agent.get("model") == "inherit" else agent.get("model")
        )
        agent["api_key_configured"] = False if deterministic else bool(
            _read_api_key(agent.get("api_key_env") or "LLM_API_KEY")
        )
    effective_models = [
        agent.get("effective_model") for agent in editable_agents
        if not str(agent.get("engine") or "").startswith("deterministic_")
    ]
    data["effective_runtime"] = {
        "agent_mode": settings.agent_mode,
        "llm_mode": "mock" if settings.use_mock else "real",
        "llm_model": settings.llm_model,
        "knowledge_top_k": settings.top_k,
        "retrieval_candidates": settings.candidates,
        "llm_timeout_seconds": settings.llm_timeout_seconds,
        "investigation_timeout_seconds": settings.investigation_timeout_seconds,
        "config_path": str(AGENT_CONFIG_PATH),
        "models_are_distinct": len(effective_models) == len(set(effective_models)),
    }
    return data


def update_agent_config(agent_id: str, payload: dict, updated_by: str) -> dict:
    if agent_id not in EDITABLE_AGENT_IDS:
        raise ValueError(f"不允许修改的 Agent: {agent_id}")
    data = load_agent_config()
    agent = get_agent_config(agent_id, data)

    model = str(payload.get("model") or "").strip()
    base_url = str(payload.get("base_url") or "").strip().rstrip("/")
    api_key_env = str(payload.get("api_key_env") or "").strip()
    prompt_content = str(payload.get("prompt_content") or "").strip()
    try:
        temperature = float(payload.get("temperature", 0.1))
    except (TypeError, ValueError) as exc:
        raise ValueError("temperature 必须是数字") from exc

    if not model:
        raise ValueError("model 不能为空；使用全局模型请填写 inherit")
    if not base_url.startswith(("http://", "https://")):
        raise ValueError("base_url 必须以 http:// 或 https:// 开头")
    if not re.fullmatch(r"[A-Z][A-Z0-9_]*", api_key_env):
        raise ValueError("api_key_env 必须是大写环境变量名")
    if not 0 <= temperature <= 1:
        raise ValueError("temperature 必须在 0～1 之间")
    if len(prompt_content) < 50:
        raise ValueError("Prompt 过短，至少需要 50 个字符")

    prompt_path = (PROJECT_ROOT / agent["prompt_file"]).resolve()
    if PROJECT_ROOT not in prompt_path.parents:
        raise ValueError("Prompt 文件超出项目目录")

    agent.update({
        "model": model,
        "base_url": base_url,
        "api_key_env": api_key_env,
        "temperature": temperature,
    })
    data["updated_at"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    data["updated_by"] = updated_by

    prompt_tmp = prompt_path.with_suffix(prompt_path.suffix + ".tmp")
    config_tmp = AGENT_CONFIG_PATH.with_suffix(".json.tmp")
    prompt_tmp.write_text(prompt_content + "\n", encoding="utf-8")
    config_tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    prompt_tmp.replace(prompt_path)
    config_tmp.replace(AGENT_CONFIG_PATH)
    return public_agent_config()
