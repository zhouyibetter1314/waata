# reports-evidence Specification

## Purpose

定义桌面版报告与证据的当前行为，供实现、评审与验收共同使用。验证依据见 `openspec/verification.md`。

## Requirements

### Requirement: REP-001 状态与业务判定

系统 SHALL 独立表达运行执行状态与业务判定，按 failed、blocked、inconclusive、passed 的优先级聚合用例结果。

#### Scenario: 业务失败

- **WHEN** 执行正常结束但存在失败用例
- **THEN** status=succeeded 且 verdict=failed

#### Scenario: 技术失败或取消

- **WHEN** 运行由于技术故障或用户取消结束
- **THEN** 总体 verdict=null，保留可用的部分报告与错误信息

### Requirement: REP-002 检查点证据

引擎 SHALL 在检查点观察时保存同用例证据，保留已经匹配的 during 检查点，并在结束时复核 final 检查点。

#### Scenario: 瞬时状态

- **WHEN** during 检查点已看到成功提示，之后跳转离开
- **THEN** 通过结果及 evidence_ids 仍可在报告中复查

#### Scenario: 证据不足

- **WHEN** during 检查点始终未获得匹配证据
- **THEN** passed=null，保留可用观察，避免将未观察到的瞬时状态直接判为失败

#### Scenario: 最终不匹配

- **WHEN** 正常完成用例时 final 检查点实际值不匹配
- **THEN** 断言 passed=false，报告保存 expected、actual 和 evidence_ids

### Requirement: REP-003 报告与证据读取

系统 SHALL 按 Run ID 读取已有完整或部分报告，并按证据 ID 提供 MIME 类型和字节。

#### Scenario: 重启复查

- **WHEN** 已保存报告和证据后重新打开应用
- **THEN** 原 Run ID 的报告、事件和瞬时证据仍可读取

#### Scenario: 报告尚无

- **WHEN** 查询尚未生成报告的 queued 运行
- **THEN** 返回 REPORT_UNAVAILABLE

#### Scenario: 证据文件丢失

- **WHEN** 证据索引存在但文件无法读取
- **THEN** 返回 ARTIFACT_UNAVAILABLE
