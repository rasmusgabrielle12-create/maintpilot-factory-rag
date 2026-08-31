"""模拟报警触发 + 报警前后参数签名（设备驱动，报警码与设备类型绑定）。"""
import random
from datetime import datetime, timedelta

from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.core.state import ALARM_CURRENT
from app.models import Alarm, Equipment, ParamPoint

random.seed(42)

DEVICE_TYPES = {
    "vfd": "变频器",
    "hydraulic": "液压系统",
    "motor": "电机",
    "air_compressor": "空压机",
}

# 报警码 -> (名称, 严重程度, 原始信息, 适用设备类型)
ALARM_TYPES = {
    "E.OC":        {"name": "过电流", "severity": "高", "message": "输出电流超过额定值，触发过流保护跳闸", "device_types": ["vfd"]},
    "E.OH":        {"name": "散热器过热", "severity": "中", "message": "散热器温度超过报警阈值", "device_types": ["vfd"]},
    "E.OV":        {"name": "过电压", "severity": "中", "message": "直流母线电压超过额定值", "device_types": ["vfd"]},
    "VFD-INPUT-IMBALANCE": {"name": "输入缺相或不平衡", "severity": "高", "message": "项目监测识别到变频器输入三相不平衡", "device_types": ["vfd"], "origin": "project_event"},
    "VFD-BRAKE-FAULT": {"name": "制动链异常", "severity": "中", "message": "项目监测识别到减速制动链异常", "device_types": ["vfd"], "origin": "project_event"},
    "SYS-P-LOW":   {"name": "系统压力不足", "severity": "高", "message": "系统压力低于设定下限", "device_types": ["hydraulic"]},
    "HYD-TEMP-HIGH": {"name": "液压油温过高", "severity": "中", "message": "项目监测识别到液压油温持续异常", "device_types": ["hydraulic"], "origin": "project_event"},
    "HYD-MOTION-UNSTABLE": {"name": "执行动作爬行或不稳", "severity": "中", "message": "项目监测识别到液压执行动作不稳定", "device_types": ["hydraulic"], "origin": "project_event"},
    "HYD-HOLD-PRESSURE-LOSS": {"name": "保压下降", "severity": "高", "message": "项目监测识别到液压回路保压能力下降", "device_types": ["hydraulic"], "origin": "project_event"},
    "M-OVERHEAT":  {"name": "电机过热", "severity": "中", "message": "电机绕组温度超过报警值", "device_types": ["motor"]},
    "M-VIB-HIGH": {"name": "电机振动或异响", "severity": "中", "message": "项目监测识别到电机振动或异响异常", "device_types": ["motor"], "origin": "project_event"},
    "M-CURRENT-IMBALANCE": {"name": "三相电流不平衡", "severity": "高", "message": "项目监测识别到电机三相电流不平衡", "device_types": ["motor"], "origin": "project_event"},
    "M-START-FAIL": {"name": "启动失败或频繁跳闸", "severity": "高", "message": "项目监测识别到电机启动失败或频繁跳闸", "device_types": ["motor"], "origin": "project_event"},
    "TEMP-HIGH":   {"name": "排气温度过高", "severity": "中", "message": "排气温度超过报警阈值", "device_types": ["air_compressor"]},
    "OIL-P-LOW":   {"name": "油压过低", "severity": "高", "message": "润滑油压力低于设定下限", "device_types": ["air_compressor"]},
    "PRES-LOW":    {"name": "排气压力不足", "severity": "高", "message": "排气压力持续低于设定值", "device_types": ["air_compressor"]},
    "AIR-OIL-CARRYOVER": {"name": "排气含油异常", "severity": "中", "message": "项目监测识别到空压机排气含油异常", "device_types": ["air_compressor"], "origin": "project_event"},
    "AIR-FILTER-DP-HIGH": {"name": "过滤或油分压差过高", "severity": "中", "message": "项目监测识别到过滤链压差持续升高", "device_types": ["air_compressor"], "origin": "project_event"},
    "AIR-DRAIN-FAULT": {"name": "冷凝水排放异常", "severity": "中", "message": "项目监测识别到冷凝水排放或后处理异常", "device_types": ["air_compressor"], "origin": "project_event"},
}

