from app.services import collect


def test_retrieve_knowledge_interleaves_topics_and_prioritizes_source_diversity(monkeypatch):
    def fake_retrieve(query, top_k, doc_index, filters):
        topic = next(key for key in ("FMEA", "参数趋势", "决策树", "维修SOP") if key in query)
        return [
            {"text": f"{topic} 专项内容", "meta": {"source": f"{topic}.md", "section": topic}},
            {"text": f"{topic} 公共内容", "meta": {"source": "设备知识库.md", "section": topic}},
        ]

    monkeypatch.setattr(collect.retriever, "retrieve", fake_retrieve)
    rows = collect.retrieve_knowledge(
        {"name": "液压站1#", "model": "YS-250", "device_type": "hydraulic"},
        {"alarm_code": "SYS-P-LOW", "alarm_name": "系统压力不足"},
        {"unused": {}},
    )
    sources = [row["meta"]["source"] for row in rows]
    assert sources[:4] == ["FMEA.md", "参数趋势.md", "决策树.md", "维修SOP.md"]
    assert len(set(sources)) == 5
