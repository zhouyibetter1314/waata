# environment-authorization Specification

## Purpose

定义桌面版环境与授权的当前行为，供实现、评审与验收共同使用。验证依据见 `openspec/verification.md`。

## Requirements

### Requirement: ENV-001 模型与站点配置

系统 SHALL 在提交运行时核实模型配置、目标站点导航授权及所选凭据组，并为该次运行保存配置快照。

#### Scenario: 配置缺失

- **WHEN** 模型地址或模型名称为空时提交
- **THEN** 返回 MODEL_NOT_CONFIGURED

#### Scenario: 未授权站点

- **WHEN** 目标源未配置或未启用 navigate 时提交
- **THEN** 返回 TARGET_NOT_ALLOWED

#### Scenario: 缺失凭据

- **WHEN** 选定凭据组不存在或其中字段缺少密钥
- **THEN** 返回 CREDENTIAL_UNAVAILABLE

### Requirement: ENV-002 密钥保存

系统 SHALL 从设置查询结果中省略模型密钥和凭据密文原文，仅在可用安全密钥环支持时加密持久保存密钥。

#### Scenario: 会话密钥

- **WHEN** 密钥环不可用或后端为 basic_text 时保存密钥
- **THEN** 返回 keyStorage=session，公开设置与持久设置中均无明文密钥，重启后需重新输入

#### Scenario: 部分更新

- **WHEN** 保存同一来源与引用的凭据或 API 配置时省略密钥字段
- **THEN** 沿用原密钥，显式提交空字符串则清除该密钥

### Requirement: ENV-003 浏览器授权边界

浏览器适配器 SHALL 在实际执行边界限制 HTTP(S) 同源请求、动作、凭据填写和截图。

#### Scenario: 跨源重定向

- **WHEN** 授权页面通过多跳重定向进入其他源
- **THEN** 在跨源请求发出前阻止该跳转

#### Scenario: 凭据填写

- **WHEN** 模型请求按 ref 和 label 填写凭据
- **THEN** 仅允许填写本次选中凭据组中 ref 与可访问标签均匹配的字段

#### Scenario: 截图授权

- **WHEN** 站点截图策略关闭时请求截图
- **THEN** 返回 ACTION_NOT_ALLOWED

#### Scenario: WebSocket

- **WHEN** 页面发起 WebSocket 连接
- **THEN** 仅允许同源且 pathname 在 websocketPaths 内的连接

### Requirement: ENV-004 脱敏证据

系统 SHALL 对模型输入、运行记录和文本证据中的已配置密钥进行替换，并在截图时遮盖输入区域、配置遮罩和匹配的凭据文本。

#### Scenario: 页面观察

- **WHEN** 观察包含已配置密钥或带查询串的页面 URL
- **THEN** 已知密钥替换为 [redacted]，页面 URL 保留源与路径

#### Scenario: 授权截图

- **WHEN** 启用截图并执行截图
- **THEN** input、textarea、contenteditable 和配置的 masks 区域被遮盖