# 报警码 -> 参数签名 [(参数名, 单位, 起始值, 结束值, 噪声)]
SIGNATURES = {
    "E.OC": [
        ("电流", "A", 80, 155, 3), ("电压", "V", 378, 380, 1),
        ("温度", "℃", 45, 68, 2), ("频率", "Hz", 50, 42, 1),
    ],
    "E.OH": [
        ("温度", "℃", 60, 95, 3), ("电流", "A", 95, 96, 1),
        ("风扇转速", "rpm", 3000, 0, 50),
    ],
    "E.OV": [
        ("电压", "V", 380, 425, 2), ("电流", "A", 90, 92, 1),
    ],
    "SYS-P-LOW": [
        ("系统压力", "MPa", 18, 8, 0.5), ("油温", "℃", 45, 55, 1),
        ("油位", "mm", 400, 320, 5),
    ],
    "M-OVERHEAT": [
        ("温度", "℃", 60, 95, 2), ("电流", "A", 95, 98, 1),
        ("振动", "mm/s", 1.2, 4.5, 0.3),
    ],
    "TEMP-HIGH": [
        ("排气温度", "℃", 70, 105, 2), ("排气压力", "MPa", 0.78, 0.80, 0.01),
        ("油压", "MPa", 0.35, 0.34, 0.01), ("电机电流", "A", 140, 142, 1),
    ],
    "OIL-P-LOW": [
        ("油压", "MPa", 0.35, 0.12, 0.02), ("排气温度", "℃", 80, 92, 2),
        ("电机电流", "A", 140, 141, 1),
    ],
    "PRES-LOW": [
        ("排气压力", "MPa", 0.76, 0.61, 0.01), ("排气温度", "℃", 78, 84, 1),
        ("油压", "MPa", 0.34, 0.33, 0.01), ("电机电流", "A", 138, 130, 2),
    ],
}

