# 一次桌面测试如何运行

Vue 界面通过 [preload](../src/preload/index.ts) 暴露的 `window.waata` 调用 Electron 主进程。主进程调度任务、调用模型、通过 Playwright 操作 Chromium，并将运行记录写入 [SQLite 和本地证据文件](../src/main/storage.ts)。

每个测试站点可在本地 SQLite 的 `catalog` 中保存多组明文凭据，凭据名称在站点内唯一。会话草稿、场景和运行请求只引用 `credential_ref`，例如 `"boards_admin"`。省略或填 `null` 表示不使用凭据。主进程在入队时核对站点和目标地址，从该站点取出账号并保留在任务内存中，引用失效时拒绝入队。

执行模型接收凭据名称和两个占位符 `{{credential.username}}`、`{{credential.password}}`。模型选择登录表单后，执行器仅在 `fill` 的值完整匹配占位符时替换为实际值，原始动作保留占位符。页面回显的内容仍可能出现在观察、截图和模型输入中。

![执行阶段循环观察、决策和操作，验证模式随后审查证据，探索模式直接保留轨迹。](diagrams/agent-runtime.png)

<details>
<summary>查看主进程调度、循环退出条件和证据流向（Mermaid）</summary>

```mermaid
flowchart TD
    accTitle: Agent Runtime 的执行循环与最终审查
    accDescr: 前端提交目标后，引擎每轮观察页面、选择并执行一个动作。验证模式按原始要求审查运行证据，探索模式仅记录轨迹。
    UI["前端提交测试目标与预期"] -->|createRun| Start["主进程调度 runEngine"]
    Start -->|打开目标页| O["Observe · 读取页面并截图"]
    O -->|快照与上一步反馈| D["Decide · 选择下一步"]
    D -->|一个动作| A["Act · 核对目标并执行"]
    A -->|完成或可恢复错误| O
    A -.-> T[("Trace · 步骤、观察、截图")]
    O -.-> T
    D -->|finish 或 blocked| Mode{"运行模式"}
    Mode -->|explore| Explore["保留轨迹，跳过审查"]
    Mode -->|verify| R["Review · 核对原始要求"]
    T -.->|按索引取证| R
    R -->|校验引用与判定| Report["报告 · 判定、理由、证据"]
```

</details>

## 1. 提交任务

以 [4GB-I01](../benchmarks/4gaboards/intermediate.json) 为例。Work 项目的 Inbox 中有一张描述为空的 Handover 卡片。测试要保存一段文字，并确认关闭再打开后文字仍然完整。

以下请求节选自用例，假设浏览器已进入可操作的测试环境。页面路径和观察内容沿用[引擎测试](../tests/engine.test.ts)的模拟数据，元素编号和证据 ID 为便于阅读做了简化。

```json
{
  "mode": "verify",
  "target_url": "http://localhost:3000/",
  "goal": "Set the Handover description to 'Confirm pickup at the north desk.'.",
  "expected_behavior": "After re-opening Handover, its full description is 'Confirm pickup at the north desk.'."
}
```

界面调用 `window.waata.createRun`。[Runs.create](../src/main/runs.ts) 校验请求、保存配置快照并返回 `run_id` 和 `queued`。它用 `queueMicrotask` 在当前调用栈结束后执行 `schedule()`。调度器一次运行一个任务，空闲时通过 `execute()` 调用 [runEngine](../src/main/agent/engine.ts)。

## 2. 观察、分析、执行

引擎先打开目标页，之后每轮只选一个动作。假设已经打开 Handover 的编辑器，[决策上下文](../src/main/agent/context.ts) 会包含原始任务、当前快照、最近三步的结果和更早的进度摘要。以下是本轮发给模型的部分字段。

```json
{
  "type": "execution.decide",
  "observation": {
    "snapshot": [
      { "ref": "e7", "role": "textbox", "name": "Description" },
      { "ref": "e8", "role": "button", "name": "Save" }
    ]
  }
}
```

