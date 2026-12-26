# waata 架构

waata 将浏览器操作和结果判定分成两个阶段。执行模型决定下一步怎么做，审查模型依据浏览器证据判断原始要求是否满足。两者使用独立的模型对话，共享同一个浏览器会话。

## 进程与数据边界

- Vue 界面通过 [preload](../src/preload/index.ts) 暴露的 `window.waata` 提交任务、接收事件和读取报告。
- Electron 主进程的 [Runs](../src/main/runs.ts) 在入队时校验站点与目标地址是否同源，读取所选凭据，固定模型和追踪配置。调度器一次只运行一个任务。
- [运行引擎](../src/main/agent/engine.ts) 调用模型，通过 [Playwright](../src/main/agent/browser.ts) 操作 Chromium。每次运行使用独立的浏览器上下文，执行和审查结束后释放。
- [存储层](../src/main/storage.ts) 用 SQLite 保存配置和运行记录，将页面观察与截图写入本地文件。报告通过 ID 引用证据。
- 可选的 [Langfuse 追踪](../src/main/tracing.ts)按运行关联执行、审查、模型请求和工具调用。调度器在任务之间切换追踪配置。主进程异步上报，追踪数据不参与判定。配置见[运行指南](run-guide.md#用本地-langfuse-复盘测试)。

### 凭据传递

[运行请求](../src/shared/validation.ts) 用 `credential_refs` 指定当前站点的凭据名称，也可用 `credential_ref` 指定单个账号，两者不能同时指定。主进程按选择顺序将账号载入任务内存。

[模型上下文](../src/main/agent/context.ts) 提供凭据名称和字段占位符。单账号使用 `{{credential.username}}` 和 `{{credential.password}}`，多账号按顺序编号，如 `{{credential.2.password}}`。[执行器](../src/main/agent/executor.ts) 仅在 `fill` 的值完整匹配占位符时替换。动作记录保留占位符，页面回显仍可能进入观察、截图和模型输入。

## Agent Runtime 执行循环

```mermaid
flowchart LR
    A[打开目标页] --> B[观察页面]
    B --> C[模型决策]
    C -->|继续| D[执行动作]
    D --> B
    C -->|完成或受阻| E[审查证据]
    D -->|达到上限或无进展| E
    E --> F[生成判定和报告]
```

引擎打开目标页并采集初始观察，随后串行执行以下循环。

1. **观察**。[Trace](../src/main/agent/trace.ts) 记录页面快照和截图，将动作前后的观察与步骤关联起来。
2. **决策**。模型根据[原始任务、最新观察和历史进度](../src/main/agent/context.ts)选择一个动作。启用图像理解时，模型也会收到截图。
3. **执行**。引擎校验允许的动作和当前快照中的元素引用，[执行器](../src/main/agent/executor.ts) 再核对页面目标。动作完成或发生可恢复错误后，下一轮都依据新观察决策。

模型返回 `finish` 或 `blocked`、重复操作没有进展、步骤或资源预算耗尽时，执行循环停止。引擎为审查[预留模型预算](../src/main/agent/budget.ts)，即使执行提前停止，也会审查已有证据。

## 最终审查与判定

[审查器](../src/main/agent/review.ts) 分别核对测试目标 `goal` 和预期行为 `expected_behavior`。模型负责解释证据，引擎负责校验引用和结论的一致性。执行模型的总结和工具返回的操作成功都不足以证明要求已满足。

1. **取证**。审查模型先收到轨迹摘要、证据索引和当前页面。它可以调阅历史步骤、观察和截图，或用 `inspect` 只读检查当前页面，不能继续执行测试操作。
2. **校验**。每项要求必须恰有一个结论。`passed` 和 `failed` 必须引用已提供的浏览器观察、截图或现场检查。仅出现在[索引](../src/main/agent/review-evidence.ts)中的证据不能直接引用。引擎会退回无效提交，并在剩余轮次允许时补送未读证据。引用了不匹配的现场检查时，该项不能通过。
3. **汇总**。审查预算耗尽时，保留最近一次提交中可独立成立的单项结论，其余项记为 `inconclusive`。整体判定按 `failed`、`blocked`、`inconclusive`、`passed` 的优先级取最高项。
4. **核对停止原因**。只有执行模型以 `finish` 结束，整体才允许通过。若汇总为 `passed`，执行受阻或浏览器动作预算耗尽会将其改为 `blocked`，步骤上限或执行模型预算耗尽则改为 `inconclusive`。

运行状态 `status` 表示任务是否正常完成。只有状态为 `succeeded` 的测试才有业务判定 `verdict`。取消或运行出错时，`verdict` 均为 `null`。报告解读示例见[测试运行指南](run-guide.md#从报告核对保存结果)。