# 知识库故障机制 -> 可触发模拟场景。
# 厂家码保持原样；新增码均为项目级异常事件，scenario_id 用于区分同类事件下的具体机制。
SIMULATION_SCENARIOS = [
    # EQ-001 VFD-110KW：FMEA + 三类报警故障树
    {"id": "VFD-PHASE-IMBALANCE", "device_type": "vfd", "alarm_code": "VFD-INPUT-IMBALANCE", "name": "输入缺相或三相不平衡", "profile": "vfd_phase", "observation": "三相输入与输出电流不平衡，接点温升，运行中触发过流。", "source": "EQ-001 故障模式 FMEA"},
    {"id": "VFD-OUTPUT-SHORT", "device_type": "vfd", "alarm_code": "E.OC", "name": "输出电缆短路或接地", "profile": "vfd_short", "observation": "启动即过流，输出回路绝缘异常，需要隔离电缆与电机边界。", "source": "EQ-001 故障模式 FMEA"},
    {"id": "VFD-MECHANICAL-JAM", "device_type": "vfd", "alarm_code": "E.OC", "name": "机械卡滞或工艺负载突增", "profile": "vfd_load", "observation": "电流随负载快速上升、转速下降，机械盘车阻力异常。", "source": "EQ-001 故障模式 FMEA"},
    {"id": "VFD-PARAM-MISMATCH", "device_type": "vfd", "alarm_code": "E.OC", "name": "电机参数或加速设置不匹配", "profile": "vfd_accel", "observation": "参数变更后固定在加速阶段触发过流，参数快照与受控备份不一致。", "source": "EQ-001 故障模式 FMEA"},
    {"id": "VFD-POWER-UNIT", "device_type": "vfd", "alarm_code": "E.OC", "name": "功率器件或驱动单元异常", "profile": "vfd_short", "observation": "隔离负载后仍反复过流，输出状态异常，需要厂家程序和专业测试。", "source": "EQ-001 故障模式 FMEA"},
    {"id": "VFD-CURRENT-SENSOR", "device_type": "vfd", "alarm_code": "E.OC", "name": "电流检测链漂移", "profile": "vfd_false_current", "observation": "系统电流读数突升，但独立测量、转速和负载没有同步变化。", "source": "EQ-001 故障模式 FMEA"},
    {"id": "VFD-BRAKE-CHAIN", "device_type": "vfd", "alarm_code": "VFD-BRAKE-FAULT", "name": "制动单元或制动电阻链异常", "profile": "vfd_regen", "observation": "只在快速减速时母线电压上升，制动链存在开路或能力不足线索。", "source": "EQ-001 故障模式 FMEA"},
    {"id": "VFD-GRID-SURGE", "device_type": "vfd", "alarm_code": "E.OV", "name": "输入电网电压升高或波动", "profile": "vfd_grid", "observation": "待机和运行阶段输入电压与母线电压同步升高。", "source": "EQ-001 故障模式 FMEA"},
    {"id": "VFD-VOLTAGE-SENSOR", "device_type": "vfd", "alarm_code": "E.OV", "name": "电压测量链漂移", "profile": "vfd_false_voltage", "observation": "控制器母线读数跳变，但独立输入与母线测量保持稳定。", "source": "EQ-001 故障模式 FMEA"},
    {"id": "VFD-FAN-FAIL", "device_type": "vfd", "alarm_code": "E.OH", "name": "散热风扇失效", "profile": "vfd_fan", "observation": "风扇转速逐步降为零，散热器温度持续上升。", "source": "EQ-001 E.OH 故障树"},
    {"id": "VFD-AIR-DUCT", "device_type": "vfd", "alarm_code": "E.OH", "name": "过滤网或风道堵塞", "profile": "vfd_thermal", "observation": "过滤网积尘、出风减弱，相同负载下温升斜率增大。", "source": "EQ-001 E.OH 故障树"},
    {"id": "VFD-TEMP-SENSOR", "device_type": "vfd", "alarm_code": "E.OH", "name": "温度传感器或接线漂移", "profile": "vfd_false_temp", "observation": "温度读数短时跳变，独立测温、电流和冷却状态稳定。", "source": "EQ-001 故障模式 FMEA"},

    # EQ-002 YS-250：FMEA 九类故障模式
    {"id": "HYD-PRESSURE-SENSOR", "device_type": "hydraulic", "alarm_code": "SYS-P-LOW", "name": "压力传感器漂移或取压堵塞", "profile": "hyd_false_pressure", "observation": "监控压力偏低但动作、保压与独立压力表正常。", "source": "EQ-002 故障模式 FMEA"},
    {"id": "HYD-SUCTION-AIR", "device_type": "hydraulic", "alarm_code": "SYS-P-LOW", "name": "油位低、吸油异常或管路进气", "profile": "hyd_cavitation", "observation": "启动后泵出现尖锐噪声、油液泡沫和压力波动。", "source": "EQ-002 故障模式 FMEA"},
    {"id": "HYD-PUMP-DRIVE", "device_type": "hydraulic", "alarm_code": "SYS-P-LOW", "name": "泵转向、转速或联轴器异常", "profile": "hyd_drive", "observation": "泵驱动电流或转速异常，系统流量与压力同步下降。", "source": "EQ-002 故障模式 FMEA"},
    {"id": "HYD-PUMP-WEAR", "device_type": "hydraulic", "alarm_code": "SYS-P-LOW", "name": "液压泵磨损或内泄", "profile": "hyd_hot_leak", "observation": "油温升高后压力和流量进一步下降，存在容积效率劣化线索。", "source": "EQ-002 故障模式 FMEA"},
    {"id": "HYD-RELIEF-BYPASS", "device_type": "hydraulic", "alarm_code": "SYS-P-LOW", "name": "溢流阀提前开启或卸荷未复位", "profile": "hyd_bypass", "observation": "系统低压并伴回油局部持续发热，阀控制信号异常。", "source": "EQ-002 故障模式 FMEA"},
    {"id": "HYD-CONTROL-VALVE", "device_type": "hydraulic", "alarm_code": "HYD-MOTION-UNSTABLE", "name": "控制阀芯污染卡滞或内泄", "profile": "hyd_branch", "observation": "仅特定动作支路压力不足，线圈有命令但阀反馈异常。", "source": "EQ-002 故障模式 FMEA"},
    {"id": "HYD-ACTUATOR-LEAK", "device_type": "hydraulic", "alarm_code": "HYD-HOLD-PRESSURE-LOSS", "name": "液压缸或马达内泄", "profile": "hyd_hold", "observation": "空载压力正常，带载保压快速下降且外部无明显泄漏。", "source": "EQ-002 故障模式 FMEA"},
    {"id": "HYD-EXTERNAL-LEAK", "device_type": "hydraulic", "alarm_code": "SYS-P-LOW", "name": "接头、软管或密封外泄漏", "profile": "hyd_external", "observation": "可见泄漏并伴油位下降和系统压力不足，存在高压注入风险。", "source": "EQ-002 故障模式 FMEA"},
    {"id": "HYD-OIL-CONTAMINATION", "device_type": "hydraulic", "alarm_code": "HYD-TEMP-HIGH", "name": "油温、黏度或污染异常", "profile": "hyd_hot_leak", "observation": "油温与低压同步恶化，油样或污染度出现异常线索。", "source": "EQ-002 故障模式 FMEA"},

    # EQ-003 YE3-315：过热、振动与启动异常章节中的故障机制
    {"id": "MOT-MECHANICAL-OVERLOAD", "device_type": "motor", "alarm_code": "M-OVERHEAT", "name": "实际过载或机械卡滞", "profile": "motor_overload", "observation": "温度和电流同步上升、转速下降，被驱动设备阻力增大。", "source": "EQ-003 M-OVERHEAT 故障树"},
    {"id": "MOT-COOLING-BLOCKED", "device_type": "motor", "alarm_code": "M-OVERHEAT", "name": "风扇、风罩或风道冷却不良", "profile": "motor_cooling", "observation": "负载与三相电流相对稳定，但温度持续上升且风道受阻。", "source": "EQ-003 M-OVERHEAT 故障树"},
    {"id": "MOT-PHASE-IMBALANCE", "device_type": "motor", "alarm_code": "M-CURRENT-IMBALANCE", "name": "三相电压或电流不平衡", "profile": "motor_phase", "observation": "单相电流明显偏高并伴端子温升和绕组发热。", "source": "EQ-003 M-OVERHEAT 故障树"},
    {"id": "MOT-BEARING-LUBE", "device_type": "motor", "alarm_code": "M-OVERHEAT", "name": "轴承润滑异常", "profile": "motor_bearing", "observation": "轴承温度与高频振动同步上升，润滑记录存在缺口。", "source": "EQ-003 M-OVERHEAT 故障树"},
    {"id": "MOT-WINDING-INSULATION", "device_type": "motor", "alarm_code": "M-CURRENT-IMBALANCE", "name": "绕组绝缘或匝间异常", "profile": "motor_phase", "observation": "三相电阻或电流不平衡，伴局部温升和绝缘趋势异常。", "source": "EQ-003 M-OVERHEAT 故障树"},
    {"id": "MOT-VFD-PARAMETER", "device_type": "motor", "alarm_code": "M-OVERHEAT", "name": "变频器参数或输出波形影响", "profile": "motor_low_speed", "observation": "参数变更或长期低速运行后温升增加，冷却能力与转矩工况不匹配。", "source": "EQ-003 M-OVERHEAT 故障树"},
    {"id": "MOT-TEMP-SENSOR", "device_type": "motor", "alarm_code": "M-OVERHEAT", "name": "温度传感器或接线错误", "profile": "motor_false_temp", "observation": "温度瞬间跳变，但独立测温、电流与振动无同步变化。", "source": "EQ-003 M-OVERHEAT 故障树"},
    {"id": "MOT-ROTOR-UNBALANCE", "device_type": "motor", "alarm_code": "M-VIB-HIGH", "name": "转子或联接件不平衡", "profile": "motor_vibration", "observation": "同转速下 1× 转频振动突出并伴轴承温升。", "source": "EQ-003 振动与轴承诊断"},
    {"id": "MOT-MISALIGNMENT", "device_type": "motor", "alarm_code": "M-VIB-HIGH", "name": "联轴器不对中或软脚", "profile": "motor_vibration", "observation": "检修后轴向振动和轴承温度逐步升高，对中记录缺失。", "source": "EQ-003 振动与轴承诊断"},
    {"id": "MOT-BEARING-DAMAGE", "device_type": "motor", "alarm_code": "M-VIB-HIGH", "name": "轴承损伤、松动或擦碰", "profile": "motor_bearing", "observation": "宽带高频与冲击振动上升并伴异响和轴承快速升温。", "source": "EQ-003 振动与轴承诊断"},
    {"id": "MOT-REPEATED-START", "device_type": "motor", "alarm_code": "M-START-FAIL", "name": "联锁异常导致反复启动温升", "profile": "motor_start", "observation": "启动联锁异常并出现重复启动记录，启动电流和温度累积上升。", "source": "EQ-003 启动与跳闸诊断"},
    {"id": "MOT-CABLE-WINDING", "device_type": "motor", "alarm_code": "M-START-FAIL", "name": "电缆、接线或绕组连续性异常", "profile": "motor_phase", "observation": "启动/运行电流不平衡，端子或绕组连续性存在异常线索。", "source": "EQ-003 启动与跳闸诊断"},

    # EQ-004 GA75：三类报警的完整故障树与关联异常
    {"id": "AIR-HOT-RECIRCULATION", "device_type": "air_compressor", "alarm_code": "TEMP-HIGH", "name": "机房高温或热风回流", "profile": "air_temp", "observation": "高环境温度时排气温度持续上升，油压和压力相对稳定。", "source": "EQ-004 TEMP-HIGH 故障树"},
    {"id": "AIR-COOLER-BLOCKED", "device_type": "air_compressor", "alarm_code": "TEMP-HIGH", "name": "冷却器堵塞或结垢", "profile": "air_temp", "observation": "冷却器换热能力下降，加载后排气温度上升斜率增大。", "source": "EQ-004 TEMP-HIGH 故障树"},
    {"id": "AIR-FAN-COOLING", "device_type": "air_compressor", "alarm_code": "TEMP-HIGH", "name": "风扇转向、转速或冷却流量异常", "profile": "air_fan", "observation": "冷却风扇转速或冷却介质流量下降，温度快速升高。", "source": "EQ-004 TEMP-HIGH 故障树"},
    {"id": "AIR-OIL-FLOW", "device_type": "air_compressor", "alarm_code": "TEMP-HIGH", "name": "油量、油品或油流异常", "profile": "air_oil_hot", "observation": "油位或油流异常并伴油压下降和排气温度升高。", "source": "EQ-004 TEMP-HIGH 故障树"},
    {"id": "AIR-HIGH-RATIO", "device_type": "air_compressor", "alarm_code": "TEMP-HIGH", "name": "高压比、进气受限或频繁加载", "profile": "air_temp_load", "observation": "高加载率或进气受限时排气温度和电机电流同步上升。", "source": "EQ-004 TEMP-HIGH 故障树"},
    {"id": "AIR-TEMP-SENSOR", "device_type": "air_compressor", "alarm_code": "TEMP-HIGH", "name": "排气温度传感器或接线异常", "profile": "air_false_temp", "observation": "温度读数跳变，独立测量、油压和运行压力稳定。", "source": "EQ-004 TEMP-HIGH 故障树"},
    {"id": "AIR-AIREND-INTERNAL", "device_type": "air_compressor", "alarm_code": "TEMP-HIGH", "name": "螺杆主机内部磨损或异常", "profile": "air_temp_load", "observation": "外部冷却、油路和测量链排除后仍持续高温并伴能力下降。", "source": "EQ-004 TEMP-HIGH 故障树"},
    {"id": "AIR-OIL-SENSOR", "device_type": "air_compressor", "alarm_code": "OIL-P-LOW", "name": "油压传感器、接线或取压异常", "profile": "air_false_oil", "observation": "控制器油压偏低，但独立测量、温度和声音没有同步异常。", "source": "EQ-004 OIL-P-LOW 故障树"},
    {"id": "AIR-LOW-OIL-LEAK", "device_type": "air_compressor", "alarm_code": "OIL-P-LOW", "name": "油位低或油路外泄漏", "profile": "air_oil_low", "observation": "油位下降并存在外泄漏线索，加载后油压无法稳定建立。", "source": "EQ-004 OIL-P-LOW 故障树"},
    {"id": "AIR-OIL-FILTER", "device_type": "air_compressor", "alarm_code": "OIL-P-LOW", "name": "油过滤器阻塞或旁通异常", "profile": "air_oil_low", "observation": "加载后油压偏低，过滤链压差或服务记录异常。", "source": "EQ-004 OIL-P-LOW 故障树"},
    {"id": "AIR-THERMOSTAT-VALVE", "device_type": "air_compressor", "alarm_code": "OIL-P-LOW", "name": "温控阀或旁通阀异常", "profile": "air_oil_hot", "observation": "油压偏低并伴温度异常，温控/旁通回路状态不一致。", "source": "EQ-004 OIL-P-LOW 故障树"},
    {"id": "AIR-OIL-COOLER", "device_type": "air_compressor", "alarm_code": "OIL-P-LOW", "name": "油冷却器或油管流阻异常", "profile": "air_oil_hot", "observation": "油路流动受限，油压下降且排气温度逐步上升。", "source": "EQ-004 OIL-P-LOW 故障树"},
    {"id": "AIR-OIL-VISCOSITY", "device_type": "air_compressor", "alarm_code": "OIL-P-LOW", "name": "油品黏度或温度工况异常", "profile": "air_oil_hot", "observation": "高温后油压进一步下降，油品与换油记录需要核验。", "source": "EQ-004 OIL-P-LOW 故障树"},
    {"id": "AIR-OIL-RETURN", "device_type": "air_compressor", "alarm_code": "AIR-OIL-CARRYOVER", "name": "油分离或回油链异常", "profile": "air_oil_low", "observation": "油压与回油状态异常，并伴排气含油或油分压差线索。", "source": "EQ-004 关联故障"},
    {"id": "AIR-NETWORK-LEAK", "device_type": "air_compressor", "alarm_code": "PRES-LOW", "name": "管网泄漏、阀位异常或需求突增", "profile": "air_network", "observation": "机组长期高加载，出口与远端压差扩大，远端压力持续不足。", "source": "EQ-004 PRES-LOW 故障树"},
    {"id": "AIR-CONTROL-SETPOINT", "device_type": "air_compressor", "alarm_code": "PRES-LOW", "name": "目标压力、加载控制或远程联锁异常", "profile": "air_control", "observation": "机组未正常加载或调速受限，控制状态与目标压力不一致。", "source": "EQ-004 PRES-LOW 故障树"},
    {"id": "AIR-INTAKE-RESTRICTION", "device_type": "air_compressor", "alarm_code": "PRES-LOW", "name": "进气过滤器或进气阀受限", "profile": "air_intake", "observation": "需求未变化但进气压差上升、出口压力和供气能力下降。", "source": "EQ-004 PRES-LOW 故障树"},
    {"id": "AIR-BLOWDOWN-LEAK", "device_type": "air_compressor", "alarm_code": "PRES-LOW", "name": "放空阀或控制气路泄漏", "profile": "air_control", "observation": "加载命令存在但放空未完全关闭，出口压力无法建立。", "source": "EQ-004 PRES-LOW 故障树"},
    {"id": "AIR-MIN-PRESSURE-VALVE", "device_type": "air_compressor", "alarm_code": "PRES-LOW", "name": "最小压力阀或止回阀异常", "profile": "air_control", "observation": "阀件动作或密封异常，加载时压力建立缓慢并波动。", "source": "EQ-004 PRES-LOW 故障树"},
    {"id": "AIR-SEPARATOR-DP", "device_type": "air_compressor", "alarm_code": "AIR-FILTER-DP-HIGH", "name": "油分芯堵塞或内部压差过高", "profile": "air_separator", "observation": "油分压差和电流上升，但有效流量与出口压力下降。", "source": "EQ-004 PRES-LOW 故障树"},
    {"id": "AIR-AIREND-WEAR", "device_type": "air_compressor", "alarm_code": "PRES-LOW", "name": "主机能力下降或内部磨损", "profile": "air_capacity", "observation": "进气、阀件、设定和管网排除后，加载电流存在但流量与压力不足。", "source": "EQ-004 PRES-LOW 故障树"},
    {"id": "AIR-PRESSURE-SENSOR", "device_type": "air_compressor", "alarm_code": "PRES-LOW", "name": "出口或远端压力测量链异常", "profile": "air_false_pressure", "observation": "系统显示低压，但独立出口与远端压力测量正常。", "source": "EQ-004 PRES-LOW 故障树"},
    {"id": "AIR-DRAIN-AFTERTREATMENT", "device_type": "air_compressor", "alarm_code": "AIR-DRAIN-FAULT", "name": "冷凝水排放或后处理压降异常", "profile": "air_network", "observation": "后处理段压降扩大并伴排水异常，机组出口与用气端压力不一致。", "source": "EQ-004 关联故障"},
]

