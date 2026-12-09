# run-lifecycle Specification

## Purpose

定义桌面版运行生命周期的当前行为，供实现、评审与验收共同使用。验证依据见 `openspec/verification.md`。

## Requirements

### Requirement: RUN-001 提交与队列

系统 SHALL 为有效请求立即返回独立 Run ID 和 queued 状态，并按单活动运行的队列执行。

#### Scenario: 提交运行

- **WHEN** 通过 createRun 提交有效授权目标、目标描述和预期
- **THEN** 返回 run_id、created_at 和 queued，可按 ID 查询详情

#### Scenario: 连续提交

- **WHEN** 一个运行正在执行时提交第二个运行
- **THEN** 第二个保留 queued，直到活动运行结束才启动

### Requirement: RUN-002 取消

系统 SHALL 接受排队中与执行中的取消请求，并在终态记录取消结果。

#### Scenario: 排队取消

- **WHEN** 在 queued 状态取消运行
- **THEN** 直接进入 cancelled 并保存 run.cancelled 事件，浏览器不启动

#### Scenario: 运行中取消

- **WHEN** 在 running 状态取消运行
- **THEN** 先返回 running 与 cancellation_requested=true，中止执行后保存 cancelled 与空总体 verdict

#### Scenario: 终态取消

- **WHEN** 取消已经结束的运行
- **THEN** 返回 RUN_NOT_CANCELLABLE

### Requirement: RUN-003 退出恢复

系统 SHALL 在启动时将遗留 queued/running 运行标记为技术中断，并保留已有报告与证据供复查。

#### Scenario: 恢复运行

- **WHEN** 应用重新启动且数据库中存在未结束运行
- **THEN** 状态变为 errored，错误为 INTERRUPTED，总体 verdict 为空并保存 run.failed

#### Scenario: 正常退出

- **WHEN** 应用退出时仍有排队或活动运行
- **THEN** 停止接受新运行，取消排队任务，中止并等待活动任务结束

### Requirement: RUN-004 终态删除

系统 SHALL 仅允许删除终态运行，并使其报告与证据无法再通过正常查询入口读取。

#### Scenario: 删除终态

- **WHEN** 删除 succeeded、errored 或 cancelled 运行
- **THEN** 运行查询返回 RUN_NOT_FOUND，其证据无法再通过 artifact 读取

#### Scenario: 删除活动运行

- **WHEN** 删除 queued 或 running 运行
- **THEN** 返回 RUN_NOT_DELETABLE
