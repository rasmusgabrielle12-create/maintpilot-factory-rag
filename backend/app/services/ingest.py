"""知识库入库：解析 -> 分块 -> 向量化 -> 保存索引。"""
import time
from pathlib import Path

from app.core.config import settings
from app.services.rag import chunker, embedder, loader, store


def ingest(docs_dir: str) -> dict:
    docs_dir = str(docs_dir or settings.docs_dir)
    pages = loader.load_docs(docs_dir)
    chunks = chunker.chunk_all(pages, settings.chunk_size, settings.chunk_overlap)
    if not chunks:
        raise ValueError("没有可入库的内容，请检查文档目录")

    t0 = time.time()
    embs = embedder.embed_documents([c["text"] for c in chunks])

    st = store.VectorStore()
    st.add(chunks, embs)
    st.save()
    return {
        "pages": len(pages),
        "chunks": len(chunks),
        "dim": int(embs.shape[1]),
        "seconds": round(time.time() - t0, 1),
        "index_dir": str(settings.index_dir),
    }


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="知识库入库")
    parser.add_argument("--docs", default=str(settings.docs_dir))
    args = parser.parse_args()
    r = ingest(args.docs)
    print(f"✅ 入库完成：{r['pages']} 页面 -> {r['chunks']} 知识块，"
          f"维度 {r['dim']}，耗时 {r['seconds']}s")
