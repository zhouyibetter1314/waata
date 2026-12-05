# WAATA 数据接口

[系统概览](../docs/README.md)描述三大模块的职责与调用顺序。本文用简化结构说明数据怎样传递，完整字段、类型和可空性以生成的 [OpenAPI](http/openapi.json) 和各边界的源模型为准。

代码中的 C1–C6 依次对应 HTTP、Python API、浏览器工具、运行事件、证据和持久化。

## 前端与后端

HTTP 路径均以 `/api/v1` 开头。JSON 使用 `snake_case` 和 UTC 时间。运行和证据按创建者鉴权。系统以 `run_id` 串起任务、事件、报告及证据。

| 接口 | 输入与输出 |
| --- | --- |
| `POST /test-runs` | 接收 `target_url`、`goal`、`expected_behavior` 和可选 `credential_ref`、`options`。返回 `202 {run_id, status, created_at}` |
| `GET /test-runs` | 接收 `page`、`page_size`，返回 `{items, page, page_size, total}` |
| `GET /test-runs/{run_id}` | 返回运行摘要及 `progress`、`summary`、`error`、`cancellation_requested` 和预期行为 |
| `GET /test-runs/{run_id}/events` | 返回 SSE 事件流。终态已读完返回 `204` |
| `GET /test-runs/{run_id}/report` | 返回最终或部分 `RunReport`。未结束或无报告时返回 `409` |
| `POST /test-runs/{run_id}/cancel` | 排队任务立即取消并返回 `200`，运行中返回 `202` 等待执行清理。响应包含 `run_id`、`status`、`cancellation_requested` |
| `DELETE /test-runs/{run_id}` | 删除已结束任务，返回 `204`。之后资源查询返回 `404`，证据文件可在后台清理 |
| `GET /artifacts/{artifact_id}` | 返回证据字节和 MIME 类型。已授权但过期的证据返回 `410` |

`options` 中的 `headless` 默认 `true`，由 Worker 消费。`max_steps_per_case` 是可选正整数，省略时采用服务端值，HTTP 显式传 `null` 时返回 `422`。`credential_ref` 指向授权的凭据集合。任务 URL、正文、报告和事件使用引用或脱敏内容。

列表项包含 `run_id`、`target_url`、`goal`、`status`、`verdict` 和创建、开始、结束时间。详情的 `progress` 包含 `total_cases` 与 `completed_cases`。`summary` 按用例判定计数。

HTTP 错误格式为 `{error: {code, message, request_id}}`，响应头 `X-Request-ID` 可用于查找日志。运行错误在详情、事件和报告中用 `{code, message}` 表达。[HTTP 源模型](../apps/api/src/waata_api/schemas/test_runs.py) · [请求示例](http/examples/4gaboards-create-run.json) · [报告示例](http/examples/4gaboards-report.json)

### 运行事件

引擎的 `TestEvent` 由 `schema_version: 1`、`event_id`、`run_id`、`type`、`timestamp`、可空的 `case_id` 和 `step_id` 以及 `payload` 组成。Worker 保存时为同一 Run 添加从 1 开始的连续 `sequence`。

| 事件 | `payload` |
| --- | --- |
| `plan.created`、`case.started`、`agent.step.started` | 分别包含 `total_cases`、`name`、可空的 `summary` |
| `tool.called`、`tool.completed` | 以 `tool_call_id` 配对，含 `tool`。完成事件另带 `success`、`duration_ms`、`error_code`、`evidence_ids` 和可选 `detail` |
| `case.verified` | 用例 `verdict` |
| `run.started`、`report.generated` | 平台事件，分别使用空对象与 `{artifact_id: null}` |
| `run.completed`、`run.failed`、`run.cancelled` | 平台终态事件，包含 `status`、`verdict`、`error`。如有报告，`report.generated` 紧邻在前 |

SSE 将 `sequence` 写入 `id:`、事件类型写入 `event:`、完整对象写入 `data:`。优先使用 `Last-Event-ID`，也可通过 `after` 从最后已应用的序号补读。服务端发送游标之后的已提交事件。Vue 按 Run ID 和序号去重并补齐缺口。[SSE 示例](events/examples/4gaboards-events.sse) · [前端信封](../apps/web/src/api/types.ts)

## 后端与 waata Python 包

Worker 将目标地址、目标描述、预期行为、凭据集合引用和步骤限制组装为 `TestRequest`，注入模型、浏览器会话适配器和证据存储，再调用 `await engine.run(request, run_id=..., on_event=...)`。独立调用时，`options.max_steps_per_case=None` 继承引擎配置。引擎依次等待事件回调，执行结束返回 `TestResult`，技术故障抛出可带 `partial_result` 的 `WAATAError`。[请求与结果模型](../packages/waata/src/waata/orchestrator/models.py) · [引擎配置](../packages/waata/src/waata/orchestrator/config.py) · [请求示例](waata/examples/4gaboards-test-request.json) · [结果示例](waata/examples/4gaboards-test-result.json)

