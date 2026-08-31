# MaintPilot 架构与工程决策

本文记录当前可运行实现，而不是尚未落地的目标架构。系统定位为工业报警调查与处置的决策支持层，不进入设备实时控制回路。

## 1. 系统上下文

```mermaid
flowchart LR
    PLC[PLC / SCADA / IoT\n当前为可替换 Mock] --> API[FastAPI API]
    Engineer[维修工程师] --> Portal[用户工作台]
    Supervisor[设备主管] --> Portal
    Portal --> API
    API --> Collect[上下文聚合]
    Collect --> SQL[(SQLite\n设备·报警·工单·审计)]
    Collect --> RAG[混合检索\n向量 + BM25 + RRF]
    RAG --> KB[(受控设备知识库)]
    Collect --> Agents[多 Agent 诊断]
    Agents --> Guardrails[确定性门禁]
    Guardrails --> Portal
    Portal --> Human[人工确认 / 审批 / 独立验证]
    Human --> API
```

## 2. 报警调查时序

```mermaid
sequenceDiagram
    actor E as 维修工程师
    participant API as FastAPI
    participant C as Context Collector
    participant R as RAG Retriever
    participant O as Deterministic Orchestrator
    participant A as 3 Business Agents
    participant DB as SQLite

    E->>API: POST /alarms/{id}/investigate
    API->>C: 加载设备、报警、参数、保养、维修
    C->>R: 按设备类型 + 型号 + 报警码检索
    R-->>C: 带来源的知识块
    C->>O: 结构化上下文
    O->>A: 概览 → 原因 → 验证与处置
    A-->>O: JSON 结果 + 引用编号
    O->>O: 引用、安全、数量、超时门禁
    O-->>API: SSE progress / done / error
    API->>DB: 保存调查报告
    API-->>E: 带证据的候选原因
    E->>API: 人工确认并创建工单
    API->>DB: 同一事务写入确认与工单
```

## 3. 分层职责

| 层 | 关键目录 | 责任 | 不负责 |
| --- | --- | --- | --- |
| 接口层 | `backend/app/api` | HTTP 契约、SSE、权限入口、错误映射 | 推理与持久化细节 |
| 业务层 | `backend/app/services` | 聚合、诊断、工单、归档、模拟器 | 前端呈现 |
| 确定性门禁 | `services/diagnose.py` | 编排顺序、引用校验、危险动作过滤、降级 | 生成未经证据支持的事实 |
| 检索层 | `services/rag` | 分块、向量/BM25、融合排序、硬过滤 | 跨型号补齐知识 |
| 数据层 | `models` + `db.py` | 业务实体、事务与审计记录 | 直接控制设备 |
| 展示层 | `frontend/public` | 双角色工作台、状态流转、SSE 展示 | 保存服务端密钥 |

## 4. 关键工程决策

### 模型与流程解耦

三个业务 Agent 可以独立配置兼容 OpenAI 的模型、Base URL、温度和密钥环境变量。总控使用确定性状态机，避免再用一个模型决定安全关键执行顺序。未配置密钥时系统自动使用可重复的 mock 输出，便于离线开发和 CI。

### 证据优先的 RAG

检索先按设备类型、完整型号、报警码和文档状态硬过滤，再进行向量与 BM25 融合排序。模型只能引用本次检索结果中的编号；无适用知识或遥测质量不合格时走显式降级/拒答。

### 人在回路

候选原因不是最终根因。系统要求工程师确认现场证据后才能生成工单，并通过“执行人与验证人分离”、主管审批、关闭归档和留痕更正形成完整审计链。

### 运行数据与知识资产分离

受控 Markdown 知识资产进入 Git；SQLite、向量索引、模型权重和现场数据属于可重建或敏感运行时状态，不进入版本库。该边界也使容器镜像和 CI 更可控。

## 5. 状态与失败策略

```mermaid
stateDiagram-v2
    [*] --> 报警活动
    报警活动 --> 调查中: 启动调查
    调查中 --> 待人工确认: 门禁通过
    调查中 --> 专业人员接管: 数据缺失 / 超时 / 门禁失败
    待人工确认 --> 工单草稿: 工程师确认
    工单草稿 --> 待审批: 提交
    待审批 --> 执行中: 主管批准
    执行中 --> 待验证: 完成维修
    待验证 --> 已归档: 独立验证通过
    待验证 --> 执行中: 验证不通过
    已归档 --> 已归档: 留痕更正 + 版本递增
```

所有模型调用有单次超时和整条调查超时。SSE 必须以 `done` 或结构化 `error` 结束；失败时不展示半成品，也不把内部异常或密钥回传给前端。

## 6. 演进方向

- 用企业 OIDC/SSO 与细粒度 RBAC 替换演示身份；
- 用 PostgreSQL + Alembic 替换启动时建表；
- 对接 SCADA/IoT 与 EAM/CMMS，增加幂等消费和消息重放；
- 建立离线评测集，持续跟踪引用正确率、拒答准确率和危险建议拦截率；
- 对知识入库增加审批、版本冲突检测、来源签名与回滚能力。
