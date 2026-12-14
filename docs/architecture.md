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

## 模型设置与运行接口

`window.waata.getSettings()` 与 `saveSettings(settings)` 仅保存以下模型配置结构。

```json
{
  "models": [
    {
      "id": "deepseek-main",
      "name": "DeepSeek 日常测试",
      "baseUrl": "https://api.deepseek.com",
      "model": "deepseek-v4.1-flash-1017",
      "apiKey": "",
      "thinkingEnabled": true,
      "reasoningEffort": "high",
      "visionEnabled": true
    }
  ],
  "defaultModelId": "deepseek-main"
}
```

模型 ID 唯一且稳定；非空列表必须引用有效默认项，空列表的默认项为 `null`。地址与模型名称允许为空以保存未完成的配置，运行时要求二者均已填写。删除默认项时，界面自动选择首个剩余配置。旧版单模型设置在首次加载时迁移并保存，不重复创建配置。旧单模型及多模型设置中的 `sites` 字段在启动时自动删除并回写，设置接口不再接受此字段。

`createRun(request)` 接受可选 `model_id`。省略时使用默认配置；未知 ID 返回 `MODEL_NOT_FOUND`，配置不完整或未配置默认项返回 `MODEL_NOT_CONFIGURED`。主进程在入队时取得模型配置副本，API Key 不写入运行详情、报告和事件。

模型适配器使用 `/chat/completions`。`thinkingEnabled` 映射到 `thinking.type`，开启时发送 `reasoning_effort`；输出仍为经 Zod 校验的 JSON 决策，不使用服务端工具调用协议。每个运行共享调用预算，执行与最终审查分别创建会话，各自构造当轮上下文。每轮仅发送一次 system 和 user，不重复发送过去的请求、图片或 `reasoning_content`。执行预算不足时提交已有轨迹，审查预算不足时返回无法判定。

`visionEnabled` 开启时，执行与审查决策发送当前页面（或审查请求的历史截图）的 PNG data URL 与文本内容块，否则只发送文本。每次页面观察同时保存独立截图证据；关闭图像理解时截图失败会在观察中记录错误，开启时截图读取失败以 `MODEL_IMAGE` 结束运行，不静默退化为文本。执行快照按节点分页，每页约 12 KiB。审查的页面文字摘要最多 8,000 字节，截断会标记。观察证据保留完整结构和页面文字。

运行的最大执行步数为 N，默认 16，时限为 `min(600, 90 + 10 × N)` 秒。单请求超时 90 秒。执行按 N × 32 KiB 累计估算文本预算，每次包含 4,096 字节输出预留。全程额外允许两次格式纠正请求，计入字节预算。验证模式额外预留 12 次请求和 384 KiB 给审查。报告的 `execution` 记录 `timeout_seconds`、`max_model_requests` 和 `max_model_text_bytes`。图片单独受每张 8 MiB、序列化请求体 48 MiB 限制。输出上限 32768 tokens、响应上限 2 MiB；输出截断返回 `MODEL_TRUNCATED`，HTTP 错误返回 `MODEL_HTTP`，无效 JSON、结构校验失败或网络超时返回 `MODEL_RESPONSE`。

浏览器不再查询持久化的站点授权列表。每个浏览器上下文从本次请求的 `target_url` 获取目标源，允许同源页面中的元素操作、滚动、键盘、截图及受限视觉操作；HTTP 和 WebSocket 只允许目标同源，弹窗继续关闭。模型图像开关只控制是否向模型发送截图，用例结束后的截图证据仍会保存。

## 执行与最终审查协议

协议源模型和 Zod 运行时校验位于 `src/shared/runtime.ts`，引擎入口为 `src/main/agent/engine.ts`，轨迹和审查分别由 `trace.ts`、`review.ts` 实现。协议消息作为 JSON 文本放入 `/chat/completions` 的 user content，页面截图使用独立图像内容块。

### 一次执行决策

1. `observation.ts` 使用 Playwright 的 `ariaSnapshotJSON({ mode: 'ai', boxes: true })` 采集控件树与视口。按文档顺序保存 `snapshot`，用 `depth` 表示层级，`context` 标识所属表单、行和卡片等区域。保留角色、名称、文字、边界框、焦点和控件状态。在同源 iframe 中把局部坐标换算到顶层视口。
2. `context.ts` 构造 `execution.decide`，包含原始 `task`、当前 `observation`、最近三步的 `recent_steps`、较早步骤的 `progress` 摘要和 `allowed_actions`。优先投递弹窗、焦点、视口内的交互控件。长页面允许用 `find` 搜索文字或上下文、用 `expand` 展开指定子树，或用 `observe` 返回整页视图。存在 `next_offset` 时可将它作为相同动作的 `offset` 继续读取。
3. 模型只返回 `summary`、可选的 `expected_effect` 和一个 `action`。执行器在本地生成 `decision_id`，将该轮观察的 ID 记入步骤的 `before_observation_id`。执行模型只需通过当前快照的 `ref` 选择元素。例子中同一表格里有多个“编辑”按钮，模型根据所属行选中目标。