PROFILE_SIGNATURES = {
    "vfd_phase": [("A相电流", "A", 82, 158, 3), ("B相电流", "A", 83, 105, 2), ("C相电流", "A", 81, 92, 2), ("温度", "℃", 45, 72, 2)],
    "vfd_short": [("电流", "A", 82, 172, 4), ("电压", "V", 380, 365, 2), ("频率", "Hz", 0, 8, 1)],
    "vfd_load": [("电流", "A", 82, 158, 3), ("频率", "Hz", 50, 36, 1), ("温度", "℃", 48, 70, 2)],
    "vfd_accel": [("电流", "A", 65, 160, 3), ("频率", "Hz", 0, 32, 1), ("温度", "℃", 45, 60, 1)],
    "vfd_false_current": [("电流", "A", 82, 160, 2), ("独立电流", "A", 82, 84, 1), ("频率", "Hz", 48, 48, 0.2)],
    "vfd_regen": [("直流母线电压", "V", 540, 690, 4), ("输入电压", "V", 380, 381, 1), ("频率", "Hz", 50, 12, 1)],
    "vfd_grid": [("输入电压", "V", 380, 430, 2), ("直流母线电压", "V", 540, 680, 4), ("频率", "Hz", 48, 48, 0.2)],
    "vfd_false_voltage": [("电压", "V", 380, 430, 2), ("独立电压", "V", 380, 381, 1), ("电流", "A", 88, 89, 1)],
    "vfd_fan": [("温度", "℃", 58, 97, 2), ("风扇转速", "rpm", 3000, 0, 30), ("电流", "A", 93, 95, 1)],
    "vfd_thermal": [("温度", "℃", 58, 96, 2), ("风扇转速", "rpm", 2980, 2950, 20), ("电流", "A", 93, 95, 1)],
    "vfd_false_temp": [("温度", "℃", 60, 98, 2), ("独立温度", "℃", 60, 62, 1), ("电流", "A", 92, 93, 1)],
    "hyd_false_pressure": [("系统压力", "MPa", 18, 8, 0.4), ("独立压力", "MPa", 18, 17.8, 0.2), ("油温", "℃", 45, 46, 0.5)],
    "hyd_cavitation": [("系统压力", "MPa", 18, 8, 1.5), ("油位", "mm", 400, 285, 5), ("压力波动", "%", 2, 18, 1)],
    "hyd_drive": [("系统压力", "MPa", 18, 7, 0.5), ("泵转速", "rpm", 1450, 850, 30), ("泵电流", "A", 78, 50, 2)],
    "hyd_hot_leak": [("系统压力", "MPa", 18, 8, 0.5), ("油温", "℃", 46, 75, 1), ("油位", "mm", 400, 395, 2)],
    "hyd_bypass": [("系统压力", "MPa", 18, 9, 0.5), ("油温", "℃", 45, 72, 1), ("回油温度", "℃", 43, 78, 1)],
    "hyd_branch": [("系统压力", "MPa", 18, 14, 0.4), ("支路压力", "MPa", 17, 6, 0.6), ("油温", "℃", 45, 58, 1)],
    "hyd_hold": [("系统压力", "MPa", 18, 10, 0.5), ("保压压力", "MPa", 18, 5, 0.6), ("油温", "℃", 45, 62, 1)],
    "hyd_external": [("系统压力", "MPa", 18, 8, 0.5), ("油位", "mm", 400, 265, 5), ("油温", "℃", 45, 56, 1)],
    "motor_overload": [("温度", "℃", 58, 98, 2), ("电流", "A", 95, 145, 2), ("振动", "mm/s", 1.2, 4.8, 0.3), ("转速", "rpm", 1480, 1280, 15)],
    "motor_cooling": [("温度", "℃", 58, 98, 2), ("电流", "A", 96, 98, 1), ("振动", "mm/s", 1.2, 1.4, 0.1)],
    "motor_phase": [("温度", "℃", 58, 96, 2), ("A相电流", "A", 95, 140, 2), ("B相电流", "A", 96, 104, 2), ("C相电流", "A", 94, 90, 2)],
    "motor_bearing": [("温度", "℃", 58, 96, 2), ("轴承温度", "℃", 55, 102, 2), ("振动", "mm/s", 1.3, 7.2, 0.4), ("电流", "A", 95, 108, 1)],
    "motor_low_speed": [("温度", "℃", 58, 96, 2), ("电流", "A", 92, 118, 2), ("转速", "rpm", 900, 720, 10), ("振动", "mm/s", 1.2, 2.0, 0.2)],
    "motor_false_temp": [("温度", "℃", 60, 98, 2), ("独立温度", "℃", 60, 62, 1), ("电流", "A", 95, 96, 1), ("振动", "mm/s", 1.2, 1.3, 0.1)],
    "motor_vibration": [("温度", "℃", 58, 94, 2), ("电流", "A", 95, 104, 1), ("振动", "mm/s", 1.3, 7.8, 0.4)],
    "motor_start": [("温度", "℃", 55, 96, 2), ("电流", "A", 70, 150, 4), ("启动次数", "次", 1, 8, 0)],
    "air_temp": [("排气温度", "℃", 72, 108, 2), ("排气压力", "MPa", 0.78, 0.79, 0.01), ("油压", "MPa", 0.35, 0.34, 0.01), ("电机电流", "A", 140, 142, 1)],
    "air_fan": [("排气温度", "℃", 72, 110, 2), ("冷却风扇转速", "rpm", 1450, 300, 30), ("油压", "MPa", 0.35, 0.33, 0.01)],
    "air_oil_hot": [("排气温度", "℃", 76, 108, 2), ("油压", "MPa", 0.35, 0.16, 0.02), ("排气压力", "MPa", 0.78, 0.75, 0.01)],
    "air_temp_load": [("排气温度", "℃", 72, 108, 2), ("排气压力", "MPa", 0.78, 0.83, 0.01), ("电机电流", "A", 135, 158, 2)],
    "air_false_temp": [("排气温度", "℃", 72, 108, 2), ("独立排气温度", "℃", 72, 75, 1), ("排气压力", "MPa", 0.78, 0.79, 0.01)],
    "air_false_oil": [("油压", "MPa", 0.35, 0.12, 0.02), ("独立油压", "MPa", 0.35, 0.34, 0.01), ("排气温度", "℃", 78, 80, 1)],
    "air_oil_low": [("油压", "MPa", 0.35, 0.11, 0.02), ("排气温度", "℃", 78, 96, 2), ("电机电流", "A", 140, 143, 1)],
    "air_network": [("排气压力", "MPa", 0.78, 0.68, 0.01), ("远端压力", "MPa", 0.76, 0.48, 0.02), ("电机电流", "A", 132, 158, 2)],
    "air_control": [("排气压力", "MPa", 0.76, 0.55, 0.01), ("加载率", "%", 80, 25, 3), ("电机电流", "A", 138, 112, 2)],
    "air_intake": [("排气压力", "MPa", 0.76, 0.58, 0.01), ("进气压差", "kPa", 1, 8, 0.3), ("电机电流", "A", 138, 128, 2)],
    "air_separator": [("排气压力", "MPa", 0.76, 0.60, 0.01), ("油分压差", "kPa", 15, 85, 3), ("电机电流", "A", 138, 158, 2)],
    "air_capacity": [("排气压力", "MPa", 0.76, 0.58, 0.01), ("加载率", "%", 75, 100, 2), ("电机电流", "A", 138, 150, 2)],
    "air_false_pressure": [("排气压力", "MPa", 0.76, 0.58, 0.01), ("独立排气压力", "MPa", 0.76, 0.75, 0.01), ("电机电流", "A", 138, 139, 1)],
}

