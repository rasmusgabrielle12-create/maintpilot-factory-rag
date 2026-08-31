"""轻量向量库：numpy 余弦相似度 + JSON 元数据。"""
import json

import numpy as np

from app.core.config import settings

EMB_PATH = settings.index_dir / "embeddings.npy"
META_PATH = settings.index_dir / "chunks.json"


class VectorStore:
    def __init__(self):
        self.embeddings = None  # (N, dim) float32
        self.chunks = []        # [{text, meta}]

    def load(self):
        if EMB_PATH.exists() and META_PATH.exists():
            self.embeddings = np.load(EMB_PATH)
            with open(META_PATH, "r", encoding="utf-8") as f:
                self.chunks = json.load(f)
        return self

    def save(self):
        if self.embeddings is None or len(self.chunks) == 0:
            raise RuntimeError("没有可保存的索引数据")
        settings.index_dir.mkdir(parents=True, exist_ok=True)
        np.save(EMB_PATH, self.embeddings)
        with open(META_PATH, "w", encoding="utf-8") as f:
            json.dump(self.chunks, f, ensure_ascii=False)

    def add(self, chunks, embeddings):
        emb = np.asarray(embeddings, dtype="float32")
        self.embeddings = emb if self.embeddings is None else np.vstack([self.embeddings, emb])
        self.chunks.extend(chunks)
        return self

    def similarities(self, query_embedding):
        """返回与全部知识块的余弦相似度数组。"""
        if self.embeddings is None or len(self.embeddings) == 0:
            return np.array([], dtype="float32")
        q = np.asarray(query_embedding, dtype="float32")
        q = q / (np.linalg.norm(q) + 1e-8)
        return self.embeddings @ q

    def search(self, query_embedding, top_k):
        sims = self.similarities(query_embedding)
        if len(sims) == 0:
            return []
        top_k = min(top_k, len(sims))
        idx = np.argsort(sims)[::-1][:top_k]
        return [{"index": int(i), "score": float(sims[i])} for i in idx]

    def count(self):
        return len(self.chunks)

    def get(self, index):
        return self.chunks[index]
