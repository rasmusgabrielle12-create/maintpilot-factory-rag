"""应用配置：从项目根目录 .env 读取（Pydantic Settings）。"""
from functools import lru_cache
from pathlib import Path

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# factory-rag/backend/app/core/config.py -> 上溯 3 级到 factory-rag/
PROJECT_ROOT = Path(__file__).resolve().parents[3]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(PROJECT_ROOT / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # ---- LLM（DeepSeek，OpenAI 兼容）----
    llm_api_key: str = ""
    llm_base_url: str = "https://api.deepseek.com"
    llm_model: str = "deepseek-v4-flash"
    llm_mode: str = "auto"  # auto / mock / real
    telemetry_mode: str = "mock"  # mock / real；与 LLM 模式相互独立
    agent_mode: str = "multi"  # multi / single
    llm_timeout_seconds: float = 30.0  # 单次模型请求超时
    investigation_timeout_seconds: float = 200.0  # 整条调查最大耗时

    # ---- Embedding ----
    embed_model: str = "BAAI/bge-small-zh-v1.5"
    embed_device: str = "cpu"
    query_instruction: str = "为这个句子生成表示以用于检索相关文章："

    # ---- 目录 ----
    data_dir: Path = PROJECT_ROOT / "data"
    docs_dir: Path = PROJECT_ROOT / "data" / "docs"
    db_path: Path = PROJECT_ROOT / "data" / "factory.db"
    index_dir: Path = PROJECT_ROOT / "data" / "index"

    # ---- 报警参数时间窗口（分钟）----
    param_before_min: int = 30
    param_after_min: int = 10
    param_stale_minutes: int = 10  # 参数超过该分钟数视为过期

    # ---- 分块 / 检索 ----
    chunk_size: int = 500
    chunk_overlap: int = 80
    top_k: int = 12
    candidates: int = 48

    @model_validator(mode="after")
    def _resolve_paths(self):
        for name in ("data_dir", "docs_dir", "db_path", "index_dir"):
            p = Path(getattr(self, name))
            if not p.is_absolute():
                setattr(self, name, PROJECT_ROOT / p)
        return self

    @property
    def use_mock(self) -> bool:
        if self.llm_mode == "real":
            return False
        if self.llm_mode == "mock":
            return True
        # auto：无 Key 时自动 mock，有 Key 走真实模型
        return not self.llm_api_key

    def ensure_dirs(self):
        for d in (self.data_dir, self.docs_dir, self.index_dir):
            Path(d).mkdir(parents=True, exist_ok=True)


@lru_cache
def get_settings() -> Settings:
    s = Settings()
    s.ensure_dirs()
    return s


settings = get_settings()