DEFAULT_PROFILE_BY_ALARM = {
    "VFD-INPUT-IMBALANCE": "vfd_phase",
    "VFD-BRAKE-FAULT": "vfd_regen",
    "HYD-TEMP-HIGH": "hyd_hot_leak",
    "HYD-MOTION-UNSTABLE": "hyd_branch",
    "HYD-HOLD-PRESSURE-LOSS": "hyd_hold",
    "M-VIB-HIGH": "motor_vibration",
    "M-CURRENT-IMBALANCE": "motor_phase",
    "M-START-FAIL": "motor_start",
    "AIR-OIL-CARRYOVER": "air_oil_low",
    "AIR-FILTER-DP-HIGH": "air_separator",
    "AIR-DRAIN-FAULT": "air_network",
}


def scenarios_for_device_type(device_type: str, alarm_code: str = None) -> list:
    return [
        {key: value for key, value in item.items() if key != "profile"}
        for item in SIMULATION_SCENARIOS
        if item["device_type"] == device_type
        and (not alarm_code or item["alarm_code"] == alarm_code)
    ]


def _find_scenario(scenario_id: str):
    return next((item for item in SIMULATION_SCENARIOS if item["id"] == scenario_id), None)


def alarms_for_device_type(device_type: str) -> list:
    return [
        {
            "code": code, "name": info["name"], "severity": info["severity"],
            "origin": info.get("origin", "existing_alarm"),
        }
        for code, info in ALARM_TYPES.items()
        if device_type in info["device_types"]
    ]


