"""FastAPI 入口。启动：uvicorn app.main:app --reload --port 8000"""
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from app.api.routes import agents, alarms, archives, equipment, investigations, knowledge, users, work_orders
from app.core.config import settings
from app.core.errors import register_exception_handlers
from app.db import Base, engine
from app.services.seed import ensure_demo_experts

# 本地 MVP：启动即建表（Alembic 迁移待引入，见阶段文档）
Base.metadata.create_all(bind=engine)
ensure_demo_experts()

app = FastAPI(title="报警调查与处置 Agent", version="0.2.0")
register_exception_handlers(app)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://127.0.0.1:3000", "http://localhost:3000"],
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "X-User-Id", "Idempotency-Key"],
)

app.include_router(alarms.router, prefix="/api/v1")
app.include_router(equipment.router, prefix="/api/v1")
app.include_router(investigations.router, prefix="/api/v1")
app.include_router(work_orders.router, prefix="/api/v1")
app.include_router(knowledge.router, prefix="/api/v1")
app.include_router(archives.router, prefix="/api/v1")
app.include_router(users.router, prefix="/api/v1")
app.include_router(agents.router, prefix="/api/v1")


@app.get("/healthz")
def healthz():
    return {"status": "ok", "mock_llm": settings.use_mock}


static_dir = Path(__file__).resolve().parent / "static"
app.mount("/", StaticFiles(directory=static_dir, html=True), name="static")
