# test-execution Specification

## Purpose

定义桌面版测试执行的当前行为，供实现、评审与验收共同使用。验证依据见 `openspec/verification.md`。

## Requirements

### Requirement: EXE-001 根据页面规划

引擎 SHALL 先获取目标首屏观察，再结合用户目标和预期生成用例，并为发现阶段及每个用例创建独立浏览器上下文。

#### Scenario: 首屏规划

- **WHEN** 开始执行有效测试
- **THEN** 规划输入包含首屏 DOM/ARIA、脱敏目标和预期，用例执行使用新的上下文

#### Scenario: 动态控件

- **WHEN** 目标控件延迟出现或重绘
- **THEN** 使用当前定位器和 Playwright 就绪等待操作控件

### Requirement: EXE-002 有界执行

系统 SHALL 对运行时间、步骤、动作及模型调用施加预算。

#### Scenario: 步骤用尽

- **WHEN** 用例达到配置的步骤上限且未主动结束
- **THEN** 该用例记录步骤上限原因并判为 inconclusive

#### Scenario: 能力受限

- **WHEN** 模型声明当前能力无法完成用例
- **THEN** 该用例判为 blocked 并记录原因

#### Scenario: 总超时

- **WHEN** 运行达到总时限
- **THEN** 运行结束为 errored，错误 RUN_TIMEOUT，总体 verdict 为空

### Requirement: EXE-003 可独立调用

TypeScript 引擎 SHALL 接受注入的模型、浏览器会话、证据保存与事件回调，并允许脱离桌面应用执行。

#### Scenario: 独立执行

- **WHEN** 调用 runEngine 并注入授权本地夹具适配器
- **THEN** 能生成用例结果、事件与证据，无需启动 Electron 或 Vue
