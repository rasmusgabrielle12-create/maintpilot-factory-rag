"""文档加载：PDF / Word / TXT / Markdown。"""
from pathlib import Path

from docx import Document as DocxDocument
from docx.document import Document as _Doc
from docx.oxml.ns import qn
from docx.table import Table
from docx.text.paragraph import Paragraph
from pypdf import PdfReader

SUPPORTED_EXT = {".pdf", ".docx", ".txt", ".md"}


def iter_block_items(parent):
    """按文档顺序遍历 Word 的段落与表格。"""
    for child in parent.element.body.iterchildren():
        if child.tag == qn("w:p"):
            yield Paragraph(child, parent)
        elif child.tag == qn("w:tbl"):
            yield Table(child, parent)


def _load_pdf(path: Path):
    reader = PdfReader(str(path))
    pages = []
    for i, page in enumerate(reader.pages, start=1):
        text = (page.extract_text() or "").strip()
        if text:
            pages.append({"text": text, "meta": {"source": path.name, "page": i}})
    return pages


def _load_docx(path: Path):
    doc = DocxDocument(str(path))
    blocks = []
    for block in iter_block_items(doc):
        if isinstance(block, Paragraph):
            t = block.text.strip()
            if t:
                blocks.append(t)
        elif isinstance(block, Table):
            rows = []
            for row in block.rows:
                cells = [c.text.strip().replace("\n", " ") for c in row.cells]
                rows.append(" | ".join(cells))
            if rows:
                blocks.append("\n".join(rows))
    text = "\n".join(blocks)
    if text.strip():
        return [{"text": text, "meta": {"source": path.name, "page": 1}}]
    return []


def _load_text(path: Path):
    text = path.read_text(encoding="utf-8", errors="ignore").strip()
    if text:
        return [{"text": text, "meta": {"source": path.name, "page": 1}}]
    return []


def load_file(path: Path):
    ext = path.suffix.lower()
    if ext == ".pdf":
        return _load_pdf(path)
    if ext == ".docx":
        return _load_docx(path)
    if ext in {".txt", ".md"}:
        return _load_text(path)
    raise ValueError(f"不支持的文件类型: {ext}（支持 {sorted(SUPPORTED_EXT)}）")


def load_docs(docs_dir):
    """加载目录下所有受支持文档，返回 [{text, meta}, ...]。"""
    docs_dir = Path(docs_dir)
    if not docs_dir.exists():
        raise FileNotFoundError(f"文档目录不存在: {docs_dir}")

    files = sorted(
        p for p in docs_dir.rglob("*")
        if p.is_file() and p.suffix.lower() in SUPPORTED_EXT
    )
    if not files:
        raise FileNotFoundError(
            f"目录 {docs_dir} 下没有受支持的文档（{sorted(SUPPORTED_EXT)}）"
        )

    result = []
    for f in files:
        result.extend(load_file(f))
    return result
