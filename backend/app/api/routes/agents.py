"""Agent 编排配置与运行说明。"""
from fastapi import APIRouter, Depends
from pydantic import BaseModel

from app.api.deps import get_current_user
from app.core.errors import AppError
from app.models import User
from app.services.agent_config import public_agent_config, update_agent_config


router = APIRouter(prefix="/agents", tags=["agents"])


class AgentConfigUpdate(BaseModel):
    model: str
    base_url: str
    api_key_env: str
    temperature: float
    prompt_content: str


def require_agent_manager(user: User) -> None:
    if user.role not in ("设备主管", "系统管理员") and "专家" not in (user.role or ""):
        raise AppError("forbidden", "只有设备主管或专业专家可以查看和修改 Agent 配置", 403)


@router.get("/config")
def get_agents_config(user: User = Depends(get_current_user)):
    require_agent_manager(user)
    return public_agent_config()


@router.put("/config/{agent_id}")
def save_agent_config(
    agent_id: str,
    body: AgentConfigUpdate,
    user: User = Depends(get_current_user),
):
    require_agent_manager(user)
    try:
        return update_agent_config(agent_id, body.model_dump(), user.name)
    except ValueError as exc:
        raise AppError("invalid_agent_config", str(exc), 400) from exc
