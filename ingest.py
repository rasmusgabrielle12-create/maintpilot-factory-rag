"""文档入库：解析 -> 分块 -> 向量化 -> 保存索引。

用法：
    python ingest.py                  # 使用 data/docs 目录
    python ingest.py --docs sample_data
"""
import argparse
import sys
import time

import config
from rag import chunker, embedder, loader, store


def main():
    parser = argparse.ArgumentParser(description="工厂维修知识库入库")
    parser.add_argument("--docs", default=str(config.DOCS_DIR), help="文档目录")
    args = parser.parse_args()

    print(f"[1/4] 加载文档：{args.docs}")
    pages = loader.load_docs(args.docs)
    print(f"      共加载 {len(pages)} 个页面/段落")

    print("[2/4] 分块")
    chunks = chunker.chunk_all(pages, config.CHUNK_SIZE, config.CHUNK_OVERLAP)
    if not chunks:
        print("      没有可入库的内容，请检查文档目录")
        sys.exit(1)
    print(f"      共切分 {len(chunks)} 个知识块")

    print(f"[3/4] 向量化（模型：{config.EMBED_MODEL}）")
    t0 = time.time()
    embs = embedder.embed_documents([c["text"] for c in chunks])
    print(f"      完成，耗时 {time.time() - t0:.1f}s，维度 {embs.shape[1]}")

    print("[4/4] 保存索引")
    st = store.VectorStore()
    st.add(chunks, embs)
    st.save()
    print(f"      已保存到 {config.INDEX_DIR}，共 {st.count()} 条知识块")
    print("\n✅ 入库完成，运行 `streamlit run app.py` 开始使用")


if __name__ == "__main__":
    main()
