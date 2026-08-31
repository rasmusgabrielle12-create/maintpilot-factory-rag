# Contributing

感谢你改进 MaintPilot。这个仓库优先接受可复现、带测试且不削弱安全门禁的变更。

## 本地开发

```bash
python3 -m venv .venv
source .venv/bin/activate
make install
cp .env.example .env
make seed
make ingest
make check
```

测试默认强制使用 mock LLM 和 mock telemetry，不会读取本地真实密钥，也不会产生模型费用。

## 提交约定

- 一个提交解决一个清晰问题，推荐使用 `feat:`、`fix:`、`docs:`、`test:`、`chore:` 前缀。
- 行为变更需要补充或更新测试；接口变更需要同步 README 与相关架构文档。
- 不提交 `.env`、数据库、向量索引、模型权重、客户资料或未经脱敏的现场数据。
- 诊断逻辑不得绕过设备/型号硬过滤、证据引用校验、危险动作过滤和人工确认门禁。

## Pull Request 检查清单

- [ ] `make check` 通过
- [ ] 新增配置已同步到 `.env.example`
- [ ] 没有密钥、个人信息或客户数据
- [ ] 风险、降级路径和兼容性已在 PR 中说明
