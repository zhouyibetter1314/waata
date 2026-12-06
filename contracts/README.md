# waata 桌面数据契约

Vue 使用 `window.waata`。共享源模型与运行时校验位于 `src/shared/`，IPC 调用返回 `{ok: true, value}` 或 `{ok: false, status, code, message}`。

| 方法 | 请求及结果 |
| --- | --- |
| `createRun` | 接收 `target_url`、`goal`、`expected_behavior`、可选的 `credential_ref` 和 `options`，返回 `run_id`、`created_at` 与 `queued`。 |
| `listRuns`、`getRun` | 读取分页概要和运行详情。 |
| `cancelRun`、`deleteRun` | 取消排队或正在执行的任务，或删除终态任务与证据。 |
| `events`、`onEvent` | 按 Run ID 和最后收到的序号补读，或订阅实时事件。按序号去重，序号从 1 开始。 |
| `report`、`artifact` | 查询最终或部分测试报告，按证据 ID 读取字节和 MIME 类型。 |
| `getSettings`、`saveSettings` | 读取公开设置；保存模型、授权站点和可选密钥。省略密钥字段会沿用旧值，提交空字符串会清除它。 |
| `getCatalog`、`saveCatalog` | 读取或保存场景库快照。 |

## 运行、检查与证据

`status` 表示运行生命周期，可为 `queued`、`running`、`succeeded`、`errored` 和 `cancelled`。执行结束后，`verdict` 按 `failed`、`blocked`、`inconclusive`、`passed` 的优先级聚合。技术故障或取消时总体判定为空。业务预期失败的示例为 `succeeded + failed`。

进度事件由 Run ID、序号、类型、时间、可选的 Case/Step ID 和载荷组成。`tool.called` 与 `tool.completed` 通过调用 ID 配对。报告中的断言包括 `expected`、`actual`、`passed` 和 `evidence_ids`。证据不足时 `passed` 为 `null`。断言证据属于同一用例。

## 浏览器工具

站点按规范化 HTTP(S) 源授权。运行开始时冻结站点动作、WebSocket 路径、截图策略和所选凭据组。浏览器工具支持导航、点击、填写、选择、DOM/ARIA 观察、确定性检查与授权截图。调用者可以通过角色、标签、文本、占位符、测试 ID 或 CSS 定位。填写凭据时只能按配置的引用写入与该凭据绑定的可访问标签。

## 提交示例

```json
{
  "target_url": "http://localhost:3000/",
  "goal": "提交示例表单并打开结果页",
  "expected_behavior": "提交后出现成功提示，结果页显示已完成",
  "options": { "headless": true, "max_steps_per_case": 16 }
}
```
