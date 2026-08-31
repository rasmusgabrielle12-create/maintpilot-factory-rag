"""示例 / 模拟数据生成：报警类型定义 + 报警前后参数签名 + 触发报警。"""
import random
from datetime import datetime, timedelta

from db import repo

random.seed(42)

# 报警码 -> (名称, 严重程度, 原始信息)
ALARM_TYPES = {
    "E.OC": {"name": "过电流", "severity": "高", "message": "输出电流超过额定值，触发过流保护跳闸"},
    "E.OH": {"name": "散热器过热", "severity": "中", "message": "散热器温度超过报警阈值"},
    "SYS-P-LOW": {"name": "系统压力不足", "severity": "高", "message": "系统压力低于设定下限"},
    "M-OVERHEAT": {"name": "电机过热", "severity": "中", "message": "电机绕组温度超过报警值"},
}

# 报警码 -> 参数签名 [(参数名, 单位, 起始值, 结束值, 噪声)]
SIGNATURES = {
    "E.OC": [
        ("电流", "A", 80, 155, 3),
        ("电压", "V", 378, 380, 1),
        ("温度", "℃", 45, 68, 2),
        ("频率", "Hz", 50, 42, 1),
    ],
    "E.OH": [
        ("温度", "℃", 60, 95, 3),
        ("电流", "A", 95, 96, 1),
        ("风扇转速", "rpm", 3000, 0, 50),
    ],
    "SYS-P-LOW": [
        ("系统压力", "MPa", 18, 8, 0.5),
        ("油温", "℃", 45, 55, 1),
        ("油位", "mm", 400, 320, 5),
    ],
    "M-OVERHEAT": [
        ("温度", "℃", 60, 95, 2),
        ("电流", "A", 95, 98, 1),
        ("振动", "mm/s", 1.2, 4.5, 0.3),
    ],
}


def _gen_params(eq_id, t0, code):
    steps = list(range(-35, 11, 5))  # -35 ~ +10 分钟，每 5 分钟一个点
    n = len(steps)
    for name, unit, base, end, noise in SIGNATURES.get(code, []):
        for i, m in enumerate(steps):
            frac = i / (n - 1)
            v = base + (end - base) * frac + random.uniform(-noise, noise)
            repo.insert_param(
                eq_id,
                (t0 + timedelta(minutes=m)).strftime("%Y-%m-%d %H:%M:%S"),
                name, round(v, 1), unit,
            )


def trigger(equipment_id, code, t0=None):
    """触发一条新报警，并生成报警前后的运行参数。"""
    t0 = t0 or datetime.now()
    info = ALARM_TYPES[code]
    alarm_id = repo.create_alarm(
        equipment_id, code, info["name"], info["severity"], info["message"],
        t0.strftime("%Y-%m-%d %H:%M:%S"),
    )
    _gen_params(equipment_id, t0, code)
    return alarm_id
