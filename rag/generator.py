"""DeepSeek 生成（OpenAI 兼容接口，支持内网自建/代理地址）。"""
import config
from openai import OpenAI

_client = None

SYSTEM_PROMPT = """你是一名经验丰富的工厂设备维修专家助手，服务于一线维修工程师。

请严格依据用户提供的「参考资料」回答问题，遵守以下规则：
1. 只使用参考资料中的内容作答，禁止编造参数、步骤或故障原因。
2. 如果参考资料中找不到答案，请明确说明「手册中未找到相关内容」，并给出通用的排查思路（需标注为建议，非手册内容）。
3. 回答结构清晰，尽量包含：故障现象 / 可能原因 / 处理步骤 / 注意事项；可用分点或表格。
4. 涉及电气、机械、高温、高压等安全风险时，务必强调安全注意事项。
5. 在回答末尾列出引用的来源编号（如：来源 [1]、[2]）。
6. 使用简体中文回答。
"""


def get_client():
    global _client
    if _client is None:
        if not config.LLM_API_KEY:
            raise RuntimeError("未配置 LLM_API_KEY / DEEPSEEK_API_KEY，请在 .env 中设置。")
        _client = OpenAI(api_key=config.LLM_API_KEY, base_url=config.LLM_BASE_URL)
    return _client


def build_context_block(contexts):
    parts = []
    for i, c in enumerate(contexts, 1):
        src = c["meta"].get("source", "未知")
        page = c["meta"].get("page", "")
        sec = c["meta"].get("section", "")
        head = f"[{i}] {src}"
        if page:
            head += f" 第{page}页"
        if sec:
            head += f"（{sec}）"
        parts.append(f"{head}\n{c['text']}")
    return "\n\n".join(parts)


def _messages(question, contexts):
    return [
        {"role": "system", "content": SYSTEM_PROMPT},
        {
            "role": "user",
            "content": f"问题：{question}\n\n参考资料：\n{build_context_block(contexts)}",
        },
    ]


def answer(question, contexts):
    resp = get_client().chat.completions.create(
        model=config.LLM_MODEL,
        messages=_messages(question, contexts),
        temperature=0.2,
    )
    return resp.choices[0].message.content


def stream_answer(question, contexts):
    stream = get_client().chat.completions.create(
        model=config.LLM_MODEL,
        messages=_messages(question, contexts),
        stream=True,
        temperature=0.2,
    )
    for chunk in stream:
        if not chunk.choices:
            continue
        delta = chunk.choices[0].delta
        if delta and delta.content:
            yield delta.content
