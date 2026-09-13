# MaintPilot · 3D 工厂设备监控与维修闭环

[![CI](https://github.com/rasmusgabrielle12-create/maintpilot-factory-rag/actions/workflows/ci.yml/badge.svg)](https://github.com/rasmusgabrielle12-create/maintpilot-factory-rag/actions/workflows/ci.yml)

在一个可交互的 3D 工厂场景里，查看设备、定位报警、核查运行数据，并完成从维修工单到复测验收的演示。

**当前版本使用本地模拟数据和规则辅助调查，没有接入真实 PLC、模型 API 或 RAG。** 页面中的 AI 调查入口用于演示辅助调查流程，不代表调用了大模型，也不是可直接用于生产的数字孪生系统。

![3D 工厂现场与测点数据](docs/images/factory-scene.png)

## 当前版本

本仓库默认分支已由旧版 `factory-rag` 替换为独立 3D 演示版，后续以此版本为主。仓库地址保持不变；旧版代码仍保留在 Git 历史中，替换前提交为 [`b2ac82b`](https://github.com/rasmusgabrielle12-create/maintpilot-factory-rag/tree/b2ac82b)。这是版本替换，不是将旧版后端或多 Agent 能力合并到 3D 页面。

## 可以演示什么

- **3D 工厂现场**：水泵、电机、变频控制柜、PLC 柜、空压机、水箱、换热器及气动调节阀，包含动力、水路、仪表气与控制连接。
- **原位查看设备**：旋转、缩放、点击设备，展开内部结构、选择零件、查看用途，不切换到另一个场景。
- **14 类报警与叠加场景**：模拟轴承温升、振动、电流、供气压力、泄漏、液位、换热异常和通信问题，分别显示报警位置及处理状态。
- **规则辅助调查**：展示有效读数、可能原因、需确认事项及处置建议；无效数据不作为诊断依据。
- **维修闭环**：工程师确认生成工单 → 接单 → 填写实际原因与维修记录 → 模拟复测 → 主管验收 → 历史查询。
- **误报与观察**：支持主管复核、继续观察、驳回、测点／通信校验与规则核查；保留原始报警及历次记录。
- **按测点管理数据质量**：传感器误报只限制所选测点，通信问题按模拟通道处理，其他有效读数继续显示。工单完成不会自动恢复信号。

![工单维修记录与操作区](docs/images/work-order.png)

## 快速启动

需要 Python 3、支持 WebGL 的桌面浏览器，以及用于加载 Three.js CDN 的网络连接。运行页面不需要安装 npm 依赖、数据库或 API Key。

```bash
git clone https://github.com/rasmusgabrielle12-create/maintpilot-factory-rag.git
cd maintpilot-factory-rag
python3 -m http.server 4176 --bind 127.0.0.1
```

打开 **http://127.0.0.1:4176/**。使用前台命令时保持终端运行；Windows 可将 `python3` 换成 `py`。

### macOS 后台启动

双击 `start-demo.command`，或执行 `./start-demo.command`。脚本将本仓库的公开资源复制至 `~/Library/Caches/MaintPilot-twin-demo/site`，通过当前登录会话的 `launchctl` 服务运行，不依赖临时终端。仅监听本机地址，不会上传浏览器里的工单。

- 更新代码、注销或重启电脑后，重新运行脚本；未设置开机自启。
- 日志：`~/Library/Caches/MaintPilot-twin-demo/server.log` 和 `error.log`。
- 停止：`launchctl remove local.maintpilot.twin-demo`。
- 如使用前台启动，先停止后台服务，避免占用同一端口。

## 演示步骤

1. 选择一个报警场景，或通过“追加报警”叠加多个故障。
2. 点击报警卡／设备，查看对应读数和模拟趋势，点击“AI 调查（模拟）”。
3. 以工程师身份选择生成维修工单、确认为误报或继续观察。身份切换位于“演示控制”，不是实际登录认证。
4. 工单接单后填写维修记录，单独在演示控制中恢复对应模拟信号，再提交维修并复测。
5. 连续模拟复测 10 秒通过后，切换主管身份验收；历史工单与报警处置记录可独立查询。

误报结案不更改原始信号、保护阈值或设备读数。传感器和通信问题仍需记录校验，规则核查仅记录依据与建议，不下发任何规则。

## 技术与文件

纯 HTML / CSS / JavaScript，Three.js `0.152.2` 从 jsDelivr 加载。数据由浏览器内场景规则生成，约每 3 秒更新页面读数与模拟趋势。趋势不是实际采集历史，3D 流动效果也不是物理仿真。

| 文件 | 用途 |
| --- | --- |
| `index.html`、`styles.css` | 固定视口、内部滚动与工单弹窗 |
| `app.js` | 场景、模拟信号、设备交互与工单联动 |
| `equipment-models.js`、`equipment-internals.js`、`factory-finish.js` | 典型设备结构、内部展开与现场细节 |
| `demo-domain.js` | 演示阈值、复测规则与角色限制 |
| `alarm-disposition.js`、`disposition-ui.js` | 误报、观察、复核和处置记录 |
| `point-quality.js` | 测点／通道质量与后续校验 |
| `start-demo.command` | macOS 本地后台启动与资源同步 |

## 测试

使用 Node.js 22 或更新版本，无需安装依赖即可运行 122 项本地逻辑与 UI 处理器测试：

```bash
npm run check
npm test
```

可选浏览器回归测试（先启动本仓库页面服务）：

```bash
npm install --no-save --package-lock=false playwright
npx playwright install chromium
npm run test:browser
```

浏览器测试使用独立浏览器和 `?test=<名称>` 存储空间，验证测点、趋势、误报校验、刷新保留与多种窗口尺寸下的按钮可见性；生成截图在忽略提交的 `artifacts/` 中。测试不会操作正常浏览器会话的工单。GitHub Actions 执行语法检查和无需联网的逻辑测试。

## 数据与使用边界

- 报警、工单及处置记录保存在当前浏览器的 localStorage；代码仓库不包含用户本地工单数据库。更换浏览器、访问地址或清理网站数据可能看不到原记录。
- 默认包含明确标注的示例历史工单；未接入服务端、多用户同步、真实身份认证或防篡改审计。
- 设备为程序生成的典型结构，并非依据 OEM 图纸精确复刻，不用于接线、施工、故障定论或检修作业。
- 所有阈值、复测时长及风险等级仅供演示；真实设备操作须遵循厂家资料、现场规程与合格人员审批。
- 不上传密钥、真实现场数据、设备序列号或客户资料。旧版的后端、知识库和模型配置不属于当前运行版本。
