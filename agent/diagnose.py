"""诊断生成：调用 LLM 输出结构化调查报告（JSON）。"""
import json
import re

import config
from rag.generator import get_client

SYSTEM = """你是一名资深设备故障诊断专家，服务于工厂维修工程师与设备主管。

你将收到一台设备的报警信息及调查上下文（设备档案、报警前后运行参数、保养记录、历史维修记录、知识库检索结果）。
请基于这些信息进行严谨推理，生成结构化诊断报告。

要求：
1. 每个故障假设必须附「证据」，证据要标注来源（运行参数 / 历史维修 / 保养记录 / 手册来源编号），禁止编造。
2. 验证步骤要具体、可执行、排序合理，涉及安全风险的要写明安全提示。
3. 临时处置建议要区分「立即措施」和「注意事项」。
4. 只输出 JSON，不要输出任何解释性文字或 Markdown 代码块。
"""

JSON_SCHEMA = """{
  "summary": "简要结论（2-3句）",
  "hypotheses": [
    {
      "rank": 1,
      "hypothesis": "故障假设描述",
      "evidence": ["证据1（来源：运行参数/历史维修/手册[编号]）", "证据2"],
      "confidence": "高/中/低"
    }
  ],
  "verification_steps": [
    {"step": 1, "action": "验证动作", "purpose": "目的", "safety": "安全提示（可空）"}
  ],
  "temporary_measures": [
    {"measure": "临时处置措施", "note": "说明/注意事项"}
  ],
  "safety_warnings": ["整体安全警告"],
  "sources": ["引用的来源编号列表"]
}"""


def _render_context(ctx):
    alarm, eq = ctx["alarm"], ctx["equipment"]
    parts = []

    parts.append(
        "【报警信息】\n"
        f"报警码：{alarm['alarm_code']}  名称：{alarm.get('alarm_name') or ''}\n"
        f"严重程度：{alarm.get('severity') or ''}  发生时间：{alarm['started_at']}\n"
        f"原始信息：{alarm.get('message') or ''}"
    )

    parts.append(
        "【设备档案】\n"
        f"设备编号：{eq.get('code')}  名称：{eq.get('name')}\n"
        f"型号：{eq.get('model') or ''}  厂商：{eq.get('manufacturer') or ''}\n"
        f"位置：{eq.get('location') or ''}\n"
        f"规格：{eq.get('spec') or ''}"
    )

    parts.append("【报警前后运行参数】\n" + (ctx.get("params_summary") or "无参数数据"))

    maint = ctx.get("maintenance") or []
    if maint:
        lines = [f"- [{m['date']}] {m.get('type') or ''}：{m.get('content') or ''}" for m in maint]
        parts.append("【近期保养记录】\n" + "\n".join(lines))
    else:
        parts.append("【近期保养记录】\n无")

    repairs = ctx.get("repairs") or []
    if repairs:
        lines = [
            f"- [{r['date']}] 报警码 {r.get('alarm_code') or '-'} 现象：{r.get('symptom') or '-'} "
            f"原因：{r.get('cause') or '-'} 处理：{r.get('action') or '-'} 结果：{r.get('result') or '-'}"
            for r in repairs
        ]
        parts.append("【历史维修记录】\n" + "\n".join(lines))
    else:
        parts.append("【历史维修记录】\n无")

    kd = ctx.get("knowledge") or []
    if kd:
        lines = []
        for i, k in enumerate(kd, 1):
            src = k["meta"].get("source", "未知")
            page = k["meta"].get("page", "")
            sec = k["meta"].get("section", "")
            head = f"[{i}] {src}" + (f" 第{page}页" if page else "") + (f"（{sec}）" if sec else "")
            lines.append(f"{head}\n{k['text'][:800]}")
        parts.append("【知识库检索结果（说明书/报警手册/SOP）】\n" + "\n\n".join(lines))
    else:
        parts.append("【知识库检索结果】\n无")

    return "\n\n".join(parts)


def _parse_json(text):
    text = text.strip()
    # 去掉可能的 ```json ... ``` 代码块
    m = re.search(r"```(?:json)?\s*(\{.*\})\s*```", text, re.DOTALL)
    if m:
        text = m.group(1)
    else:
        # 截取第一个 { 到最后一个 }
        start, end = text.find("{"), text.rfind("}")
        if start != -1 and end != -1:
            text = text[start : end + 1]
    return json.loads(text)


def diagnose(ctx):
    """生成结构化诊断报告，返回 dict。"""
    client = get_client()
    messages = [
        {"role": "system", "content": SYSTEM},
        {"role": "user", "content": _render_context(ctx) + f"\n\n请按以下 JSON 格式输出：\n{JSON_SCHEMA}"},
    ]
    resp = client.chat.completions.create(
        model=config.LLM_MODEL,
        messages=messages,
        temperature=0.2,
        response_format={"type": "json_object"},
    )
    content = resp.choices[0].message.content
    try:
        return _parse_json(content)
    except Exception:
        # 兜底：再试一次，去掉 json_object 限制
        resp = client.chat.completions.create(
            model=config.LLM_MODEL, messages=messages, temperature=0.2
        )
        return _parse_json(resp.choices[0].message.content)