模型返回一个动作。

```json
{
  "summary": "描述为空，先填写目标文本。",
  "expected_effect": "编辑器显示完整描述。",
  "action": {
    "kind": "fill",
    "ref": "e7",
    "value": "Confirm pickup at the north desk."
  }
}
```

[执行器](../src/main/agent/executor.ts) 核对当前快照中的 `e7` 并填写文本。[Trace](../src/main/agent/trace.ts) 保存动作前后的观察、截图和页面变化。下一轮模型依据新快照选择保存按钮。页面重绘使引用失效时，引擎返回 `STALE_TARGET` 并重新观察。

## 3. 用证据判断是否保存成功

执行模型返回 `finish` 表示停止操作。探索模式（`explore`）保留轨迹，业务判定为 `null`。验证模式（`verify`）在同一浏览器会话中启动[独立的只读审查](../src/main/agent/review.ts)。

审查首轮就能看到[执行轨迹摘要](../src/main/agent/review-context.ts)、证据索引和当前页面。下表将每步的 `after_observation_id`、页面路径和可访问性树文本对应起来。

| 动作后 | 观察 ID | 页面路径    | 页面文本                                      |
| ------ | ------- | ----------- | --------------------------------------------- |
| 填写   | O1      | `/cards/1`  | `editor Confirm pickup at the north desk.`    |
| 保存   | O2      | `/cards/1`  | `paragraph Confirm pickup at the north desk.` |
| 关闭   | O3      | `/boards/1` | `Inbox Handover`                              |
| 重开   | O4      | `/cards/1`  | `paragraph Confirm pickup at the north desk.` |

O1 只能证明输入成功。O2 和 O4 的卡片地址一致，O3 证明中间回到了看板。审查模型据此分别回答两个问题。

- `goal`：保存后，卡片正文是否显示了目标文本？
- `expected_behavior`：重新打开同一张卡片后，正文是否仍然逐字匹配？

[回归测试](../tests/engine.test.ts)用脚本模拟以下三种判定。真实运行由模型解释证据，引擎校验引用和结论的一致性。

| 重开后的观察         | 整体判定       | 依据                           |
| -------------------- | -------------- | ------------------------------ |
| `/cards/1`，正文完整 | `passed`       | 同一卡片保留了描述             |
| `/cards/1`，正文为空 | `failed`       | 保存结果未保留                 |
| `/cards/2`，正文完整 | `inconclusive` | 另一张卡片无法证明原卡片的状态 |

判定通过或失败必须引用模型已收到的浏览器证据。若模型引用了仅列在索引中的证据，引擎返回 `UNREAD_EVIDENCE`，在剩余轮次允许时[自动补证](../src/main/agent/review-evidence.ts)，再让模型重新提交。审查也可以批量读取最多 8 份文本证据、翻页读取长记录或用 `inspect` 现场检查，不能点击或修改页面。

## 4. 区分运行错误和业务判定

| 现象              | 运行机制                                                                                                                                 | 在哪里查看                            |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| 模型返回无效 JSON | 每次决策最多请求 3 次，复用同一份观察。重试耗尽后运行标为 `errored`，保留已有证据，业务判定为空。                                        | 执行过程中的 `model.retry` 和系统日志 |
| 审查轮次耗尽      | [预算](../src/main/agent/budget.ts)随执行步骤数调整，范围为 8～24 轮。含启动导航共 13 步时可审查 14 轮，最后两轮只允许提交结论。         | 测试报告中的审查轮数、补证和退回次数  |
| 部分要求缺少证据  | 保留最近一次提交中独立通过校验的单项结论，缺证项记为 `inconclusive`。整体按 `failed`、`blocked`、`inconclusive`、`passed` 的优先级汇总。 | 报告中的单项理由与缺失证据            |

在 **设置** 中将系统日志级别调至 DEBUG，可在新运行的 **系统日志** 中查看请求耗时、重试和解析诊断。日志用于排查运行问题，审查使用的是浏览器证据。
