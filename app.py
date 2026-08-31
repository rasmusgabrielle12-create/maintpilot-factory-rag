"""报警调查与处置 Agent —— Web 界面（Streamlit）。

启动：streamlit run app.py
"""
import json

import streamlit as st

import config
from agent import context as ctx
from agent import diagnose, workorder
from db import repo, schema
from db.simulate import ALARM_TYPES, trigger
from rag import retriever

st.set_page_config(page_title="报警调查与处置 Agent", page_icon="🚨", layout="wide")

PAGES = ["🚨 报警调查", "📋 调查报告", "🛠️ 维修工单"]


def init():
    schema.init_db()
    if "page" not in st.session_state:
        st.session_state.page = PAGES[0]
    if "selected_alarm_id" not in st.session_state:
        st.session_state.selected_alarm_id = None
    if "investigation_id" not in st.session_state:
        st.session_state.investigation_id = None
    if "report" not in st.session_state:
        st.session_state.report = None


def render_report(report):
    st.subheader("🧾 诊断摘要")
    st.write(report.get("summary", ""))

    st.subheader("🔍 故障假设（带证据）")
    for h in report.get("hypotheses", []):
        conf = h.get("confidence", "")
        icon = {"高": "🔴", "中": "🟠", "低": "🟡"}.get(conf, "⚪")
        with st.container(border=True):
            st.markdown(f"**{icon} 假设 {h.get('rank')}**（置信度：{conf}）")
            st.write(h.get("hypothesis", ""))
            st.markdown("**证据：**")
            for e in h.get("evidence", []):
                st.markdown(f"- {e}")

    st.subheader("🧪 验证步骤")
    for s in report.get("verification_steps", []):
        st.markdown(
            f"**{s.get('step')}.** {s.get('action')}\n"
            f"　目的：{s.get('purpose', '')}"
            + (f"\n　⚠️ 安全：{s.get('safety')}" if s.get("safety") else "")
        )

    st.subheader("🛡️ 临时处置建议")
    for m in report.get("temporary_measures", []):
        st.markdown(f"- **{m.get('measure')}**" + (f"（{m.get('note')}）" if m.get("note") else ""))

    if report.get("safety_warnings"):
        st.warning("⚠️ 安全警告：" + "；".join(report["safety_warnings"]))
    if report.get("sources"):
        st.caption("引用来源：" + "、".join(f"[{s}]" for s in report["sources"]))


def page_investigate():
    st.subheader("🚨 报警列表")
    alarms = repo.list_alarms(limit=50)
    if not alarms:
        st.info("暂无报警。可在侧边栏「模拟新报警」触发一条。")
        return

    labels = {
        f"[{a['id']}] {a['alarm_code']} {a['alarm_name'] or ''} · {a['equipment_name']}"
        f" · {a['started_at']} · {a['status']}": a["id"]
        for a in alarms
    }
    default_idx = 0
    if st.session_state.selected_alarm_id in labels.values():
        default_idx = list(labels.values()).index(st.session_state.selected_alarm_id)
    sel_label = st.selectbox("选择报警", list(labels.keys()), index=default_idx)
    alarm_id = labels[sel_label]
    st.session_state.selected_alarm_id = alarm_id

    alarm = repo.get_alarm(alarm_id)
    eq = repo.get_equipment(alarm["equipment_id"]) or {}

    c1, c2, c3, c4 = st.columns(4)
    c1.metric("设备", f"{eq.get('name')}（{eq.get('model') or '-'}）")
    c2.metric("报警码", alarm["alarm_code"])
    c3.metric("严重程度", alarm.get("severity") or "-")
    c4.metric("状态", alarm.get("status") or "-")
    st.write(f"**报警名称**：{alarm.get('alarm_name') or '-'}　**时间**：{alarm['started_at']}")
    st.write(f"**原始信息**：{alarm.get('message') or '-'}")

    # 历史调查记录
    inv = repo.get_investigation_by_alarm(alarm_id)
    if inv:
        st.info(f"该报警已有调查报告（状态：{inv['status']}），可在「📋 调查报告」页查看或重新调查。")

    if st.button("🤖 AI 调查该报警", type="primary"):
        with st.spinner("正在收集上下文并检索知识库…"):
            c = ctx.collect_context(alarm_id)
        with st.spinner("正在生成诊断报告…"):
            report = diagnose.diagnose(c)
        inv_id = repo.save_investigation(alarm_id, report, status="pending")
        st.session_state.investigation_id = inv_id
        st.session_state.report = report
        st.session_state.page = PAGES[1]
        st.rerun()


