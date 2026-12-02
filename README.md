# WAATA

WAATA（Web App Auto Test App）在授权环境中执行 Web 功能测试。通过网页提交目标 URL、自然语言测试目标和预期行为，查看实时进度、结构化断言与证据。独立的 `waata` Python 包使用 OpenAI 兼容模型规划用例，通过 Playwright 执行受控浏览器动作并验证结果。

## 快速开始

1. 准备 Python 3.12+、uv、Node.js 22.12+、npm 和 Docker。安装锁定依赖及 Chromium，启动 PostgreSQL 17 并应用迁移。[数据库与依赖](apps/api/README.md#准备数据库和依赖)
2. 自行部署或选择已有的授权测试站点。在 WAATA 配置模型服务、目标授权和所需凭据，然后启动 FastAPI、Worker 和 Vue。[平台配置与启动](apps/api/README.md#本地启动与目标配置)
3. 打开 [新建任务](http://127.0.0.1:5173/runs/new)，填写测试地址并提交场景。运行结束后复核状态、判定和证据。[验收步骤](docs/04-acceptance.md)

## 项目导航

| 内容 | 入口 |
| --- | --- |
| 需求、架构、验收和设计决策 | [项目文档](docs/README.md) |
| HTTP、Python、浏览器工具、SSE、证据和持久化 | [跨模块契约](contracts/README.md) |
| 模块开发与调用 | [Vue](apps/web/README.md) · [FastAPI 与 Worker](apps/api/README.md) · [waata Python 包](packages/waata/README.md) |
| 手工测试场景与平台依赖 | [场景手册](examples/README.md) · [数据库与依赖](apps/api/README.md#准备数据库和依赖) |
| 开发检查、代码注释和评审 | [团队协作](CONTRIBUTING.md) · [仓库约定](AGENTS.md) |
