"""状态常量与流转规则（统一中文状态，禁止混用 active/cleared/open/done 等）。"""

# ---- 报警（异常）处置状态 ----
ALARM_ALERTING = "报警中"
ALARM_TODO = "待调查"
ALARM_INVESTIGATING = "调查中"
ALARM_PENDING_CONFIRM = "待人工确认"
ALARM_PENDING_HANDLE = "待处理"
ALARM_HANDLING = "处理中"
ALARM_RECOVERED_VERIFY = "已恢复待验证"

ALARM_ARCHIVED = "已归档"
ALARM_FALSE_POSITIVE = "已确认误报"
ALARM_CANCELLED = "已取消"

# 当前待处理（显示在当前报警列表）
ALARM_CURRENT = [
    ALARM_ALERTING,
    ALARM_TODO,
    ALARM_INVESTIGATING,
    ALARM_PENDING_CONFIRM,
    ALARM_PENDING_HANDLE,
    ALARM_HANDLING,
    ALARM_RECOVERED_VERIFY,
]
# 终态（进入历史存档，不在当前列表）
ALARM_TERMINAL = [ALARM_ARCHIVED, ALARM_FALSE_POSITIVE, ALARM_CANCELLED]

# ---- 维修工单状态 ----
WO_DRAFT = "草稿"
WO_PENDING_APPROVAL = "待审批"
WO_PENDING = "待处理"
WO_PROCESSING = "处理中"
WO_PENDING_VERIFY = "待验证"
WO_CLOSED = "已关闭"
WO_REJECTED = "已退回"
WO_CANCELLED = "已取消"
WO_TRANSFERRED = "已转人工专家"
WO_DEFERRED = "暂缓处理"

WO_CURRENT = [
    WO_DRAFT, WO_PENDING_APPROVAL, WO_PENDING, WO_PROCESSING,
    WO_PENDING_VERIFY, WO_REJECTED, WO_TRANSFERRED, WO_DEFERRED,
]
WO_TERMINAL = [WO_CLOSED, WO_CANCELLED]

# 工单状态机（status -> 允许流转到的状态）
WO_STATUS_FLOW = {
    WO_DRAFT: {WO_PENDING_APPROVAL, WO_CANCELLED},
    WO_REJECTED: {WO_DRAFT, WO_CANCELLED},
    WO_PENDING_APPROVAL: set(),  # 审批走 approve 接口
    WO_PENDING: {WO_PROCESSING, WO_CANCELLED},
    WO_PROCESSING: set(),  # 执行结果必须通过 submit-verification 接口提交
    WO_PENDING_VERIFY: {WO_CLOSED},  # 关闭必须走 complete 接口
    WO_CLOSED: set(),
    WO_CANCELLED: set(),
    WO_TRANSFERRED: set(),
    WO_DEFERRED: {WO_PENDING_APPROVAL, WO_CANCELLED},
}

APPROVAL_TO_STATUS = {
    "同意执行": WO_PENDING,
    "退回修改": WO_REJECTED,
    "转专业人员": WO_PENDING,
    "暂不处理": WO_DEFERRED,
}

# 处理结果枚举（接口值 -> 中文展示）
PROCESSING_RESULTS = ["recovered", "partially_recovered", "unresolved", "transferred"]
PROCESSING_RESULT_CN = {
    "recovered": "已恢复正常",
    "partially_recovered": "部分恢复",
    "unresolved": "未恢复",
    "transferred": "已转交",
}

# 设备运行/处置状态
DEVICE_ONLINE = "在线"
DEVICE_OFFLINE = "离线"
DEVICE_STATUS_NORMAL = "正常"
DEVICE_STATUS_WARNING = "预警"
DEVICE_STATUS_ALERTING = "报警中"
DEVICE_STATUS_HANDLING = "处理中"
DEVICE_STATUS_RECOVERED_VERIFY = "已恢复待验证"
DEVICE_STATUS_DATA_STALE = "数据过期"
DEVICE_STATUS_DATA_ABNORMAL = "数据异常"
