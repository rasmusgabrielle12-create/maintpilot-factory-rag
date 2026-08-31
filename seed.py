"""初始化数据库并写入示例数据（设备/报警/参数/保养/历史维修）。

用法：python seed.py
"""
import sqlite3
from datetime import datetime

import config
from db import repo
from db.schema import get_conn, init_db
from db.simulate import trigger


def reset_db():
    conn = get_conn()
    try:
        for t in ["work_orders", "investigations", "repair_records",
                  "maintenance_records", "param_points", "alarms", "equipment"]:
            conn.execute(f"DROP TABLE IF EXISTS {t}")
        conn.commit()
    finally:
        conn.close()
    init_db()


def seed():
    reset_db()

    # ---- 设备档案 ----
    eq_ids = {}
    eq_ids["vfd"] = repo.create_equipment(
        "EQ-001", "挤出机变频器1#", "VFD-110KW", "汇川技术",
        "挤出车间", "额定功率110kW，输入380V/50Hz，输出0~50Hz，带制动单元",
    )
    eq_ids["hyd"] = repo.create_equipment(
        "EQ-002", "液压站1#", "YS-250", "某液压机械",
        "冲压车间", "系统压力18MPa，油箱容积400L，柱塞泵+溢流阀",
    )
    eq_ids["motor"] = repo.create_equipment(
        "EQ-003", "主传动电机1#", "YE3-315", "某电机厂",
        "挤出车间", "315kW，380V，额定电流95A，F级绝缘，滚动轴承",
    )
    eq_ids["air"] = repo.create_equipment(
        "EQ-004", "空压机1#", "GA75", "阿特拉斯·科普柯",
        "空压站", "排气压力0.8MPa，功率75kW，螺杆式",
    )

    # ---- 报警 + 报警前后参数 ----
    t1 = datetime(2025, 8, 27, 10, 0, 0)
    t2 = datetime(2025, 8, 26, 14, 30, 0)
    t3 = datetime(2025, 8, 25, 9, 0, 0)
    trigger(eq_ids["vfd"], "E.OC", t1)
    trigger(eq_ids["hyd"], "SYS-P-LOW", t2)
    trigger(eq_ids["motor"], "M-OVERHEAT", t3)
    # 第 2、3 条报警标记已消除
    conn = get_conn()
    try:
        conn.execute(
            "UPDATE alarms SET status='cleared', cleared_at=? WHERE equipment_id=?",
            ("2025-08-26 15:10:00", eq_ids["hyd"]),
        )
        conn.execute(
            "UPDATE alarms SET status='cleared', cleared_at=? WHERE equipment_id=?",
            ("2025-08-25 10:30:00", eq_ids["motor"]),
        )
        conn.commit()
    finally:
        conn.close()

    # ---- 保养记录 ----
    repo.create_maintenance(eq_ids["vfd"], "2025-08-10", "季度保养",
                            "清理散热风道、紧固主回路端子、检查散热风扇", "张工")
    repo.create_maintenance(eq_ids["vfd"], "2025-05-12", "季度保养",
                            "清洁过滤网、测量直流母线电压、检查电解电容", "张工")
    repo.create_maintenance(eq_ids["hyd"], "2025-08-12", "更换滤芯",
                            "更换液压油滤芯，补充液压油至标准油位", "李工")
    repo.create_maintenance(eq_ids["motor"], "2025-08-05", "轴承润滑",
                            "前后轴承加注润滑脂，检查地脚螺栓", "王工")

    # ---- 历史维修记录 ----
    repo.create_repair(
        eq_ids["vfd"], "2025-06-15", "E.OC",
        "运行中报过流跳闸，复位后仍跳", "输出电缆绝缘老化，对地短路",
        "更换变频器到电机的输出电缆", "恢复正常", "张工")
    repo.create_repair(
        eq_ids["vfd"], "2025-03-02", "E.OH",
        "散热器过热报警", "散热风扇损坏停转", "更换散热风扇", "恢复正常", "张工")
    repo.create_repair(
        eq_ids["hyd"], "2025-05-20", "SYS-P-LOW",
        "系统压力上不去，执行机构动作缓慢", "溢流阀弹簧疲劳，调定值漂移",
        "更换溢流阀并重新调压", "恢复正常", "李工")
    repo.create_repair(
        eq_ids["motor"], "2025-04-18", "M-OVERHEAT",
        "电机运行温度偏高", "通风道积尘堵塞，散热不良",
        "清理风道与散热筋", "温度恢复正常", "王工")

    print("✅ 示例数据已写入：")
    print(f"   设备 {len(repo.list_equipment())} 台，报警 3 条，参数点、保养、维修记录已生成")
    print(f"   数据库：{config.DB_PATH}")
    print("   下一步：python ingest.py --docs sample_data（入库知识）→ streamlit run app.py")


if __name__ == "__main__":
    seed()
