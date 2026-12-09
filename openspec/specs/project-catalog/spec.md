# project-catalog Specification

## Purpose

定义桌面版项目与场景的当前行为，供实现、评审与验收共同使用。验证依据见 `openspec/verification.md`。

## Requirements

### Requirement: CAT-001 项目关联与历史

系统 SHALL 允许按项目发起测试并在运行记录中保存项目 ID，同时允许直接输入授权地址发起临时测试。

#### Scenario: 项目测试

- **WHEN** 从已保存项目提交同源目标
- **THEN** 新运行保存 application_id，并可从该项目历史找到运行

#### Scenario: 项目不匹配

- **WHEN** 通过 IPC 提交不存在的项目或与项目不同源的目标
- **THEN** 返回 INVALID_APPLICATION，且不创建运行

### Requirement: CAT-002 场景执行

系统 SHALL 支持使用已保存场景的目标和预期提交测试，并允许用户选择多个场景逐项提交。

#### Scenario: 单场景

- **WHEN** 运行一个有效场景
- **THEN** 使用关联项目地址、凭据组及场景目标与预期创建运行，并打开该运行对话

#### Scenario: 多场景

- **WHEN** 运行多个有效场景
- **THEN** 每个场景获得独立 Run ID，主进程按队列执行，提交完成后打开历史列表

### Requirement: CAT-003 本地场景与历史

系统 SHALL 通过本地主进程保存项目和场景快照，并允许在全部运行中读取删除项目之前的历史测试。

#### Scenario: 重启读取

- **WHEN** 保存项目后关闭并重新打开桌面应用
- **THEN** 可以读取已保存项目并打开对应的历史运行

#### Scenario: 删除项目

- **WHEN** 删除一个有历史运行的项目
- **THEN** 该项目及其场景从场景库移除，已有运行仍可从全部历史读取
