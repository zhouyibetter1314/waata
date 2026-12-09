# 验证与验收

本文件关联能力需求、自动化测试和人工验收，供开发与评审确认行为是否得到验证。下表中的“自动验证依据”指已有测试断言覆盖的场景，“代码核对”记录实现依据及待补验证。测试使用本地夹具和测试适配器。

## 需求与依据

| 需求 | 自动验证依据 | 代码核对与验证缺口 |
| --- | --- | --- |
| CAT-001、003 | [桌面 E2E](../tests/e2e/desktop.test.ts)覆盖项目提交、同源拒绝、筛选与重启历史 | 删除项目后的全部历史保留由 catalog/store.ts、storage.ts 核对，需人工步骤 4 |
| CAT-002 | 暂无专门场景批量测试 | ScenarioWorkspaceView.vue 的 launch，需人工步骤 4；部分成功见[架构待决问题](architecture.md#待决问题) |
| ENV-001 | E2E 覆盖有效模型与站点配置 | runs.ts 的 create 核对拒绝路径与快照，需人工步骤 5 |
| ENV-002 | [存储测试](../tests/storage.test.ts)覆盖 session-only、公开设置省略密钥及重启密钥丢失 | settings.ts 核对省略/清除与加密路径，需安全密钥环环境核验 |
| ENV-003 | [浏览器测试](../tests/browser.test.ts)覆盖跨源重定向、延迟控件与截图拒绝 | browser.ts 核对动作、凭据匹配和 WebSocket，需人工步骤 5 |
| ENV-004 | E2E 证明授权截图可生成 | browser.ts/runs.ts 核对已知密钥替换与遮罩；遮罩像素和各编码形式仍需专项验证 |
| RUN-001、002 | E2E 覆盖排队和运行中取消；存储测试覆盖排队取消终态 | runs.ts 核对终态取消错误分支 |
| RUN-003、004 | 存储测试覆盖中断恢复、证据保留与删除后不可读 | 正常退出由 main/index.ts/runs.ts 核对；物理残留见[架构待决问题](architecture.md#待决问题) |
| EXE-001 | E2E 覆盖首屏输入；浏览器测试覆盖延迟元素 | engine.ts 核对每阶段 session，跨用例隔离仍需专项验证 |
| EXE-002 | 暂无完整预算与总超时回归 | engine.ts/model.ts/runs.ts 核对，预算边界见[架构待决问题](architecture.md#待决问题) |
| EXE-003 | [引擎测试](../tests/engine.test.ts)直接注入夹具执行 | 正常桌面入口使用真实模型和浏览器适配器 |
| EVT-001 | E2E 覆盖重启事件及连续序号 | storage.ts 核对 after 补读 |
| EVT-002、003 | [事件测试](../tests/run-events.test.ts)覆盖去重、缺口识别、工具调用位置和证据关联；E2E 覆盖展开步骤 | useRunEvents.ts 核对订阅顺序与补读，补读失败后的恢复需进一步验证 |
| REP-001、002 | 引擎测试覆盖瞬时证据保留与最终不匹配；E2E 覆盖 succeeded/passed、取消 verdict=null | runs.ts/engine.ts 核对 succeeded/failed 组合及聚合优先级 |
| REP-003 | E2E 覆盖重启后报告、事件与瞬时证据读取 | storage.ts 核对无报告和丢失文件错误路径 |

表内 src 路径以仓库根目录为起点。实现承诺对应的缺失测试可在后续变更中逐步补齐。

## 人工验收

仅使用授权的可重置本地站点、专用账号和脱敏证据。每次记录应用修订、站点与浏览器版本、模型名、运行配置、Run ID、执行状态、业务判定和实际结果。

1. 配置模型与同源授权表单站点。从项目提交“提交表单后显示成功提示并打开结果页”。确认立即得到 Run ID，执行过程可展开，报告包含成功提示及最终页的证据。关闭再打开应用，从项目历史复查同一报告。
2. 让一个本地夹具运行等待响应，继续提交第二个运行。取消排队运行，核对 cancelled 和终态事件且未启动浏览器；取消活动运行，等待 cancelled 并确认总体 verdict=null。
3. 让表单最终结果故意不匹配预期。正常结束后确认 status=succeeded、verdict=failed，报告断言显示实际值与对应证据。另使用本地中断夹具检查重启后 INTERRUPTED 和证据保留。
4. 保存场景并重启读取。选两项场景批量执行，核对独立 Run ID 和执行顺序。删除项目，在全部运行中打开旧测试对话。
5. 分别尝试未授权源、未授权动作、错误凭据组和关闭截图。核对拒绝结果。通过本地 WebSocket 夹具核对路径授权。使用仅供测试的密钥检查文本替换和截图遮罩；切换安全密钥环验证加密保存及省略/清除密钥语义。

## 验证记录

### 2026-12-09

- `npm run spec:check` 严格校验通过，覆盖 6 项能力、20 条需求。
- `npm run typecheck`、`npm run lint`、`npm test`、`npm run build` 均通过，单元与浏览器测试共 4 个文件、11 项。
- `npm run test:e2e` 通过，使用本地图形会话、夹具模型服务和授权本地页面，1 个文件、1 项。覆盖提交、取消、重启和报告复查。
- `uvx --from pre-commit==4.7.0 pre-commit run --all-files` 通过。新增规约、配置和生成的 skills 通过 `--files` 显式执行相同 hooks，全部通过。
- Node 24.21.0 的内存 SQLite 实测 `PRAGMA foreign_keys=1`，删除风险聚焦文件删除失败后的清理。
- `npm audit` 报告 7 项开发依赖告警（4 moderate、3 high），其中 OpenSpec → skills → tar 链涉及 high 告警，其余涉及 js-beautify 链。

人工验收步骤尚未单独执行。预算边界、真实安全密钥环、复杂遮罩等验证缺口见上表。本次未连接真实外部被测站点。构建成功，Rollup 提示移除 Zod 依赖中位置无效的 PURE 注解。
