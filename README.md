# WAATA

WAATA（Web App Auto Test App）在授权环境中执行 Web 功能测试。通过网页提交目标 URL、自然语言测试目标和预期行为，查看实时进度、结构化断言与证据。独立的 `waata` Python 包使用 OpenAI 兼容模型规划用例，通过 Playwright 执行受控浏览器动作并验证结果。

## 快速开始

1. 准备 Python 3.12+、uv、Node.js 22.12+、npm 和 Docker。安装锁定依赖及 Chromium，启动 PostgreSQL 17 并应用迁移。[数据库与依赖](apps/api/README.md#准备数据库和依赖)
2. 自行部署或选择已有的授权测试站点。在 WAATA 配置模型服务、目标授权和所需凭据，然后启动 FastAPI、Worker 和 Vue。[平台配置与启动](apps/api/README.md#本地启动与目标配置)
3. 打开 [新建任务](http://127.0.0.1:5173/runs/new)，填写测试地址并提交场景。运行结束后复核状态、判定和证据。[验收步骤](docs/README.md#验收要点)

## 项目导航

| 内容 | 入口 |
| --- | --- |
| 三大模块的职责、调用流程和验收 | [项目概览](docs/README.md) |
| 模块间及模块内部的数据格式 | [数据接口](contracts/README.md) |
| 模块开发与调用 | [Vue](apps/web/README.md) · [FastAPI 与 Worker](apps/api/README.md) · [waata Python 包](packages/waata/README.md) |
| 标准测试集与平台依赖 | [标准测试集准则](benchmarks/README.md) · [数据库与依赖](apps/api/README.md#准备数据库和依赖) |
| 开发检查、代码注释和评审 | [团队协作](CONTRIBUTING.md) · [仓库约定](AGENTS.md) |