def page_report():
    st.subheader("📋 调查报告")
    if not st.session_state.report:
        # 尝试从已选报警加载
        inv = repo.get_investigation_by_alarm(st.session_state.selected_alarm_id) \
            if st.session_state.selected_alarm_id else None
        if inv:
            st.session_state.investigation_id = inv["id"]
            st.session_state.report = json.loads(inv["report"])
        else:
            st.info("还没有调查报告。请先在「🚨 报警调查」页选择报警并点击「AI 调查」。")
            return

    render_report(st.session_state.report)

    st.divider()
    if st.button("✅ 人工确认并创建维修工单", type="primary"):
        inv_id = st.session_state.investigation_id
        if not inv_id:
            st.error("缺少调查报告记录，请重新调查。")
        else:
            wid = workorder.create_from_investigation(inv_id, confirmed_by="工程师")
            st.success(f"工单 #{wid} 已创建，可在「🛠️ 维修工单」页查看。")
            st.session_state.page = PAGES[2]
            st.rerun()


def page_workorders():
    st.subheader("🛠️ 维修工单")
    orders = repo.list_work_orders()
    if not orders:
        st.info("暂无工单。")
        return
    for o in orders:
        with st.container(border=True):
            c1, c2 = st.columns([4, 1])
            c1.markdown(f"**#{o['id']} {o['title']}**　优先级：{o.get('priority') or '-'}")
            status = o.get("status") or "open"
            new_status = c2.selectbox(
                "状态", ["open", "processing", "done", "closed"],
                index=["open", "processing", "done", "closed"].index(status)
                if status in ["open", "processing", "done", "closed"] else 0,
                key=f"st_{o['id']}",
                label_visibility="collapsed",
            )
            if new_status != status:
                repo.update_work_order_status(o["id"], new_status)
                st.rerun()
            st.write(o.get("description") or "")
            with st.expander("诊断假设与处理计划"):
                try:
                    hyps = json.loads(o.get("hypothesis") or "[]")
                    for h in hyps:
                        st.markdown(f"- **假设{h.get('rank')}**：{h.get('hypothesis')}")
                except Exception:
                    st.write(o.get("hypothesis") or "")
                st.markdown("**处理计划：**")
                st.text(o.get("plan") or "")
            st.caption(f"创建时间：{o.get('created_at')}　确认人：{o.get('confirmed_by') or '-'}")


def sidebar():
    with st.sidebar:
        st.header("🚨 报警调查与处置 Agent")
        page = st.radio("导航", PAGES, index=PAGES.index(st.session_state.page))
        if page != st.session_state.page:
            st.session_state.page = page
            st.rerun()

        st.divider()
        st.subheader("系统状态")
        s = retriever.get_store()
        st.metric("知识块数量", s.count())
        st.write(f"**LLM**：`{config.LLM_MODEL}`")
        if not config.LLM_API_KEY:
            st.error("未配置 LLM_API_KEY，请在 .env 中设置后重启")
        if s.count() == 0:
            st.warning("知识库为空：先运行 `python ingest.py --docs sample_data`")

        st.divider()
        st.subheader("➕ 模拟新报警")
        eqs = repo.list_equipment()
        eq_label = {f"{e['name']}（{e['code']}）": e["id"] for e in eqs}
        eq_sel = st.selectbox("设备", list(eq_label.keys())) if eq_label else None
        code_sel = st.selectbox("报警类型", list(ALARM_TYPES.keys()))
        if st.button("触发报警"):
            if not eq_sel:
                st.error("请先运行 `python seed.py` 初始化设备数据")
            else:
                aid = trigger(eq_label[eq_sel], code_sel)
                st.session_state.selected_alarm_id = aid
                st.session_state.report = None
                st.session_state.investigation_id = None
                st.success(f"已触发报警 #{aid}，请到「🚨 报警调查」页调查。")
                st.rerun()

        st.divider()
        st.caption("初始化：`python seed.py`\n入库：`python ingest.py --docs sample_data`")


def main():
    init()
    sidebar()
    st.title("🚨 报警调查与处置 Agent")
    st.caption("报警后自动聚合设备档案、参数、保养与维修记录，结合手册/SOP 生成带证据的诊断报告，人工确认后创建工单。")

    if st.session_state.page == PAGES[0]:
        page_investigate()
    elif st.session_state.page == PAGES[1]:
        page_report()
    else:
        page_workorders()


if __name__ == "__main__":
    main()
