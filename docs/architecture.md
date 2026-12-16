# 项目架构

```mermaid
flowchart LR
    Vue[Vue 渲染进程] <-->|window.waata| Preload[preload IPC]
    Preload <--> Main[Electron 主进程]
    Main --> Store[(SQLite 与证据文件)]
    Main --> Engine[TypeScript 引擎]
    Engine --> Model[OpenAI 兼容模型适配器]
    Engine --> Browser[Playwright Chromium 适配器]
```

## Agent Runtime

[runEngine](../src/main/agent/engine.ts) 先打开目标页，在同一个浏览器会话中反复观察页面、选择并执行一个动作。**执行模型返回 `finish` 只表示停止操作。** 在验证模式下，审查模型随后对照原始目标和预期行为，判断测试是否通过。

![Agent Runtime 从测试目标和预期出发，循环观察、决策和执行。停止后，探索模式保留轨迹，验证模式按需读取运行证据，审查后生成测试报告。](diagrams/agent-runtime.png)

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

实线表示控制流程，虚线表示证据流。图中展示正常路径。执行阶段[默认最多决策 16 轮](../src/main/agent/budget.ts)。连续三次尝试相同动作且无进展，或耗尽步骤、浏览器动作、模型预算时，引擎也会停止执行并按模式分流。取消、总超时或不可恢复的错误可能直接中断运行，无法进入审查。

### 前端提交的测试目标

以下示例使用[同名按钮测试页](../tests/e2e/locators.test.ts)。图片和文字都能打开同一件商品，测试要求**点击文字入口**。示例取自本地 Chromium 运行，模型决策由脚本模拟。JSON 只列出关键字段，端口和元素引用随运行变化。

[新建会话页](../src/renderer/features/test-runs/CreateRunView.vue) 通过 `window.waata.createRun` 提交请求。`goal` 描述要做的事，`expected_behavior` 描述要验证的结果。

```json
{
  "application_id": "shop",
  "mode": "verify",
  "target_url": "http://127.0.0.1:33055/",
  "goal": "点击 Sauce Labs Backpack 的文字入口。",
  "expected_behavior": "详情页的一级标题为 Sauce Labs Backpack。"
}
```

[Runs.create](../src/main/runs.ts) 校验站点、目标地址和模型配置，将任务入队并返回 `run_id` 和 `queued` 状态。`queueMicrotask` 让 `schedule()` 在当前调用栈结束后尝试取出任务。若已有任务在运行，等它结束后再调度。轮到本次任务时，`execute()` 调用 `runEngine()`。

### 一次执行决策

#### 1. Observe · 页面上有哪些可操作的元素

**输入**是浏览器当前打开的页面。首次观察发生在启动导航之后，后续观察发生在每次动作之后。[readSnapshot](../src/main/agent/observation.ts) 用 Playwright 读取可访问性树，保留控件的角色、名称、文字、状态、位置和所在区域。[Trace.capture](../src/main/agent/trace.ts) 保存观察记录和独立的截图。

**输出**是当前页面观察。下面摘出 `snapshot` 中的两个同名按钮。图片入口 `e2` 的 `image_alt` 是图片替代文字，文字入口 `e4` 的 `text` 是按钮内部文字。

```json
{
  "title": "Products",
  "snapshot": [
    {
      "ref": "e2",
      "role": "button",
      "name": "View details for Sauce Labs Backpack",
      "state": { "image_alt": "Sauce Labs Backpack" }
    },
    {
      "ref": "e4",
      "role": "button",
      "name": "View details for Sauce Labs Backpack",
      "text": "Sauce Labs Backpack"
    }
  ]
}
```

#### 2. Decide · 根据目标选一个动作

**输入**由 [decisionContext](../src/main/agent/context.ts) 组装为 `execution.decide`。模型收到原始任务、本轮页面、最近三步的结果和更早的进度摘要。首轮只有打开页面这一步。下面简写了上文的快照，并节选了可用动作。

```json
{
  "type": "execution.decide",
  "task": {
    "mode": "verify",
    "goal": "点击 Sauce Labs Backpack 的文字入口。",
    "expected_behavior": "详情页的一级标题为 Sauce Labs Backpack。"
  },
  "observation": { "title": "Products", "snapshot": [{ "ref": "e2" }, { "ref": "e4" }] },
  "recent_steps": [{ "action": "navigate", "success": true }],
  "progress": [],
  "allowed_actions": ["click", "find", "expand", "finish", "blocked"]
}
```

开启图像理解时另附当前截图。长页面优先展示弹窗、焦点和视口内控件。若看不到目标，模型可用 `find` 搜索、`expand` 展开子树或用 `observe` 分页。

**输出**是一个决策对象。[decisionSchema](../src/shared/runtime.ts) 定义了它的格式校验规则。本轮目标指定了文字入口，因此模型选择 `e4`。可选的 `expected_effect` 描述本步预期变化，供下一轮比较。

```json
{
  "summary": "两个按钮同名，选择含商品名文字的入口。",
  "expected_effect": "打开商品详情页。",
  "action": { "kind": "click", "ref": "e4" }
}
```

#### 3. Act · 执行动作并观察结果

**输入**是上一步的 `action`。引擎检查 `e4` 是否出现在本轮发给模型的快照中。[执行器](../src/main/agent/executor.ts) 再核对页面、元素身份和所属区域，确认目标仍有效后通过 `page.getByRef('e4').click()` 点击。如果页面重绘导致引用失效，工具返回 `STALE_TARGET`，引擎重新观察，让模型重新选择。

**输出**是工具结果和新的页面观察。[Trace.tool](../src/main/agent/trace.ts) 在点击后再次执行 Observe，比较前后页面，把变化写入本步的 `tool_calls`。以下是其中一条记录。

