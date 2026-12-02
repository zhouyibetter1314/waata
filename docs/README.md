# WAATA 项目文档

## 产品与实现

| 文档 | 内容 |
| --- | --- |
| [项目愿景](01-project-vision.md) | 使用者、目标与版本范围 |
| [软件需求](02-requirements.md) | FR、NFR 与对应验收项 |
| [系统架构](03-architecture.md) | 模块边界、任务生命周期与数据流 |
| [设计决策 ADR 0001](adr/0001-package-boundary.md) | 独立 Python 包的依赖方向 |
| [开放问题](05-open-questions.md) | 待决事项与环境验证 |
| [C1–C6 跨模块契约](../contracts/README.md) | 公开接口、数据模型、事件和离线样例 |

## 开发、部署与验收

| 文档 | 内容 |
| --- | --- |
| [FastAPI 与 Worker](../apps/api/README.md) | 本地启动、目标授权、运行与证据配置 |
| [Vue](../apps/web/README.md) | 页面、同源 API、前端检查和部署 |
| [waata Python 包](../packages/waata/README.md) | 独立调用、适配器和验证 |
| [数据库迁移](../migrations/README.md) | PostgreSQL、迁移顺序和升级验证 |
| [本地验收](04-acceptance.md) · [场景手册](../examples/README.md) | AC-01 至 AC-07、自行部署的目标及场景准备 |
| [中期归档](archive/midterm/README.md) | 4gaBoards、Discourse 的历史结果与证据 |
| [团队协作](../CONTRIBUTING.md) | 提交、检查和代码注释规范 |
