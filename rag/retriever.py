"""混合检索：向量 + BM25 关键词，RRF（倒数排名融合）合并。"""
import logging

import jieba
import numpy as np
from rank_bm25 import BM25Okapi

import config
from . import embedder, store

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
    """ranked_lists: [[(index, score), ...], ...]，每列按分数降序。"""
    scores = {}
    for ranked in ranked_lists:
        for rank, (idx, _score) in enumerate(ranked):
            scores[idx] = scores.get(idx, 0.0) + 1.0 / (k + rank + 1)
    return sorted(scores.items(), key=lambda x: -x[1])


def retrieve(query, top_k=None):
    top_k = top_k or config.TOP_K
    s = get_store()
    if s.count() == 0:
        return []

    ranked = []

    # 1) 向量检索
    try:
        qemb = embedder.embed_query(query)
        vec_hits = s.search(qemb, config.CANDIDATES)
        ranked.append([(h["index"], h["score"]) for h in vec_hits])
    except Exception as e:  # noqa: BLE001
        print(f"[warn] 向量检索失败，回退到关键词检索: {e}")

    # 2) BM25 关键词检索（对故障码、型号等精确词更友好）
    bm = _get_bm25()
    if bm is not None:
        scores = bm.get_scores(_tokenize(query))
        if len(scores):
            idx = np.argsort(scores)[::-1][: config.CANDIDATES]
            ranked.append([(int(i), float(scores[i])) for i in idx])

    if not ranked:
        return []

    merged = _rrf_merge(ranked)
    results = []
    for idx, rrf in merged[:top_k]:
        c = s.get(idx)
        results.append({"text": c["text"], "meta": c["meta"], "score": round(rrf, 4)})
    return results
