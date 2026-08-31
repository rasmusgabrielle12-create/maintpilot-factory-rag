<div align="center">

# MaintPilot · 工业设备报警调查 Agent

**把报警、遥测、维修记录与受控知识库组织成可追溯的调查报告，\n+再通过人工确认、审批和独立验证闭环到维修工单。**

[![CI](https://github.com/rasmusgabrielle12-create/maintpilot-factory-rag/actions/workflows/ci.yml/badge.svg)](https://github.com/rasmusgabrielle12-create/maintpilot-factory-rag/actions/workflows/ci.yml)
![Python](https://img.shields.io/badge/Python-3.10%20%7C%203.11-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-0.128-009688?logo=fastapi&logoColor=white)
![Tests](https://img.shields.io/badge/tests-offline%20mock-4C1)
![RAG](https://img.shields.io/badge/RAG-Vector%20%2B%20BM25-6C5CE7)

[快速开始](#快速开始) · [核心设计](#核心设计) · [API](#核心-api) · [架构文档](docs/ARCHITECTURE.md) · [安全边界](SECURITY.md)

</div>

> [!IMPORTANT]
> 本项目是工业维修**决策支持**系统，不直接控制 PLC、变频器或执行器。模型给出的原因和步骤必须由具备资质的现场人员结合能量隔离、厂家手册和企业流程确认。

## 为什么做这个项目

传统报警页面只告诉工程师“发生了什么”，真正耗时的是回答：报警前后参数有什么变化、同型号手册怎么说、历史上是否发生过、先验证什么、哪些动作有安全风险、最后如何形成可审计的工单。

MaintPilot 将这些步骤实现为一条可运行的纵向业务链：

```text
报警接入 → 多源上下文聚合 → 设备级 RAG → 多 Agent 调查 → 确定性安全门禁
        → 工程师确认 → 工单审批 → 维修执行 → 独立验证 → 归档与案例沉淀
```

它刻意区分“模型擅长的理解与生成”和“代码必须控制的事实边界与流程规则”，避免把安全关键决策全部交给 Prompt。

## 项目亮点

- **证据优先诊断**：候选原因关联知识原文、参数趋势、历史维修、反对证据与验证缺口，不把模型措辞当成事实。
- **四维检索硬隔离**：按设备类型、型号、报警码和文档生效状态过滤，再以向量检索 + BM25 + RRF 融合排序。
- **多 Agent、确定性编排**：报警概览、候选原因、验证处置三个业务 Agent 独立配置；总控状态机固定顺序并执行引用、安全和数量门禁。
- **正确拒答与降级**：设备型号缺失、参数质量异常、知识不适用或模型超时时，停止自动诊断并转专业人员，而非生成“看起来合理”的维修建议。
- **人在回路的工单闭环**：工程师确认、主管审批、执行人与验证人分离、关闭归档、留痕更正和版本递增。
- **开发/生产配置分离**：无 API Key 自动使用 mock，可离线测试；真实模型通过后端环境变量注入，前端永不读取密钥。
- **可维护交付**：FastAPI 分层、统一错误、SSE 终态、Docker Compose、Makefile、双 Python 版本 CI、Dependabot 和 1,800+ 行测试代码。

## 核心设计

```mermaid
flowchart TB
    UI[工程师 / 主管工作台] --> API[FastAPI + SSE]
    API --> C[Context Collector]
    C --> DB[(设备 · 报警 · 遥测 · 工单 · 审计)]
    C --> R[Hybrid RAG]
    R --> F[设备/型号/报警/状态硬过滤]
    F --> K[(44 份受控知识文档)]
    C --> O[Deterministic Orchestrator]
    O --> A1[报警概览 Agent]
    O --> A2[候选原因 Agent]
    O --> A3[验证与处置 Agent]
    A1 & A2 & A3 --> G[引用校验 · 危险动作过滤 · 超时降级]
    G --> H[人工确认 / 审批 / 独立验证]
    H --> DB
```

更完整的时序、分层职责、状态机和工程决策见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。多模型配置与安全门禁见 [docs/多Agent编排与配置说明.md](docs/多Agent编排与配置说明.md)。

## 快速开始

### 方式一：本地开发

要求 Python 3.10/3.11、Node.js 20+。首次知识入库会下载 `BAAI/bge-small-zh-v1.5`；没有 LLM Key 也能使用完整 mock 流程。

```bash
git clone https://github.com/rasmusgabrielle12-create/maintpilot-factory-rag.git
cd maintpilot-factory-rag

python3 -m venv .venv
source .venv/bin/activate
make install
cp .env.example .env
make seed
make ingest
```

分别启动两个服务：

```bash
make run-api   # http://127.0.0.1:8000，API 文档 /docs
make run-web   # http://127.0.0.1:3000，用户工作台
```

### 方式二：Docker Compose

```bash
docker compose build
docker compose run --rm backend python -m app.services.seed
docker compose run --rm backend python -m app.services.ingest --docs /app/knowledge
docker compose up -d
```

打开用户工作台 `http://localhost:3000`，后端管理入口与 OpenAPI 分别为 `http://localhost:8000`、`http://localhost:8000/docs`。

## 体验完整业务链

1. 在“报警调查”选择现有报警，或点击“模拟新报警”。
2. 启动 AI 调查，通过 SSE 查看信息收集、检索和三个 Agent 的进度。
3. 检查已确认事实、候选原因、逐项证据、反对证据、验证步骤与临时措施。
4. 工程师补充现场结论，创建维修工单草稿。
5. 提交主管审批，记录执行过程与维修后参数。
6. 由不同人员完成验证并关闭；在历史存档查看完整证据链和留痕更正。

演示身份用于本地验收：维修工程师可调查和执行，设备主管可审批和验证，专家处理降级任务。生产环境应接入企业统一身份认证。

## 测试与质量检查

```bash
make test    # 后端离线测试；强制 mock，不调用真实模型
make check   # 后端测试 + 前端 JavaScript 语法检查
```

测试覆盖 API 正常/异常路径、SSE 终态、状态机、事务回滚、跨设备检索隔离、知识目录、模型输出解析、安全门禁、降级策略、归档与留痕更正。GitHub Actions 在 Python 3.10/3.11 与 Node.js 22 上重复验证。

## 核心 API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET/POST` | `/api/v1/alarms` | 查询 / 接入报警，并校验设备支持的报警码 |
| `POST` | `/api/v1/alarms/simulate` | 生成可复现的演示报警与遥测 |
| `POST` | `/api/v1/alarms/{id}/investigate` | SSE 流式执行报警调查 |
| `POST` | `/api/v1/investigations/{id}/confirm` | 人工确认并事务性创建工单 |
| `PATCH` | `/api/v1/work-orders/{id}` | 编辑工单草稿 |
| `POST` | `/api/v1/work-orders/{id}/submit` | 提交主管审批 |
| `POST` | `/api/v1/work-orders/{id}/approve` | 批准、退回或转专业人员 |
| `POST` | `/api/v1/work-orders/{id}/complete` | 独立验证、关闭并原子归档 |
| `GET` | `/api/v1/archives` | 多条件检索历史处置记录 |
| `POST` | `/api/v1/archives/{alarm_id}/correct` | 不覆盖历史的留痕更正 |
| `POST` | `/api/v1/knowledge/ingest` | 重建知识索引 |
| `GET` | `/healthz` | 健康与 mock 模式状态 |

统一错误格式：`{"error": {"code": "...", "message": "..."}}`。完整交互契约可在服务启动后查看 `/docs`。

## 知识库与真实性边界

仓库提供四类设备、44 份结构化 Markdown 知识文档，覆盖变频器、液压站、主传动电机和空压机。它们用于演示设备级隔离、FMEA、报警处置卡、测量试验、维修 SOP 与验收标准。

文档明确区分官方来源摘要、企业待补资料和模拟案例，不编造唯一订货号、端子号、保护阈值、扭矩或备件号。部署到真实工厂前，必须替换为已审核的厂家文件、现场图纸、参数基线与历史案例。详见 [四设备独立知识库建设报告](docs/四设备独立知识库建设报告.md)。

## 配置

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `LLM_MODE` | `auto` | `auto` / `mock` / `real` |
| `LLM_API_KEY` | 空 | 仅后端读取；为空时自动 mock |
| `LLM_BASE_URL` | DeepSeek | 可替换为 OpenAI 兼容网关或本地 vLLM |
| `AGENT_MODE` | `multi` | 多 Agent 或单 Agent 兼容模式 |
| `TELEMETRY_MODE` | `mock` | 模拟遥测与真实数据接入解耦 |
| `EMBED_MODEL` | `BAAI/bge-small-zh-v1.5` | 支持 HuggingFace ID 或本地目录 |
| `TOP_K` / `CANDIDATES` | `12` / `48` | 最终知识数 / 融合排序候选数 |
| `INVESTIGATION_TIMEOUT_SECONDS` | `200` | 整条调查硬超时 |

所有配置项和注释见 [.env.example](.env.example)。三个业务 Agent 还可以在 `config/agent_orchestration.json` 中独立配置模型与 Prompt。

## 目录结构

```text
maintpilot-factory-rag/
├── backend/app/
│   ├── api/                 # FastAPI 路由与依赖
│   ├── core/                # 配置、状态常量、统一错误
│   ├── models/              # SQLAlchemy 业务模型
│   ├── schemas/             # Pydantic I/O 契约
│   └── services/            # 聚合、RAG、Agent、工单、归档
├── backend/tests/           # 离线自动化测试
├── frontend/public/         # 无框架用户工作台
├── config/                  # 多 Agent 编排配置
├── data/docs/equipment_kb/  # 经过边界标注的示例知识资产
├── docs/                    # PRD、架构与技术决策
├── docker/                  # 前后端镜像定义
├── .github/                 # CI 与依赖更新
├── docker-compose.yml
└── Makefile
```

根目录的 `agent/`、`db/`、`rag/` 与 `app.py` 是早期 Streamlit 探索原型，保留用于展示从验证想法到 FastAPI 分层实现的演进过程；当前维护入口统一在 `backend/`。

## 路线图

- [ ] 企业 OIDC/SSO、细粒度 RBAC 与多工厂租户隔离
- [ ] PostgreSQL + Alembic 版本化迁移
- [ ] SCADA/IoT 报警消费与 EAM/CMMS 工单适配器
- [ ] 知识审批、版本冲突、签名与回滚工作流
- [ ] 引用正确率、拒答准确率、安全拦截率的离线评测集
- [ ] OpenTelemetry 链路、结构化日志与运行成本看板

## 安全与贡献

提交代码前请阅读 [CONTRIBUTING.md](CONTRIBUTING.md)。安全问题请遵循 [SECURITY.md](SECURITY.md)，不要在公开 Issue 中提交真实密钥、现场数据或客户资料。

---

如果这个项目对你的工业 AI / RAG 工程实践有帮助，欢迎 Star 或提交 Issue。项目仍处于可演示原型阶段，欢迎围绕真实数据接入、检索评测与安全门禁继续完善。