```json
{
  "summary": "客户乙所在行的编辑按钮是 e14。",
  "expected_effect": "显示客户乙的编辑表单",
  "action": { "kind": "click", "ref": "e14" }
}
```

4. `engine.ts` 验证引用来自本轮投递的节点。浏览器在 `executor.ts` 核对导航版本、页面地址、目标角色、名称、文字、状态和上下文。使用 `getByRef` 执行，不按顺序猜测目标。页面重建或行内容变化时返回 `STALE_TARGET`。目标被遮挡或禁用时反馈相应错误。旧定位器和 `has_text` 保留给只读审查查询。旧报告继续按保存的数据查看。
5. 动作后等待短暂的 DOM 稳定期，最长 750 毫秒，再次观察。`feedback.ts` 比较前后 URL、滚动位置、文字、控件状态及视觉开启时的截图。连续两次相同动作无变化时提示改换策略，第三次无进展转为 `blocked`。工具失败不会自动重放动作。若模型正文不是 JSON 或未通过 Zod 校验，对同一次决策最多请求一次纠正。

| 操作 | 参数 |
| --- | --- |
| `click` / `dblclick` / `hover` | `ref` |
| `fill` / `select_option` / `set_checked` / `press` | `ref` 及对应的 `value`、`label`、`checked` 或 `key` |
| `drag` | `ref`、`to_ref` |
| `scroll` | `delta_y`，可选 `delta_x` 与容器 `ref` |
| `navigate` / `back` / `reload` | 仅 `navigate` 需要同源 `url` |
| `wait` | `ms`，100–5000 毫秒 |
| `find` / `expand` / `observe` | 分别用 `text`、`ref` 或无必填参数，均允许 `offset` |
| `click_at` / `hover_at` / `drag_at` | `point: { x, y }`，拖动还需 `to: { x, y }`，使用视口 CSS 像素 |
| `screenshot` / `finish` / `blocked` | 无额外参数 |

视觉动作仅在本轮提供截图时允许。执行前重新比较视口和截图，检查坐标范围、命中元素与禁用状态。画面已变化时拒绝操作，动画页面应优先用元素引用。`expected_effect` 是可选的单步意图。动作执行成功和 `finish` 均不能代替独立审查的业务结论。

每轮操作后（包括可恢复的工具错误）重新读取页面并保存截图。报告步骤新增可选 `phase`、`decision_id`、完整 `action`、`before_observation_id`、`after_observation_id`、`record_id`；工具调用新增 `input` 和 `result`。步骤本身也保存为 observation 类型的 JSON 证据。观察证据保存采集时间、URL、标题、aria、截断标记及截图 ID；文件自身的 ID 由证据元数据提供。证据和步骤 ID 均由运行时生成，模型只引用已有 ID。

执行停止原因包括 `finished`、`blocked`、`step_limit`、`action_budget`、`model_budget`。默认执行决策最多 16 轮，可配置为 1–50；初始导航计入全程 35 次浏览器动作预算。步骤上限不包含启动与审查步骤，报告的 `max_test_cases` 为 1。

验证模式在同一页面上启动独立审查对话，最多 12 轮。`review.decide` 包含两个原始要求 `goal`、`expected_behavior`、执行停止原因、完整执行步骤索引、证据索引、当前页面、上一条工具反馈和最多六条较早反馈摘要。审查支持以下动作：

| 动作 | 参数 | 结果 |
| --- | --- | --- |
| `read_step` | `step_id` | 已完成步骤的完整记录 |
| `read_evidence` | `evidence_id` | 本次运行保存的 JSON，或开启图像理解后的历史 PNG |
| `inspect` | `condition` | Playwright 实际值、代码比较得到的 `matched`、新证据 ID |
| `finish` | `verdict`、`findings`、`missing_evidence` | 提交逐项审查结论 |

