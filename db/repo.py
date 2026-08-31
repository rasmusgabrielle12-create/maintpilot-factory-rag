"""数据访问层：设备 / 报警 / 参数 / 保养 / 维修 / 调查报告 / 工单。"""
import json
from datetime import datetime

from .schema import get_conn


def _row(r):
    return dict(r) if r else None


def _now():
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def _query(sql, params=()):
    conn = get_conn()
    try:
        return [dict(r) for r in conn.execute(sql, params).fetchall()]
    finally:
        conn.close()


def _query_one(sql, params=()):
    conn = get_conn()
    try:
        r = conn.execute(sql, params).fetchone()
        return dict(r) if r else None
    finally:
        conn.close()


def _execute(sql, params=()):
    conn = get_conn()
    try:
        cur = conn.execute(sql, params)
        conn.commit()
        return cur.lastrowid
    finally:
        conn.close()


# ---------- 设备 ----------
def list_equipment():
    return _query("SELECT * FROM equipment ORDER BY id")


def get_equipment(equipment_id):
    return _query_one("SELECT * FROM equipment WHERE id=?", (equipment_id,))


def get_equipment_by_code(code):
    return _query_one("SELECT * FROM equipment WHERE code=?", (code,))


def create_equipment(code, name, model, manufacturer, location, spec=""):
    return _execute(
        "INSERT INTO equipment (code, name, model, manufacturer, location, spec, "
        "created_at) VALUES (?,?,?,?,?,?,?)",
        (code, name, model, manufacturer, location, spec, _now()),
    )


# ---------- 报警 ----------
def list_alarms(status=None, limit=50):
    if status:
        return _query(
            "SELECT a.*, e.name AS equipment_name, e.model AS equipment_model "
            "FROM alarms a JOIN equipment e ON a.equipment_id=e.id "
            "WHERE a.status=? ORDER BY a.started_at DESC LIMIT ?",
            (status, limit),
        )
    return _query(
        "SELECT a.*, e.name AS equipment_name, e.model AS equipment_model "
        "FROM alarms a JOIN equipment e ON a.equipment_id=e.id "
        "ORDER BY a.started_at DESC LIMIT ?",
        (limit,),
    )


def get_alarm(alarm_id):
    return _query_one(
        "SELECT a.*, e.name AS equipment_name, e.model AS equipment_model "
        "FROM alarms a JOIN equipment e ON a.equipment_id=e.id WHERE a.id=?",
        (alarm_id,),
    )


def create_alarm(equipment_id, alarm_code, alarm_name, severity, message,
                 started_at=None, status="active"):
    return _execute(
        "INSERT INTO alarms (equipment_id, alarm_code, alarm_name, severity, "
        "message, started_at, status) VALUES (?,?,?,?,?,?,?)",
        (equipment_id, alarm_code, alarm_name, severity, message,
         started_at or _now(), status),
    )


# ---------- 运行参数 ----------
def insert_param(equipment_id, ts, name, value, unit=""):
    return _execute(
        "INSERT INTO param_points (equipment_id, ts, name, value, unit) "
        "VALUES (?,?,?,?,?)",
        (equipment_id, ts, name, value, unit),
    )


def get_params(equipment_id, start_ts, end_ts):
    return _query(
        "SELECT * FROM param_points WHERE equipment_id=? AND ts>=? AND ts<=? "
        "ORDER BY ts",
        (equipment_id, start_ts, end_ts),
    )


# ---------- 保养记录 ----------
def create_maintenance(equipment_id, date, type_, content, operator=""):
    return _execute(
        "INSERT INTO maintenance_records (equipment_id, date, type, content, operator) "
        "VALUES (?,?,?,?,?)",
        (equipment_id, date, type_, content, operator),
    )


def list_maintenance(equipment_id, limit=5):
    return _query(
        "SELECT * FROM maintenance_records WHERE equipment_id=? "
        "ORDER BY date DESC LIMIT ?",
        (equipment_id, limit),
    )


# ---------- 历史维修记录 ----------
def create_repair(equipment_id, date, alarm_code, symptom, cause, action,
                  result="", operator=""):
    return _execute(
        "INSERT INTO repair_records (equipment_id, date, alarm_code, symptom, cause, "
        "action, result, operator) VALUES (?,?,?,?,?,?,?,?)",
        (equipment_id, date, alarm_code, symptom, cause, action, result, operator),
    )


def list_repairs(equipment_id=None, limit=100):
    if equipment_id:
        return _query(
            "SELECT r.*, e.name AS equipment_name FROM repair_records r "
            "JOIN equipment e ON r.equipment_id=e.id "
            "WHERE r.equipment_id=? ORDER BY r.date DESC LIMIT ?",
            (equipment_id, limit),
        )
    return _query(
        "SELECT r.*, e.name AS equipment_name FROM repair_records r "
        "JOIN equipment e ON r.equipment_id=e.id ORDER BY r.date DESC LIMIT ?",
        (limit,),
    )


# ---------- 调查报告 ----------
def save_investigation(alarm_id, report, status="pending"):
    if isinstance(report, (dict, list)):
        report = json.dumps(report, ensure_ascii=False)
    return _execute(
        "INSERT INTO investigations (alarm_id, report, status, created_at) "
        "VALUES (?,?,?,?)",
        (alarm_id, report, status, _now()),
    )


def get_investigation(inv_id):
    return _query_one("SELECT * FROM investigations WHERE id=?", (inv_id,))


def get_investigation_by_alarm(alarm_id):
    return _query_one(
        "SELECT * FROM investigations WHERE alarm_id=? ORDER BY id DESC LIMIT 1",
        (alarm_id,),
    )


def update_investigation_status(inv_id, status):
    _execute("UPDATE investigations SET status=? WHERE id=?", (status, inv_id))


# ---------- 维修工单 ----------
def create_work_order(equipment_id, alarm_id, investigation_id, title,
                      description, hypothesis, plan, priority,
                      assignee=None, confirmed_by=None):
    return _execute(
        "INSERT INTO work_orders (equipment_id, alarm_id, investigation_id, "
        "title, description, hypothesis, plan, priority, status, assignee, "
        "created_at, confirmed_by) VALUES (?,?,?,?,?,?,?,?, 'open', ?,?,?)",
        (equipment_id, alarm_id, investigation_id, title, description,
         hypothesis, plan, priority, assignee, _now(), confirmed_by),
    )


def list_work_orders(limit=100):
    return _query(
        "SELECT w.*, e.name AS equipment_name FROM work_orders w "
        "JOIN equipment e ON w.equipment_id=e.id ORDER BY w.id DESC LIMIT ?",
        (limit,),
    )


def update_work_order_status(work_order_id, status):
    _execute("UPDATE work_orders SET status=? WHERE id=?", (status, work_order_id))
