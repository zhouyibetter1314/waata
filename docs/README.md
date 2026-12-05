# WAATA 项目概览

WAATA 在授权站点执行 Web 功能测试。用户提供目标 URL、自然语言目标和预期行为。系统生成用例，驱动 Chromium 操作页面，用确定性检查判断结果，并保存报告与证据。

## 三个模块如何协作

```mermaid
flowchart LR
    Web["前端 · Vue"] <-->|"HTTP JSON、SSE、证据文件"| API["后端 · FastAPI"]
    API <-->|"任务、事件、报告"| DB[("PostgreSQL")]
    Worker["后端 · Worker"] <-->|"领取、续租、写入结果"| DB
    Worker <-->|"TestRequest、TestEvent、TestResult"| Engine["waata Python 包"]
    Engine --> Model["OpenAI 兼容模型"]
    Engine --> Browser["Playwright / Chromium"]
```

1. 前端提交目标、目标描述、预期行为和可选配置。API 校验授权，保存排队任务并返回 `run_id`。
2. Worker 从 PostgreSQL 领取任务，将请求转换为 `TestRequest`，调用 `TestEngine.run()`。引擎生成计划，为每个用例创建独立浏览器会话，执行动作并检查结果。
3. 引擎回调 `TestEvent`，Worker 校验、编号并保存。前端通过 SSE 读取进度，结束后按 `run_id` 查询报告，用 `artifact_id` 获取证据。API 和 Worker 共用证据目录。

[字段、接口及示例](../contracts/README.md)

## 模块内部构成

| 模块 | 主要目录与职责 | 内部交换的数据 |
| --- | --- | --- |
| [前端](../apps/web/README.md) | `features/catalog` 管理场景，`features/test-runs` 处理提交、列表、详情和时间线，`api` 封装 HTTP 请求 | 场景库在浏览器保存应用和场景，提交时生成 `CreateRunRequest`。列表、详情和时间线使用 API 响应及 SSE 事件 |
| [后端](../apps/api/README.md) | `api` 和 `schemas` 校验请求，`services` 生成公开视图，`workers` 调度执行，`repositories` 和 `infrastructure` 管理持久化 | API 和 Worker 以 PostgreSQL 记录交换任务、租约、事件和报告。证据内容保存在共享目录，数据库保存引用 |
| [waata Python 包](../packages/waata/README.md) | `orchestrator` 负责计划、执行和判定，`core` 管理模型消息和工具分发，`llm` 与 `browser` 实现适配器，`artifacts` 与 `observability` 定义注入接口 | 计划使用 `CasePlan` 与检查点，模型和运行时交换 `ChatMessage`、`ToolCall`、`ToolResult`。引擎输出事件、报告和证据引用 |

前端经 FastAPI 使用平台，Worker 通过公共 Python 接口调用 `waata`（ADR 0001）。Python 包可独立调用，排队、认证和持久化由平台负责。通用 Agent runtime 依赖模型和工具接口，测试编排及具体适配器由上层组装。

## 验收要点

使用自行部署或已有的授权站点、专用账号和可重置数据。记录项目修订、站点版本、模型、运行配置、`run_id` 和实际判定。[本地启动](../apps/api/README.md#本地启动与目标配置) · [标准测试集](../benchmarks/README.md)

| 验收 | 检查内容 |
| --- | --- |
| AC-01 · 提交与规划（FR-001、FR-002） | 提交有效任务应返回 `202` 和 `run_id`。核对计划事件和用例检查点 |
| AC-02 · 受控执行（FR-003、NFR-004） | 核对实际动作和页面观察，验证不同用例的浏览器会话隔离 |
| AC-03 · 判定（FR-004） | 核对断言的预期值、实际值及证据。用 `status` 判断流程结果，用 `verdict` 判断业务结果 |
| AC-04 · 报告与证据（FR-005、FR-007、NFR-002） | 按 Run ID 查到报告，验证断言引用同一用例的观察，并按策略读取截图 |
| AC-05 · 平台端到端（FR-006、FR-007、NFR-001） | 验证分页、场景批量提交、SSE 补读、取消、终态删除以及重启后历史可读 |
| AC-06 · 错误和资源（NFR-001、NFR-004、NFR-006） | 验证目标与动作授权、脱敏、预算、超时和租约到期后的资源清理 |
| AC-07 · 独立调用（NFR-003、NFR-005） | 直接调用 `TestEngine`，重置夹具后复跑，核对有效配置和证据 |
