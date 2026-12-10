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

模型适配器使用 `/chat/completions`。`thinkingEnabled` 映射到 `thinking.type`，开启时发送 `reasoning_effort`；输出仍为经 Zod 校验的 JSON 决策，不使用服务端工具调用协议。每个运行共享调用预算，规划和各测试用例分别创建会话，同一用例逐步回传经过校验的 user/assistant 历史，不回传 `reasoning_content`。

`visionEnabled` 开启时，规划和每次步骤决策发送当前页面的 PNG data URL 与文本内容块，否则只发送文本。图像用于辅助决策，检查点仍由 Playwright 验证。截图读取失败以 `MODEL_IMAGE` 结束运行，不静默退化为文本。历史仅存于当前运行内存中。

运行保留 120 秒总时限，单请求超时 90 秒；最多请求 48 次，累计估算文本预算 200,000 字节（每次包括历史与 4096 字节输出预留）。图片单独受每张 8 MiB、序列化请求体 48 MiB 限制。输出上限 32768 tokens、响应上限 2 MiB；输出截断返回 `MODEL_TRUNCATED`，HTTP 错误返回 `MODEL_HTTP`，无效 JSON、结构校验失败或网络超时返回 `MODEL_RESPONSE`。

浏览器不再查询持久化的站点授权列表。每个浏览器上下文从本次请求的 `target_url` 获取目标源，允许现有导航、点击、填写、选项选择及截图；HTTP 和 WebSocket 只允许目标同源，弹窗继续关闭。模型图像开关只控制是否向模型发送截图，用例结束后的截图证据仍会保存。

## 测试会话与结果追问

一个测试会话对应一个 `run_id`，第一次发送创建运行，运行结束后固定进入 Chat 阶段。`createRun` 必须传入已保存的 `application_id`，目标地址必须与站点同源。新站点使用 UUID，已有站点 ID 保留。

`CreateRunRequest.mode` 支持 `verify`（默认）与 `explore`。验证必须提供 `expected_behavior`，探索省略此字段。`thinking` 支持 `off`、`low`、`high`、`max`，省略时沿用模型设置。主进程记录本次模型 ID、名称、模式及实际思考设置，并以配置快照执行。验证规划一个连续目标及多个检查点，探索记录观察与截图，运行和报告的 `verdict` 为 `null`。每个运行完成后释放浏览器资源。

`getChat(run_id)` 读取按顺序保存的消息。`sendChat({ run_id, message, model_id?, thinking? })` 在运行结束后回答问题，返回完整聊天记录。默认沿用运行模型与思考设置，旧记录使用默认模型。每次回答包含本次运行详情、报告、最近观察证据与最近聊天记录。模型适配器继续使用 OpenAI 兼容 JSON 响应，返回正文及证据 ID，主进程过滤不属于本次运行的引用。

Chat 不持有浏览器，也不向测试队列提交任务。同一会话只允许一个待完成回答。成功的用户消息与回答在 SQLite `chat_messages` 表中原子保存，失败后可重试。正在回答时禁止删除会话。删除运行时清理聊天、事件和证据。启动时将中断运行标记为错误，仍可根据已有记录追问。接口 IPC handler 等待异步操作完成后统一返回 `Reply`。

未发送的会话由渲染进程的草稿 store 管理，使用 UUID 标识并关联站点，表单保存到应用的 localStorage。点击站点行加号后创建草稿，通过路由中的 `project` 和 `draft` 定位。发送成功后移除对应草稿，侧栏在同一站点下显示生成的运行会话。

会话的可选 `title`（1–200 字符，去除首尾空白）与原始 `goal` 独立保存。`createRun` 接受可选名称，`renameRun(run_id, title)` 更新名称并发布 `run.renamed` 事件。存储更新执行快照时保留已改过的名称。旧会话显示测试目标，草稿名称通过 localStorage 持久化。

`deleteSite(application_id)` 拒绝删除仍有排队、运行或 Chat 请求的站点。删除时在同一 SQLite 事务内移除站点、关联场景和全部运行的数据库记录，提交后清理证据目录。渲染进程收到成功回复后清理对应草稿。侧栏删除操作使用确认对话框说明范围。
