"""统一错误结构与异常处理：不向用户泄露堆栈。"""
import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

logger = logging.getLogger("app")

# 字段中文标签（用于 422 字段级错误映射）
FIELD_LABELS = {
    "final_root_cause": "最终根因",
    "root_cause_confirmation": "根因确认方式",
    "actual_repair_action": "实际维修措施",
    "processing_result": "处理结果",
    "alarm_recovered": "报警是否恢复",
    "observation_duration_minutes": "观察时间",
    "executor_id": "执行人员",
    "verifier_id": "验证人员",
    "notes": "备注",
    "post_repair_parameters": "处理后参数",
    "safety_checklist": "安全确认清单",
    "idempotency_key": "幂等键",
    "work_order_id": "工单信息",
}

_MSG_TYPE_CN = {
    "missing": "不能为空",
    "int_parsing": "必须为整数",
    "int_type": "必须为整数",
    "bool_parsing": "必须为布尔值（true/false）",
    "string_type": "必须为文本",
    "literal_error": "不在允许范围内",
    "list_type": "必须为数组",
}


def _field_from_loc(loc):
    for x in reversed(loc):
        if not isinstance(x, int):
            return x
    return "body"


class AppError(Exception):
    def __init__(self, code: str, message: str, status_code: int = 400):
        self.code = code
        self.message = message
        self.status_code = status_code
        super().__init__(message)


def register_exception_handlers(app: FastAPI):
    @app.exception_handler(RequestValidationError)
    async def _validation_error(request: Request, exc: RequestValidationError):
        fields = []
        for e in exc.errors():
            field = _field_from_loc(e.get("loc", []))
            msg_type = _MSG_TYPE_CN.get(e.get("type", ""), "格式不正确")
            fields.append({"field": field, "message": f"{FIELD_LABELS.get(field, field)}{msg_type}"})
        return JSONResponse(
            status_code=422,
            content={"error": {"code": "validation_error",
                              "message": "提交内容不完整或格式错误", "fields": fields}},
        )

    @app.exception_handler(AppError)
    async def _app_error(request: Request, exc: AppError):
        return JSONResponse(
            status_code=exc.status_code,
            content={"error": {"code": exc.code, "message": exc.message}},
        )

    @app.exception_handler(Exception)
    async def _generic_error(request: Request, exc: Exception):
        logger.exception("未处理异常: %s", exc)
        return JSONResponse(
            status_code=500,
            content={"error": {"code": "internal_error", "message": "服务器内部错误"}},
        )
