# 桌面架构

```mermaid
flowchart LR
    Vue[Vue 渲染进程] <-->|window.waata| Preload[preload IPC]
    Preload <--> Main[Electron 主进程]
    Main --> Store[(SQLite 与证据文件)]
    Main --> Engine[TypeScript 引擎]
    Engine --> Model[OpenAI 兼容模型适配器]
    Engine --> Browser[Playwright Chromium 适配器]
```

Vue 通过 `window.waata` 调用专用接口。主进程校验发送窗口和主 frame，验证请求后负责设置、运行队列、事件序号与本地持久化。窗口启用 contextIsolation 和 sandbox，关闭 nodeIntegration，拒绝新窗口与桌面页面导航。

每次运行冻结模型、站点策略和所选凭据组快照。引擎注入模型、浏览器会话、证据保存和事件回调。发现阶段和每条用例使用独立 context，执行边界检查同源网络、动作和截图授权。当前观察以 DOM/ARIA 为主，截图作为授权证据。

主进程将结果存入 Electron userData 中的 `waata.sqlite` 和 `evidence/`。运行终态与终态事件在数据库事务中保存，证据字节单独存文件。密钥使用 Electron safeStorage 支持的安全密钥环加密，basic_text 或不可用时仅留会话。

## 源码入口

- [preload](../src/preload/index.ts) 与[主进程](../src/main/index.ts)管理调用边界。
- [Runs](../src/main/runs.ts)、[Storage](../src/main/storage.ts)和[Settings](../src/main/settings.ts)管理本地状态与生命周期。
- [引擎](../src/main/agent/engine.ts)通过注入接口调用[模型](../src/main/agent/model.ts)与[浏览器](../src/main/agent/browser.ts)，自身不导入 Electron、Vue 或 SQLite。

## 待决问题

以下问题需要在对应能力的变更提案中确定产品行为和实现方案。表中记录当前代码依据，评审时补充具体场景与验收标准。

| 问题 | 代码证据与影响 | 下一次评审需要决定 |
| --- | --- | --- |
| 场景库保存失败 | catalog/store.ts 的删除、场景保存和导入先改内存再异步 persist；多个快照可能交错，失败时仅提示错误。项目保存则先等待成功。 | 统一写入确认、串行化及回滚方式，界面如何展示未保存数据。 |
| 场景库引用完整性 | catalogSchema 校验字段形状，未校验 ID 唯一和场景所引用项目存在；运行入口另行检查项目。 | 导入和保存时如何校验重复 ID 与悬空引用。 |
| 批量部分成功 | ScenarioWorkspaceView 的 launch 逐个 createRun，中途失败时之前的运行已入队。 | 是否返回逐项结果，怎样提示并重试失败项。 |
| 删除残留 | Node 24 的 DatabaseSync 默认启用外键，实测 PRAGMA foreign_keys=1；级联删除可清理索引，但数据库删除与文件删除分步进行，文件删除失败可能留下文件。 | 明确文件删除失败后的提示、重试与清理策略，并补专门回归测试。 |
| 授权范围 | browser.ts 当前只放行单一 HTTP(S) 源，外部 CDN、SSO、弹窗会受限。 | 产品是否需要额外资源源或登录流程授权，授权范围如何展示。 |
| 敏感信息边界 | redact 处理已知密钥的字面量、URL 编码和 JSON 转义形式；截图按定位器遮盖，任意页面业务数据仍可能进入观察。 | 明确允许发送给模型的数据范围以及额外脱敏需求。 |
| 引擎边界与判定 | engine.ts 位于 main/agent 且共用 DesktopError；规划允许零用例；动作预算耗尽在启动导航与循环中有不同结束路径。 | 是否调整错误归属、空计划和预算耗尽语义。 |

表内源文件位于 `src/renderer/features/`、`src/shared/` 和 `src/main/`。相关行为的验证缺口见[验证与验收](verification.md)。
