"""四台演示设备的受控知识文档目录与数据库元数据同步。"""
import json

from app.db import SessionLocal
from app.models import Document
from app.services.simulate import alarms_for_device_type


CATALOG = [
    {
        "name": "EQ-001_VFD-110KW_设备知识库.md", "doc_type": "设备综合知识库",
        "manufacturer": "汇川技术", "device_type": "vfd", "model": "VFD-110KW",
        "alarm_codes": ["E.OC", "E.OV", "E.OH"], "risk_level": "高",
    },
    {
        "name": "EQ-001_VFD-110KW_证据来源与边界.md", "doc_type": "证据来源与适用边界",
        "manufacturer": "汇川技术", "device_type": "vfd", "model": "VFD-110KW",
        "alarm_codes": ["E.OC", "E.OV", "E.OH"], "risk_level": "高",
    },
    {
        "name": "EQ-001_VFD-110KW_故障与运维速查卡.md", "doc_type": "故障与运维速查卡",
        "manufacturer": "汇川技术", "device_type": "vfd", "model": "VFD-110KW",
        "alarm_codes": ["E.OC", "E.OV", "E.OH"], "risk_level": "高",
    },
    {
        "name": "EQ-002_YS-250_设备知识库.md", "doc_type": "设备综合知识库",
        "manufacturer": "某液压机械", "device_type": "hydraulic", "model": "YS-250",
        "alarm_codes": ["SYS-P-LOW"], "risk_level": "高",
    },
    {
        "name": "EQ-002_YS-250_证据来源与边界.md", "doc_type": "证据来源与适用边界",
        "manufacturer": "某液压机械", "device_type": "hydraulic", "model": "YS-250",
        "alarm_codes": ["SYS-P-LOW"], "risk_level": "高",
    },
    {
        "name": "EQ-002_YS-250_故障与运维速查卡.md", "doc_type": "故障与运维速查卡",
        "manufacturer": "某液压机械", "device_type": "hydraulic", "model": "YS-250",
        "alarm_codes": ["SYS-P-LOW"], "risk_level": "高",
    },
    {
        "name": "EQ-003_YE3-315_设备知识库.md", "doc_type": "设备综合知识库",
        "manufacturer": "某电机厂", "device_type": "motor", "model": "YE3-315",
        "alarm_codes": ["M-OVERHEAT"], "risk_level": "高",
    },
    {
        "name": "EQ-003_YE3-315_证据来源与边界.md", "doc_type": "证据来源与适用边界",
        "manufacturer": "某电机厂", "device_type": "motor", "model": "YE3-315",
        "alarm_codes": ["M-OVERHEAT"], "risk_level": "高",
    },
    {
        "name": "EQ-003_YE3-315_故障与运维速查卡.md", "doc_type": "故障与运维速查卡",
        "manufacturer": "某电机厂", "device_type": "motor", "model": "YE3-315",
        "alarm_codes": ["M-OVERHEAT"], "risk_level": "高",
    },
    {
        "name": "EQ-004_GA75_设备知识库.md", "doc_type": "设备综合知识库",
        "manufacturer": "Atlas Copco", "device_type": "air_compressor", "model": "GA75",
        "alarm_codes": ["TEMP-HIGH", "OIL-P-LOW", "PRES-LOW"], "risk_level": "高",
    },
    {
        "name": "EQ-004_GA75_证据来源与边界.md", "doc_type": "证据来源与适用边界",
        "manufacturer": "Atlas Copco", "device_type": "air_compressor", "model": "GA75",
        "alarm_codes": ["TEMP-HIGH", "OIL-P-LOW", "PRES-LOW"], "risk_level": "高",
    },
    {
        "name": "EQ-004_GA75_故障与运维速查卡.md", "doc_type": "故障与运维速查卡",
        "manufacturer": "Atlas Copco", "device_type": "air_compressor", "model": "GA75",
        "alarm_codes": ["TEMP-HIGH", "OIL-P-LOW", "PRES-LOW"], "risk_level": "高",
    },
]

EXPANSION_DOC_TYPES = {
    "报警处置卡集": "报警与异常处置卡集",
    "点检与预防维护标准": "点检与预防维护标准",
    "维修验收与复测标准": "维修验收与复测标准",
    "模拟维修案例库": "已标注模拟维修案例库",
}

