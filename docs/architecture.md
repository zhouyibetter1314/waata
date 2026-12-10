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
