"""SQLite 数据库：建表与连接。"""
import sqlite3

import config

SCHEMA = """
CREATE TABLE IF NOT EXISTS equipment (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    code         TEXT UNIQUE NOT NULL,
    name         TEXT NOT NULL,
    model        TEXT,
    manufacturer TEXT,
    location     TEXT,
    spec         TEXT,
    created_at   TEXT
);

CREATE TABLE IF NOT EXISTS alarms (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    equipment_id INTEGER NOT NULL REFERENCES equipment(id),
    alarm_code   TEXT NOT NULL,
    alarm_name   TEXT,
    severity     TEXT,
    message      TEXT,
    started_at   TEXT NOT NULL,
    cleared_at   TEXT,
    status       TEXT DEFAULT 'active'
);

CREATE TABLE IF NOT EXISTS param_points (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    equipment_id INTEGER NOT NULL REFERENCES equipment(id),
    ts           TEXT NOT NULL,
    name         TEXT NOT NULL,
    value        REAL,
    unit         TEXT
);
CREATE INDEX IF NOT EXISTS idx_params_eq_ts ON param_points(equipment_id, ts);

CREATE TABLE IF NOT EXISTS maintenance_records (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    equipment_id INTEGER NOT NULL REFERENCES equipment(id),
    date         TEXT,
    type         TEXT,
    content      TEXT,
    operator     TEXT
);

CREATE TABLE IF NOT EXISTS repair_records (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    equipment_id INTEGER NOT NULL REFERENCES equipment(id),
    date         TEXT,
    alarm_code   TEXT,
    symptom      TEXT,
    cause        TEXT,
    action       TEXT,
    result       TEXT,
    operator     TEXT
);

CREATE TABLE IF NOT EXISTS investigations (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    alarm_id     INTEGER NOT NULL REFERENCES alarms(id),
    report       TEXT,
    status       TEXT DEFAULT 'pending',
    created_at   TEXT
);

CREATE TABLE IF NOT EXISTS work_orders (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    equipment_id     INTEGER NOT NULL REFERENCES equipment(id),
    alarm_id         INTEGER REFERENCES alarms(id),
    investigation_id INTEGER REFERENCES investigations(id),
    title            TEXT NOT NULL,
    description      TEXT,
    hypothesis       TEXT,
    plan             TEXT,
    priority         TEXT,
    status           TEXT DEFAULT 'open',
    assignee         TEXT,
    created_at       TEXT,
    confirmed_by     TEXT
);
"""


def get_conn():
    conn = sqlite3.connect(str(config.DB_PATH))
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    config.DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = get_conn()
    try:
        conn.executescript(SCHEMA)
        conn.commit()
    finally:
        conn.close()