| 数据 | 结构 |
| --- | --- |
| `TestResult` | `{run_id, status, verdict, error, execution, cases, artifacts}`。`execution` 记录脱敏 URL 和生效的步骤、动作、用例及时间限制 |
| 用例与步骤 | 用例记录 `case_id`、名称、前置条件、预期、判定、步骤和断言。步骤通过 `step_id` 关联工具调用，工具摘要保存耗时、错误和证据 ID |
| 断言 | 含 `assertion_id`、`expected`、`actual`、`passed` 和 `evidence_ids`。`passed=null` 表示证据不足以得出该断言的结果 |

`status` 表示生命周期，取值为 `queued`、`running`、`succeeded`、`errored`、`cancelled`。总体 `verdict` 在 `succeeded` 时按 `failed > blocked > inconclusive > passed` 聚合，空计划为 `inconclusive`。例如 `succeeded + failed` 表示执行完成且业务断言不符。技术故障或取消时，总体判定为 `null`。

### 证据存储

引擎调用 `ArtifactStore.save(ArtifactInput)`，传入内容字节、类型、采集时间和作用域。平台写入文件并登记元数据后返回 `ArtifactRef`。引用包含 `artifact_id`、`run_id`、可空的 `case_id`、`step_id`、`tool_call_id`、`kind`、`mime_type`、`captured_at` 和 `size_bytes`。HTTP 报告将其转换为带 `url` 和 `expires_at` 的 `ArtifactView`。[证据模型](../packages/waata/src/waata/artifacts.py) · [元数据示例](artifacts/examples/4gaboards-artifact-views.json)

观察和检查以 JSON 保存，获授权的截图以 PNG 保存并遮挡敏感区域。报告中的断言引用同一用例已登记的观察。报告正文存入 PostgreSQL。

## 模块内部数据

### 前端内部数据

Pinia 处理本地场景库和运行列表。场景库保存 `{applications, scenarios, maxSteps}` 到浏览器 `localStorage`。应用结构为 `{id, name, base_url, credential_ref, version}`，场景结构为 `{id, application_id, name, goal, expected_behavior, source}`。批量提交时，按 `application_id` 合并站点信息，每条场景生成一份 HTTP 请求。运行列表和详情使用服务端数据，时间线再增量应用 SSE 事件。[场景模型](../apps/web/src/features/catalog/store.ts) · [HTTP 客户端类型](../apps/web/src/api/schema.d.ts)

### 后端内部数据

API 将任务写入 `test_runs`，Worker 用同表的执行令牌和到期时间领取及续租。进度写入 `run_events`，用 `(run_id, event_id)` 识别重试。终态、终态事件和可用报告一起提交，报告 JSON 存入 `run_reports`。证据元数据写入 `run_artifacts`，删除任务时以 `deleted_run_artifacts` 记录文件清理。旧执行者失去租约后不能继续写入。[迁移与表结构](../migrations/README.md)

### waata 包内部数据

| 边界 | 交换的数据与约束 |
| --- | --- |
| 规划器 ↔ 模型 | 模型以 JSON 返回 `{cases: [{name, preconditions, expected_behavior, checkpoints}]}`。规划器将检查点校验为 `InspectArgs` |
| Agent ↔ 模型适配器 | `LLMProvider.chat()` 接收 `ChatMessage[]` 和工具描述，返回 `ChatResponse`，包含回复、可选用量及工具调用。工具调用用 `id`、`name`、`arguments` 表示 |
| Agent ↔ 浏览器适配器 | `ToolRegistry` 用 `ToolSpec.input_model` 校验参数，`ToolContext` 提供可信的 Run、Case、Step、调用 ID 和期限。工具返回 `{success, data, error}`，错误包含 `code`、`message`、`retryable` |
| 浏览器 ↔ 验证器 | `observe` 返回脱敏 URL、可见元素和证据 ID。`inspect` 返回 `actual`、`matched` 和证据 ID，验证器用它们生成断言 |

浏览器工具包括 `navigate`、`click`、`fill`、`select_option`、`observe`、`inspect` 和 `screenshot`。元素定位支持角色、标签、文本、占位符、测试 ID 和 CSS。`fill` 接受普通 `value` 或绑定到输入框的 `secret_ref`，两者择一。浏览器边界执行同源和动作授权。导航、点击、填写及下拉选择在分发时计入动作预算，已分发的失败也计数。[模型消息](../packages/waata/src/waata/core/model.py) · [浏览器参数](../packages/waata/src/waata/browser/models.py) · [工具调用示例](tools/examples/4gaboards-tool-calls.json)
