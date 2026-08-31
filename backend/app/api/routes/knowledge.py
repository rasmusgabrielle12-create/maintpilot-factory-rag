"""知识库相关路由。"""
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.api.deps import get_db
from app.core.config import settings
from app.models import Document
from app.schemas.schemas import IngestRequest, KnowledgeStats
from app.services import ingest as ingest_svc
from app.services.rag import retriever

router = APIRouter(prefix="/knowledge", tags=["knowledge"])


@router.post("/ingest")
def ingest_knowledge(body: IngestRequest = None, db: Session = Depends(get_db)):
    body = body or IngestRequest()
    result = ingest_svc.ingest(body.docs_dir)
    retriever.reset_cache()
    return result


@router.get("/stats", response_model=KnowledgeStats)
def knowledge_stats(db: Session = Depends(get_db)):
    docs = db.query(Document).all()
    return KnowledgeStats(
        chunk_count=retriever.get_store().count(),
        model=settings.embed_model,
        index_dir=str(settings.index_dir),
        effective_docs=sum(1 for d in docs if d.review_status == "已生效"),
        pending_docs=sum(1 for d in docs if d.review_status in ("待解析", "待审核")),
        expired_docs=sum(1 for d in docs if d.review_status == "已作废"),
        covered_models=len({d.model for d in docs if d.review_status == "已生效"}),
    )


@router.get("/documents")
def list_documents(db: Session = Depends(get_db)):
    return [
        {
            "id": d.id, "name": d.name, "doc_type": d.doc_type,
            "manufacturer": d.manufacturer, "device_type": d.device_type,
            "model": d.model, "alarm_codes": d.alarm_code_list,
            "version": d.version, "review_status": d.review_status,
            "risk_level": d.risk_level, "reviewer": d.reviewer,
        }
        for d in db.query(Document).order_by(Document.id).all()
    ]
