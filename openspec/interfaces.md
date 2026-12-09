# 桌面接口参考

渲染端调用 `window.waata`。[DesktopApi 与公开类型](../src/shared/contracts.ts)定义编译期接口，[运行时校验](../src/shared/validation.ts)和[IPC 注册](../src/main/index.ts)约束实际输入。[preload](../src/preload/index.ts)负责转发与订阅。

## 请求与返回

异步调用返回 `Reply<T>`，成功为 `{ok: true, value}`，失败为 `{ok: false, status, code, message}`。`status` 是错误分类数值。订阅 `onEvent` 直接返回取消订阅函数。

| 方法 | 输入和结果 | 对应需求 |
| --- | --- | --- |
| createRun | CreateRunRequest → run_id、created_at、queued；项目必须存在且与目标同源 | CAT-001、RUN-001、ENV-001 |
| listRuns | page 1～1000000、size 1～100、可选 applicationId → items、page、page_size、total；省略项目返回全部，按创建时间倒序 | CAT-003 |
| getRun | Run UUID → RunDetail，含状态、判定、进度、错误与取消标记 | RUN-001～003 |
| cancelRun | Run UUID → cancellation_requested=true、run_id、running 或 cancelled | RUN-002 |
| deleteRun | 终态 Run UUID → void | RUN-004 |
| report | Run UUID → RunReport，包括 cases、execution、artifacts | REP-001～003 |
| events | Run UUID、非负整数 after → PublishedEvent[] | EVT-001 |
| onEvent | 事件回调 → 取消订阅函数 | EVT-002 |
| artifact | 证据 UUID → mime、Uint8Array bytes | REP-003 |
| getSettings / saveSettings | 查询公开设置 / 提交完整 SettingsInput；省略密钥字段沿用旧值，空字符串清除 | ENV-001～002 |
| getCatalog / saveCatalog | 查询 Catalog 或 null / 提交完整 Catalog 快照，成功返回 void | CAT-002～003 |

CreateRunRequest 必填 target_url、goal、expected_behavior，可选 application_id、credential_ref 和 options。URL 为不含用户名密码的 HTTP(S) 地址，最长 2048；目标和预期 trim 后非空、最长 8000。options 支持 headless 和 1～50 的 max_steps_per_case，默认 true 与 16。request/options 拒绝未知字段。

公开设置返回 keyStorage 和 hasApiKey，不返回 apiKey 或凭据 secret。站点 origin 规范化为源，actions 支持 navigate/click/fill/select_option，screenshots 控制截图，masks 为 CSS 遮罩，websocketPaths 为允许路径。凭据按 origin/ref 保存，group 供运行选择，label 约束填写字段。Catalog 包含 applications、scenarios 和 maxSteps，字段形状以校验文件为准，引用完整性的待决事项见[架构](architecture.md#待决问题)。

## 状态、断言与证据

status 为 queued/running/succeeded/errored/cancelled。verdict 为 passed/failed/blocked/inconclusive 或 null。正常执行结束时按 failed、blocked、inconclusive、passed 优先级聚合，业务失败可以得到 `succeeded + failed`，技术失败和取消的总体 verdict 为 null。

ReportAssertion 含 assertion_id、expected、actual、passed 与 evidence_ids。passed=null 表示证据不足。证据元数据记录 run_id、可空的 case_id/step_id/tool_call_id、kind、mime_type、captured_at 与 size_bytes。断言引用同一用例内证据。REPORT_UNAVAILABLE 表示该运行尚无报告，ARTIFACT_UNAVAILABLE 表示索引存在但文件无法读取。

## 事件与浏览器协议

PublishedEvent 使用 schema_version=1，包含 event_id、run_id、sequence、type、timestamp、可空 case_id/step_id 和 payload。sequence 在每个运行中从 1 开始，tool.called/tool.completed 在 payload 中以 tool_call_id 配对。终态事件为 run.completed/run.failed/run.cancelled。

模型动作与条件的完整联合类型见[引擎协议](../src/main/agent/protocol.ts)。浏览器支持 navigate、click、fill、select_option、observe、inspect、授权 screenshot，fill_secret 使用凭据引用。定位方式包括 role、label、text、placeholder、test_id 和 css。条件包括标题、URL、路径前缀、存在、可见、文本和数量。

当前运行默认限制为 120 秒、8 条用例、每用例 16 步、35 次浏览器动作，初始导航计入动作；模型最多 48 次请求，累计估算输入输出字节预算 200000，单次请求 30 秒。具体预算路径见[引擎](../src/main/agent/engine.ts)和[模型适配器](../src/main/agent/model.ts)。

## 提交示例

以下 localhost 站点需在设置中授权 navigate 及用例需要的动作，模型也需配置。

```json
{
  "target_url": "http://localhost:3000/",
  "goal": "提交示例表单并打开结果页",
  "expected_behavior": "提交后出现成功提示，结果页显示已完成",
  "options": { "headless": true, "max_steps_per_case": 16 }
}
```

提供 application_id 时使用已保存的同源项目 ID。错误分支可按 INVALID_ARGUMENT、INVALID_APPLICATION、MODEL_NOT_CONFIGURED、TARGET_NOT_ALLOWED、CREDENTIAL_UNAVAILABLE、RUN_NOT_CANCELLABLE、RUN_NOT_DELETABLE 等 code 展示操作反馈。
