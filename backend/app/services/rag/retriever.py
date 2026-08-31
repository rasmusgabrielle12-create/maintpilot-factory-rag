"""混合检索：向量 + BM25 关键词，RRF 融合 + 设备上下文硬过滤。"""
import logging

import jieba
import numpy as np
from rank_bm25 import BM25Okapi

from app.core.config import settings
from app.services.rag import embedder, store

jieba.setLogLevel(logging.WARNING)

_store = None
_bm25 = None
_bm25_chunk_count = -1


def _tokenize(text):
    return [t for t in jieba.lcut(text) if t.strip()]


def get_store():
    global _store
    if _store is None:
        _store = store.VectorStore().load()
    return _store


def _get_bm25():
    global _bm25, _bm25_chunk_count
    s = get_store()
    if _bm25 is None or _bm25_chunk_count != s.count():
        corpus = [_tokenize(c["text"]) for c in s.chunks]
        _bm25 = BM25Okapi(corpus) if corpus else None
        _bm25_chunk_count = s.count()
    return _bm25


def reset_cache():
    global _store, _bm25, _bm25_chunk_count
    _store = None
    _bm25 = None
    _bm25_chunk_count = -1


def _rrf_merge(ranked_lists, k=60):
    scores = {}
    for ranked in ranked_lists:
        for rank, (idx, _score) in enumerate(ranked):
            scores[idx] = scores.get(idx, 0.0) + 1.0 / (k + rank + 1)
    return sorted(scores.items(), key=lambda x: -x[1])


def _match(source, doc_index, filters):
    """设备上下文硬过滤：来源文档必须适用当前设备型号且处于已生效状态。"""
    if not doc_index:
        return True
    doc = doc_index.get(source)
    if not doc:
        return False  # 未知来源文档不允许进入检索
    if doc.get("review_status") != "已生效":
        return False
    if filters.get("device_type") and doc.get("device_type") != filters["device_type"]:
        return False
    if filters.get("model") and doc.get("model") not in ("*", filters["model"]):
        return False
    if filters.get("alarm_code"):
        codes = doc.get("alarm_codes") or []
        if codes and filters["alarm_code"] not in codes:
            return False
    return True


def _mask(scores, valid):
    """把无效知识块的分数置为 -inf。"""
    masked = np.asarray(scores, dtype="float64").copy()
    if valid is not None:
        for i in range(len(masked)):
            if i not in valid:
                masked[i] = -np.inf
    return masked


def retrieve(query, top_k=None, doc_index=None, filters=None):
    """检索知识，支持按设备类型/型号/报警码/文档状态硬过滤。"""
    top_k = top_k or settings.top_k
    s = get_store()
    if s.count() == 0:
        return []

    valid = None
    if doc_index and filters:
        valid = {
            i for i, c in enumerate(s.chunks)
            if _match(c["meta"].get("source"), doc_index, filters)
        }
        if not valid:
            return []

    ranked = []

    # 1) 向量检索（硬过滤后取 top）
    try:
        qemb = embedder.embed_query(query)
        sims = _mask(s.similarities(qemb), valid)
        idx = np.argsort(sims)[::-1][: settings.candidates]
        ranked.append([(int(i), float(sims[i])) for i in idx if np.isfinite(sims[i])])
    except Exception as e:  # noqa: BLE001
        print(f"[warn] 向量检索失败，回退到关键词检索: {e}")

    # 2) BM25 关键词检索（硬过滤后取 top）
    bm = _get_bm25()
    if bm is not None:
        scores = _mask(bm.get_scores(_tokenize(query)), valid)
        if len(scores):
            idx = np.argsort(scores)[::-1][: settings.candidates]
            ranked.append([(int(i), float(scores[i])) for i in idx if np.isfinite(scores[i])])

    if not ranked:
        return []

    merged = _rrf_merge(ranked)
    results = []
    for idx, rrf in merged[:top_k]:
        c = s.get(idx)
        results.append({"text": c["text"], "meta": c["meta"], "score": round(rrf, 4)})
    return results