def _gen_params(db: Session, equipment_id: int, t0: datetime, code: str, scenario: dict = None):
    # 只生成报警发生前至当前的参数，不预写未来数据；否则报警关闭后异常值会“再次出现”。
    steps = list(range(-35, 1, 5))
    n = len(steps)
    profile = (scenario or {}).get("profile") or DEFAULT_PROFILE_BY_ALARM.get(code)
    signature = PROFILE_SIGNATURES.get(profile, SIGNATURES.get(code, []))
    source = f"模拟场景:{scenario['id']}" if scenario else "IoT网关01"
    for name, unit, base, end, noise in signature:
        for i, m in enumerate(steps):
            frac = i / (n - 1)
            v = base + (end - base) * frac + random.uniform(-noise, noise)
            db.add(ParamPoint(
                equipment_id=equipment_id,
                ts=(t0 + timedelta(minutes=m)).strftime("%Y-%m-%d %H:%M:%S"),
                name=name, value=round(v, 2), unit=unit,
                quality="正常", source=source, sample_rate="5秒",
            ))


def trigger(
    db: Session, equipment_id: int, code: str, t0: datetime = None,
    scenario_id: str = None,
) -> Alarm:
    equipment = db.get(Equipment, equipment_id)
    if not equipment:
        raise AppError("not_found", f"设备不存在: {equipment_id}", 404)

    supported = {a["code"] for a in equipment.supported_alarm_list}
    if code not in supported:
        raise AppError(
            "invalid_alarm",
            f"设备「{equipment.name}」不支持报警 {code}，支持：{sorted(supported)}",
        )

    existing = db.query(Alarm).filter(
        Alarm.equipment_id == equipment_id,
        Alarm.alarm_code == code,
        Alarm.status.in_(ALARM_CURRENT),
    ).order_by(Alarm.id.desc()).first()
    if existing:
        raise AppError(
            "duplicate_active_alarm",
            f"该设备已有未闭环的 {code} 报警 #{existing.id}，请先完成现有报警处置",
            409,
        )

    info = ALARM_TYPES[code]
    scenario = None
    if scenario_id:
        scenario = _find_scenario(scenario_id)
        if not scenario:
            raise AppError("invalid_simulation_scenario", f"模拟故障场景不存在: {scenario_id}")
        if scenario["device_type"] != equipment.device_type or scenario["alarm_code"] != code:
            raise AppError(
                "invalid_simulation_scenario",
                f"场景 {scenario_id} 不适用于设备 {equipment.name} 的报警 {code}",
            )
    t0 = t0 or datetime.now()
    message = info["message"]
    template_version = "V1.0"
    if scenario:
        message = (
            f"[模拟故障场景 {scenario['id']}] {scenario['name']}。"
            f"模拟观测：{scenario['observation']}"
            "本事件为知识库演示构造，不代表真实设备历史。"
        )
        template_version = f"SIM-{scenario['id']}"
    alarm = Alarm(
        equipment_id=equipment_id,
        equipment_model=equipment.model,
        alarm_code=code, alarm_name=info["name"],
        severity=info["severity"], message=message,
        started_at=t0.strftime("%Y-%m-%d %H:%M:%S"), status="报警中",
        template_version=template_version,
    )
    db.add(alarm)
    db.flush()
    _gen_params(db, equipment_id, t0, code, scenario)
    db.commit()
    db.refresh(alarm)
    return alarm