EQUIPMENT_CATALOG_CONTEXTS = [
    {
        "prefix": "EQ-001_VFD-110KW", "manufacturer": "汇川技术",
        "device_type": "vfd", "model": "VFD-110KW",
        "alarm_codes": ["E.OC", "E.OV", "E.OH"], "risk_level": "高",
    },
    {
        "prefix": "EQ-002_YS-250", "manufacturer": "某液压机械",
        "device_type": "hydraulic", "model": "YS-250",
        "alarm_codes": ["SYS-P-LOW"], "risk_level": "高",
    },
    {
        "prefix": "EQ-003_YE3-315", "manufacturer": "某电机厂",
        "device_type": "motor", "model": "YE3-315",
        "alarm_codes": ["M-OVERHEAT"], "risk_level": "高",
    },
    {
        "prefix": "EQ-004_GA75", "manufacturer": "Atlas Copco",
        "device_type": "air_compressor", "model": "GA75",
        "alarm_codes": ["TEMP-HIGH", "OIL-P-LOW", "PRES-LOW"], "risk_level": "高",
    },
]

for context in EQUIPMENT_CATALOG_CONTEXTS:
    for suffix, doc_type in EXPANSION_DOC_TYPES.items():
        CATALOG.append({
            "name": f"{context['prefix']}_{suffix}.md",
            "doc_type": doc_type,
            "manufacturer": context["manufacturer"],
            "device_type": context["device_type"],
            "model": context["model"],
            "alarm_codes": context["alarm_codes"],
            "risk_level": context["risk_level"],
            "uploader": "演示案例构造" if suffix == "模拟维修案例库" else "知识库扩建整理",
        })

FOCUS_EXPANSION_DOC_TYPES = {
    "组件结构与功能台账": "设备组件与功能台账",
    "信号参数与数据字典": "信号参数与数据字典",
    "故障模式FMEA与诊断矩阵": "故障模式 FMEA 与诊断矩阵",
    "测量与专项试验作业指导": "测量与专项试验指导",
    "维修SOP与作业控制": "维修 SOP 与作业控制",
    "工具备件与替换控制": "工具备件与替换控制",
    "报警调查决策树": "报警调查决策树",
    "报警调查证据包模板": "报警调查证据包模板",
}

for context in EQUIPMENT_CATALOG_CONTEXTS[:2]:
    for suffix, doc_type in FOCUS_EXPANSION_DOC_TYPES.items():
        CATALOG.append({
            "name": f"{context['prefix']}_{suffix}.md",
            "doc_type": doc_type,
            "manufacturer": context["manufacturer"],
            "device_type": context["device_type"],
            "model": context["model"],
            "alarm_codes": context["alarm_codes"],
            "risk_level": context["risk_level"],
            "uploader": "核心设备全方面知识库建设",
        })

# 同一设备知识库覆盖该设备的厂家报警与项目级异常事件；项目事件不冒充厂家故障码。
for item in CATALOG:
    item["alarm_codes"] = [
        alarm["code"] for alarm in alarms_for_device_type(item["device_type"])
    ]

LEGACY_DOCUMENTS = {
    "变频器维修手册.md", "液压系统维修手册.md", "电机与传动维修手册.md",
}


def sync_document_catalog(db):
    """幂等同步知识目录；旧薄示例保留审计记录但不再进入有效检索。"""
    for old in db.query(Document).filter(Document.name.in_(LEGACY_DOCUMENTS)).all():
        old.review_status = "已作废"
        old.expired_at = "2026-08-28"

    for item in CATALOG:
        row = db.query(Document).filter(Document.name == item["name"]).first()
        if row is None:
            row = Document(name=item["name"])
            db.add(row)
        row.doc_type = item["doc_type"]
        row.manufacturer = item["manufacturer"]
        row.device_type = item["device_type"]
        row.model = item["model"]
        row.alarm_codes = json.dumps(item["alarm_codes"], ensure_ascii=False)
        row.version = "2026.08-R3"
        row.effective_at = "2026-08-28"
        row.expired_at = None
        row.review_status = "已生效"
        row.risk_level = item["risk_level"]
        row.uploader = item.get("uploader", "公开资料整理")
        row.reviewer = "演示知识管理员"
    db.commit()
    return {"effective": len(CATALOG), "legacy_expired": len(LEGACY_DOCUMENTS)}


if __name__ == "__main__":
    session = SessionLocal()
    try:
        print(sync_document_catalog(session))
    finally:
        session.close()
