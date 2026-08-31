from app.services.rag.chunker import chunk_all, chunk_document


def test_chunk_preserves_heading():
    pages = [{"text": "# 安全\n1. 断电\n2. 放电\n\n# 维修\n检查端子\n", "meta": {"source": "a.md", "page": 1}}]
    chunks = chunk_all(pages, 500, 80)
    assert len(chunks) >= 2
    assert any("安全" in c["text"] for c in chunks)
    assert any("维修" in c["text"] for c in chunks)


def test_chunk_metadata():
    pages = [{"text": "第1章 概述\n这是内容。" * 50, "meta": {"source": "b.md", "page": 2}}]
    chunks = chunk_all(pages, 100, 20)
    assert len(chunks) >= 1
    for c in chunks:
        assert c["meta"]["source"] == "b.md"
        assert c["meta"]["page"] == 2


def test_chunk_empty_document():
    assert chunk_document("", {"source": "c.md"}, 100, 20) == []
