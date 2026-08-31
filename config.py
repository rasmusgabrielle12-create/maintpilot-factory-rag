"""全局配置：从环境变量 / .env 读取。"""
import os
from pathlib import Path

from dotenv import load_dotenv

load_dotenv()

BASE_DIR = Path(__file__).resolve().parent

# ---- 数据与索引目录 ----
DATA_DIR = Path(os.getenv("DATA_DIR", str(BASE_DIR / "data")))
DOCS_DIR = Path(os.getenv("DOCS_DIR", str(DATA_DIR / "docs")))
INDEX_DIR = Path(os.getenv("INDEX_DIR", str(DATA_DIR / "index")))
DOCS_DIR.mkdir(parents=True, exist_ok=True)
INDEX_DIR.mkdir(parents=True, exist_ok=True)

# ---- Embedding ----
EMBED_MODEL = os.getenv("EMBED_MODEL", "BAAI/bge-small-zh-v1.5")
EMBED_DEVICE = os.getenv("EMBED_DEVICE", "cpu")
# bge 系列模型检索时的 query 指令前缀（换用非 bge 模型请留空）
QUERY_INSTRUCTION = os.getenv(
    "QUERY_INSTRUCTION", "为这个句子生成表示以用于检索相关文章："
)

# ---- 分块 ----
CHUNK_SIZE = int(os.getenv("CHUNK_SIZE", "500"))
CHUNK_OVERLAP = int(os.getenv("CHUNK_OVERLAP", "80"))

# ---- 数据库 ----
DB_PATH = Path(os.getenv("DB_PATH", str(DATA_DIR / "factory.db")))

# ---- 报警参数时间窗口（分钟）----
PARAM_BEFORE_MIN = int(os.getenv("PARAM_BEFORE_MIN", "30"))
PARAM_AFTER_MIN = int(os.getenv("PARAM_AFTER_MIN", "10"))

# ---- 检索 ----
TOP_K = int(os.getenv("TOP_K", "5"))
# 向量 / BM25 各自取多少候选进入融合
CANDIDATES = int(os.getenv("CANDIDATES", "20"))

# ---- DeepSeek（OpenAI 兼容）----
LLM_BASE_URL = os.getenv("LLM_BASE_URL", "https://api.deepseek.com")
LLM_API_KEY = os.getenv("LLM_API_KEY") or os.getenv("DEEPSEEK_API_KEY", "")
LLM_MODEL = os.getenv("LLM_MODEL", "deepseek-chat")
