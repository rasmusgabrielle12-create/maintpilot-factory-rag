import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.core.config import settings
from app.db import Base, get_db
from app.main import app


@pytest.fixture(autouse=True)
def force_mock_llm(monkeypatch):
    """测试始终离线运行，避免本地真实 Key 改变断言或产生 API 费用。"""
    monkeypatch.setattr(settings, "llm_mode", "mock")
    monkeypatch.setattr(settings, "telemetry_mode", "mock")


@pytest.fixture
def session_factory(tmp_path):
    engine = create_engine(
        f"sqlite:///{tmp_path / 'test.db'}",
        connect_args={"check_same_thread": False},
    )
    Base.metadata.create_all(bind=engine)
    return sessionmaker(bind=engine)


@pytest.fixture
def client(session_factory):
    def override_get_db():
        db = session_factory()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()
