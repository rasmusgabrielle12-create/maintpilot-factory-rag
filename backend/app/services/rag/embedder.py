"""本地 Embedding 模型（sentence-transformers），内网可用。"""
from pathlib import Path

from app.core.config import PROJECT_ROOT, settings

_model = None
_load_error = None


def get_model():
    global _model, _load_error
    if _model is None and _load_error is None:
        try:
            from sentence_transformers import SentenceTransformer

            model = settings.embed_model
            if not model.startswith(("http", "/", "~")):
                p = Path(model)
                if not p.is_absolute():
                    p = PROJECT_ROOT / p
                if p.exists():
                    model = str(p.resolve())
            _model = SentenceTransformer(model, device=settings.embed_device)
        except Exception as e:  # noqa: BLE001
            _load_error = e
    if _load_error is not None:
        raise RuntimeError(
            f"无法加载 Embedding 模型 '{settings.embed_model}'：{_load_error}\n"
            "请检查网络（首次运行需联网下载模型），"
            "或将 EMBED_MODEL 指向本地已下载的模型目录。"
        )
    return _model


def embed_documents(texts):
    if not texts:
        return []
    return get_model().encode(list(texts), normalize_embeddings=True, show_progress_bar=False)


def embed_query(text):
    q = (settings.query_instruction or "") + text
    return get_model().encode([q], normalize_embeddings=True, show_progress_bar=False)[0]
