"""分块：先按章节/标题切分，再按长度滑动窗口切分，保留章节上下文。"""
import re

# 常见标题形态：Markdown #、第X章/节、1. / 1.1 / 2.3.4、一、、(1) 等
HEADING_RES = [
    re.compile(r"^#{1,6}\s+"),                     # markdown 标题
    re.compile(r"^第[一二三四五六七八九十百千\d]+[章节条款部分]"),  # 第X章
    re.compile(r"^(\d+(?:\.\d+){0,3})\s*[、.．\s]"),  # 1. / 1.1 / 2.3.4
    re.compile(r"^[一二三四五六七八九十]+[、.．]"),     # 一、
    re.compile(r"^[（(]?\d+[）)]\s*"),              # (1)
]


def _clean_heading(line):
    return re.sub(r"^#{1,6}\s*", "", line).strip()


def _is_heading(line):
    line = line.strip()
    if not line or len(line) > 40:
        return None
    for pat in HEADING_RES:
        if pat.match(line):
            return _clean_heading(line)
    return None


def _split_sentences(text):
    parts = re.split(r"(?<=[。！？!?；;])|\n+", text)
    return [p.strip() for p in parts if p.strip()]


def _split_by_size(text, size, overlap):
    sentences = _split_sentences(text)
    chunks, cur = [], ""
    for s in sentences:
        if not cur:
            cur = s
        elif len(cur) + len(s) <= size:
            cur += s
        else:
            chunks.append(cur)
            if overlap > 0 and len(cur) > overlap:
                cur = cur[-overlap:] + s
            else:
                cur = s
    if cur.strip():
        chunks.append(cur)
    return [c for c in chunks if c.strip()]


def chunk_document(text, meta, chunk_size, chunk_overlap):
    """把一篇文档切成 [{text, meta}]，meta 中附带 section 标题。"""
    sections = []  # [(section_title, section_text)]
    cur_title = ""
    cur_lines = []

    for ln in (x.strip() for x in text.splitlines()):
        if not ln:
            continue
        title = _is_heading(ln)
        if title is not None:
            if cur_lines:
                sections.append((cur_title, "\n".join(cur_lines)))
            cur_title = title
            cur_lines = []
        else:
            cur_lines.append(ln)
    if cur_lines:
        sections.append((cur_title, "\n".join(cur_lines)))

    chunks = []
    for sec_title, sec_text in sections:
        for c in _split_by_size(sec_text, chunk_size, chunk_overlap):
            body = c.strip()
            if not body:
                continue
            # 章节标题前置，增强检索上下文
            if sec_title:
                body = f"{sec_title}\n{body}"
            m = dict(meta)
            m["section"] = sec_title
            chunks.append({"text": body, "meta": m})
    return chunks


def chunk_all(pages, chunk_size, chunk_overlap):
    chunks = []
    for p in pages:
        chunks.extend(chunk_document(p["text"], p["meta"], chunk_size, chunk_overlap))
    return chunks
