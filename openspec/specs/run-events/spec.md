# run-events Specification

## Purpose

定义桌面版进度与事件的当前行为，供实现、评审与验收共同使用。验证依据见 `openspec/verification.md`。

## Requirements

### Requirement: EVT-001 持久有序事件

系统 SHALL 为每个 Run ID 从 1 开始保存递增事件序号，并支持按最后收到的序号补读。

#### Scenario: 补读

- **WHEN** 调用 events(runId, after)
- **THEN** 只返回该运行中 sequence 大于 after 的事件，按序号升序排列

#### Scenario: 终态

- **WHEN** 运行正常完成、技术失败或取消
- **THEN** 分别保存 run.completed、run.failed 或 run.cancelled 作为终态事件

### Requirement: EVT-002 实时同步

渲染端 SHALL 先订阅实时事件再补读历史，忽略其他运行和重复事件，发现序号缺口时补读。

#### Scenario: 重复或错运行

- **WHEN** 收到其他 Run ID 或 sequence 不大于当前游标的事件
- **THEN** 忽略事件

#### Scenario: 缺口

- **WHEN** 当前游标为 n 时先收到 n+2
- **THEN** 暂存事件并触发补读，收到 n+1 后按顺序应用

### Requirement: EVT-003 执行过程展示

系统 SHALL 在运行对话中提供可展开的步骤及工具调用，并通过调用 ID 对应调用开始和完成结果。

#### Scenario: 展开调用

- **WHEN** 展开执行过程中的已完成工具调用
- **THEN** 显示调用结果及可用证据入口

#### Scenario: 调用尚未返回

- **WHEN** 工具调用开始后尚未收到完成事件
- **THEN** 保持该调用的待完成位置，完成后更新同一条记录
