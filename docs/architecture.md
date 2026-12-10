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
