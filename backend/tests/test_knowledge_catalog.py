from collections import Counter
from pathlib import Path

from app.services.knowledge_catalog import CATALOG, LEGACY_DOCUMENTS
from app.services.rag.loader import load_docs
from app.services.rag.retriever import _match


PROJECT_ROOT = Path(__file__).resolve().parents[2]
DOCS_ROOT = PROJECT_ROOT / "data" / "docs" / "equipment_kb"


def _doc_index():
    return {
        item["name"]: {
            **item,
            "review_status": "已生效",
        }
        for item in CATALOG
    }


def test_four_equipment_knowledge_bases_have_controlled_documents():
    assert len(CATALOG) == 44
    assert len({item["name"] for item in CATALOG}) == len(CATALOG)
    counts = Counter(item["model"] for item in CATALOG)
    assert counts == {
        "VFD-110KW": 15,
        "YS-250": 15,
        "YE3-315": 7,
        "GA75": 7,
    }
    files = {path.name for path in DOCS_ROOT.rglob("*.md")}
    assert files == {item["name"] for item in CATALOG}


def test_every_loaded_source_is_registered_and_legacy_docs_are_excluded():
    pages = load_docs(DOCS_ROOT)
    sources = {page["meta"]["source"] for page in pages}
    assert sources == {item["name"] for item in CATALOG}
    assert not sources.intersection(LEGACY_DOCUMENTS)


def test_equipment_filters_do_not_cross_knowledge_bases():
    index = _doc_index()
    for item in CATALOG:
        filters = {
            "device_type": item["device_type"],
            "model": item["model"],
            "alarm_code": item["alarm_codes"][0],
        }
        assert _match(item["name"], index, filters)
        for other in CATALOG:
            if other["model"] == item["model"]:
                continue
            assert not _match(other["name"], index, filters)