```json
{
  "tool": "browser.click",
  "input": { "kind": "click", "ref": "e4" },
  "success": true,
  "result": {
    "action_completed": true,
    "changes": {
      "url_changed": true,
      "new_url": "http://127.0.0.1:33055/item?source=text",
      "appeared": ["heading Sauce Labs Backpack {\"level\":1}"]
    }
  }
}
```

下一轮 Decide 收到的 `observation` 已是详情页，`recent_steps` 中则多了这次点击及其 `changes`。模型可以将新标题和地址与上一步的 `expected_effect` 对照。本例中，模型返回 `{ "kind": "finish" }` 作为动作。引擎再观察一次页面，随后进入审查。

点击步骤用 `before_observation_id` 和 `after_observation_id` 关联动作前后的页面。审查时可以沿着这些引用还原一次操作。

### 最终审查如何使用证据

[runReview](../src/main/agent/review.ts) 在同一个浏览器会话中开启独立的只读审查对话。每轮 `review.decide` 都带上原始目标和预期、停止原因、执行轨迹、证据索引、当前页面、现场检查结果和剩余轮次。开启图像理解时默认附当前截图，调阅历史截图时改附指定图片。

执行结束时，[审查上下文](../src/main/agent/review-context.ts) 固定执行阶段的证据索引。每个步骤保留动作类型、目标、执行结果、前后观察 ID 和页面信息。轨迹摘要总计最多 64 KiB，长页面按步骤分配空间，优先保留操作和导航信息。当前页另附约 8,000 字节的可访问性树文本。模型可根据截断标记按需读取已保存的历史内容。

例如验证卡片描述是否持久化时，审查应对照保存后、关闭后和重新打开后的页面地址，确认卡片身份一致，再检查重开后的完整描述。编辑器里出现目标文字只能证明已经输入。

本例中，点击图片也会得到相同的商品标题。要验证两项要求，审查需要区分“从哪里进入”和“到达后看到了什么”。

| 审查动作 | 本例如何取证 |
| --- | --- |
| `read_step` | 用步骤 ID 读取点击记录，确认实际执行的是 `click(e4)`。 |
| `read_evidence` | 用点击步骤的 `before_observation_id` 查到 `e4` 对应文字入口，再对照当前页面地址中的 `source=text`。开启图像理解时还可调阅历史截图。 |
| `read_evidence_batch` | 一次读取最多 8 份文本证据，共 32 KiB。单项可将返回的 `next_offset` 传给 `read_evidence.offset` 继续读取。 |
| `inspect` | 在当前页面只读检查标题文字，得到 `actual: "Sauce Labs Backpack"` 和 `matched: true`。页面观察中的 `level: 1` 说明它是一级标题。 |
| `finish` | 分别为 `goal` 和 `expected_behavior` 提交结论、理由、步骤与证据引用，再给出整体判定。本例两项均为 `passed`。 |

审查模型判断证据能否证明目标达成，引擎校验每项结论的引用和整体判定。判定通过或失败必须引用审查模型已收到的浏览器证据，仅有动作记录不够。若引用的检查结果为 `matched: false`，该项不能判为通过。校验失败时，模型可以在剩余轮次内更正。

证据有五种状态。仅列入索引（`indexed`）和不可用（`unavailable`）的证据不能直接引用。已提供摘要（`summarized`）、已读取（`read`）和已检查（`inspected`）的证据可用于支持实际展示的事实。证据是否足以证明具体业务语义由模型判断。

校验失败会返回对应的要求、错误码、ID 及修正建议。对尚未读取的有效引用，引擎在剩余轮次允许时自动补充证据，单轮最多附一张截图。模型需重新提交结论。最后两轮只接受 `finish`。预算耗尽时保留最近一次提交中独立校验通过的单项结论，缺证项记为 `inconclusive`。整体按 failed、blocked、inconclusive、passed 的优先级汇总。只有执行以 `finished` 结束且两项均通过有效审查才能判通过。探索模式跳过审查。

测试报告显示实际审查轮次、摘要数量、调阅和自动补充的不同证据数、现场检查次数和退回次数。系统日志可按审查来源查看校验错误和补证情况。

### 模型请求与运行诊断

执行和审查的每次决策各有最多三次请求机会。每次重试复用同一份观察、截图和决策 ID。仅在返回值通过 Zod 校验后执行动作。外层响应解析失败、空回答、JSON 或协议错误、网络中断、请求超时、HTTP 408、429 和 5xx 可重试。两次退避分别为 1 秒和 2 秒，服务要求更长等待时采用 Retry-After。取消和运行总时限可以中断等待。

[审查轮次上限](../src/main/agent/budget.ts) 为实际执行步骤数（含启动导航）乘以 0.75，向上取整后加 4，限制在 8 到 24 轮之间。例如 13 步对应 14 轮。入队配置的执行决策上限加一次导航用于计算预留审查轮数。总请求上限为 `3 × (执行决策上限 + 预留审查轮数)`。执行和审查分别按每次请求 32 KiB、128 KiB 计算共享文本预算，执行期间为审查保留相应额度。重试耗尽时保留已完成步骤和证据，运行状态为 `errored`，业务判定为空。

主进程按入队时的日志级别写入 SQLite 的 `run_logs`。界面先订阅 `onLog`，再通过 `logs(runId, after)` 读取历史，按会话序号去重。DEBUG 中的解析片段最多 200 个字符，只保留结构标点和空白。系统日志独立于审查证据和 Chat 上下文。`model.retry` 和 `model.recovered` 另以运行事件呈现，便于在关闭日志时追踪恢复过程。