`condition` 继续支持标题、URL、路径前缀、元素存在性、可见性、文本和数量检查。审查不能执行点击、填写或导航。每条 finding 包含 `requirement_id`、`verdict`、`reason`、`step_ids`、`evidence_ids`，必须恰好覆盖两个原始要求。示例审查检查消息：

```json
{
  "summary": "核对当前详情页显示的项目名称",
  "action": {
    "kind": "inspect",
    "condition": {
      "kind": "text_equals",
      "locator": { "by": "role", "role": "heading", "name": "测试项目" },
      "expected": "测试项目"
    }
  }
}
```

运行时拒绝未知或未读取的证据引用、遗漏要求、只引用动作记录的确定结论、与所引用程序检查冲突的通过结论，以及总体与逐项结论不一致的报告；错误通过 `review.validate` 反馈，允许在审查预算内更正。证据不足使用 `inconclusive`，业务失败使用 `failed`，能力受阻使用 `blocked`。执行未以 `finished` 停止时不能最终报告通过。总体优先级为 failed、blocked、inconclusive、passed。

`ReportCase.review` 保存审查摘要、执行停止原因、逐项 findings 与缺失证据；`assertions` 将两条原始要求映射为界面兼容的预期、实际说明、通过状态和证据引用。`status: succeeded` 仅表示 runtime 正常完成，业务 `verdict` 可以为 failed。旧报告缺少新增可选字段时仍可读取。

新增事件包括 `agent.step.completed`、`execution.stopped`、`review.started`、`review.completed`；不再发布 `plan.created`。`case.started` 携带 `total_cases: 1` 更新进度，`case.verified` / `case.completed` 更新完成数。已有排队、取消、总超时、存储事务、结束事件和退出恢复语义保持不变。

前端“执行过程”展示预期效果、页面变化和目标上下文。点击“查看目标位置”可在动作前的截图上查看标记框，原始 PNG 保持不变。

## 测试会话与结果追问

一个测试会话对应一个 `run_id`，第一次发送创建运行，运行结束后固定进入 Chat 阶段。`createRun` 必须传入已保存的 `application_id`，目标地址必须与站点同源。新站点使用 UUID，已有站点 ID 保留。

`CreateRunRequest.mode` 支持 `verify`（默认）与 `explore`。验证必须提供 `expected_behavior`，探索省略此字段。`thinking` 支持 `off`、`low`、`high`、`max`，省略时沿用模型设置。主进程记录本次模型 ID、名称、模式及实际思考设置，并以配置快照执行。每个运行只执行一条连续轨迹，不再从初始页面生成计划或固定检查点。验证完成执行后进入最终审查；探索只记录操作、观察与截图，运行和报告的 `verdict` 为 `null`。两个阶段共用一个浏览器 context，保留登录和页面状态，运行完成后释放浏览器资源。

`getChat(run_id)` 读取按顺序保存的消息。`sendChat({ run_id, message, model_id?, thinking? })` 在运行结束后回答问题，返回完整聊天记录。默认沿用运行模型与思考设置，旧记录使用默认模型。每次回答包含本次运行详情、报告、最近观察证据与最近聊天记录。模型适配器继续使用 OpenAI 兼容 JSON 响应，返回正文及证据 ID，主进程过滤不属于本次运行的引用。

Chat 不持有浏览器，也不向测试队列提交任务。同一会话只允许一个待完成回答。成功的用户消息与回答在 SQLite `chat_messages` 表中原子保存，失败后可重试。正在回答时禁止删除会话。删除运行时清理聊天、事件和证据。启动时将中断运行标记为错误，仍可根据已有记录追问。接口 IPC handler 等待异步操作完成后统一返回 `Reply`。

未发送的会话由渲染进程的草稿 store 管理，使用 UUID 标识并关联站点，表单保存到应用的 localStorage。点击站点行加号后创建草稿，通过路由中的 `project` 和 `draft` 定位。发送成功后移除对应草稿，侧栏在同一站点下显示生成的运行会话。

会话的可选 `title`（1–200 字符，去除首尾空白）与原始 `goal` 独立保存。`createRun` 接受可选名称，`renameRun(run_id, title)` 更新名称并发布 `run.renamed` 事件。存储更新执行快照时保留已改过的名称。旧会话显示测试目标，草稿名称通过 localStorage 持久化。

`deleteSite(application_id)` 拒绝删除仍有排队、运行或 Chat 请求的站点。删除时在同一 SQLite 事务内移除站点、关联场景和全部运行的数据库记录，提交后清理证据目录。渲染进程收到成功回复后清理对应草稿。侧栏删除操作使用确认对话框说明范围。
