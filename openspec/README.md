# waata 项目规约

waata 的产品定义、能力要求、技术约束和验收依据集中在此维护。阅读顺序为产品定义、相关能力规约，再按开发任务查阅架构、接口和验证说明。

## 文档结构

```text
openspec/
├── README.md                  # 阅读入口与文档维护方式
├── product.md                 # 产品目标、使用者与核心流程
├── architecture.md            # 系统边界、技术决策与待决问题
├── interfaces.md              # 公开接口、数据语义与调用示例
├── verification.md            # 需求验证依据、验收步骤与验证结果
├── config.yaml                # OpenSpec 工作流、项目上下文与写作规则
├── specs/
│   └── <capability>/spec.md    # 每项能力的需求与验收场景
└── changes/
    ├── <change-name>/         # 一次变更的提案、规约差异、设计和任务
    └── archive/               # 已完成的变更
```

`specs/`、`changes/` 与 `config.yaml` 使用 OpenSpec 的标准组织。其余 Markdown 是项目补充文档，按下面的职责维护。

| 文档 | 回答的问题 | 更新时机 |
| --- | --- | --- |
| [产品定义](product.md) | 服务谁、解决什么问题、主要使用流程是什么？ | 产品目标、用户流程或能力范围调整时 |
| [能力规约](#当前能力) | 在什么条件下，系统应给出什么可观察结果？ | 功能行为与验收场景变更时，通过 change 更新 |
| [架构](architecture.md) | 系统怎样分工，有哪些跨能力技术约束和待决问题？ | 系统边界、持久化或执行机制调整时 |
| [接口参考](interfaces.md) | 如何调用，参数、返回值和错误有什么含义？ | IPC、共享模型或浏览器协议调整时 |
| [验证与验收](verification.md) | 怎样证明需求成立，哪些场景还缺验证？ | 测试、验收步骤或实际验证结果变化时 |
| changes 中的文档 | 本次为什么改、要改哪些行为、如何实现并验收？ | 提出需求、评审、实施和验收期间 |

## 当前能力

能力按用户目标和可验收的行为划分。一项能力可以跨越界面、主进程和引擎；同一次变更也可以涉及多项能力。

| 能力 | 需求编号 | 职责 |
| --- | --- | --- |
| [项目与场景](specs/project-catalog/spec.md) | CAT-001～003 | 组织项目与测试意图，复用场景和查找历史 |
| [环境与授权](specs/environment-authorization/spec.md) | ENV-001～004 | 配置模型与站点，控制密钥和浏览器权限 |
| [运行生命周期](specs/run-lifecycle/spec.md) | RUN-001～004 | 提交、排队、取消、退出恢复与删除 |
| [测试执行](specs/test-execution/spec.md) | EXE-001～003 | 观察页面、规划与执行用例，管理隔离和预算 |
| [进度与事件](specs/run-events/spec.md) | EVT-001～003 | 记录与同步执行进度，展示步骤和工具调用 |
| [报告与证据](specs/reports-evidence/spec.md) | REP-001～003 | 表达业务结果、保存检查点并支持证据复查 |

## 如何书写规约

先从产品目标确定能力边界，为每项需求写清触发条件、期望行为和验收场景。然后查阅代码、公开模型和测试，填充接口细节与验证依据。需要重新设计的行为记录到架构的待决问题，形成变更提案后再更新能力承诺。

每份 `spec.md` 包含 `Purpose` 和 `Requirements`，每项 `Requirement` 使用稳定编号、SHALL/MUST 和具体 `Scenario`。场景使用 WHEN/THEN 描述可观察结果，必要时补充 GIVEN 前置条件。需求编号在对应能力内递增。接口字段集中在接口参考并链接源类型，测试覆盖集中在验证文档。

## 如何使用

完成根目录 `npm ci` 后，通过 `npx --no-install openspec` 使用锁定的 CLI 2.3.0。项目级 Codex skills 位于 `.agents/skills/openspec-*`，重新打开项目会话后可使用。文档使用中文，OpenSpec 结构标题和 SHALL/MUST 保留英文。

1. 从产品定义和相关能力规约理解需求。需求模糊时使用 `$openspec-explore` 讨论目标与取舍。
2. 使用 `$openspec-propose 改进运行取消后的报告展示`，审阅 `changes/<变更名>/` 中的 proposal、specs 差异、design 和 tasks。
3. 审阅确认后使用 `$openspec-apply-change <变更名>`，按任务同步实现、公开模型、运行时校验、接口说明和验证依据。
4. 运行 `npm run spec:check` 和相关项目检查，根据场景核实实际行为并记录结果。
5. 验收完成后使用 `$openspec-archive-change <变更名>`，合入当前规约并归档。终端也可使用 `npx --no-install openspec archive <变更名> --yes`。

工具升级时评审依赖锁文件，运行 `npx --no-install openspec update` 并检查生成的 skills 差异。项目开发约定见[贡献指南](../CONTRIBUTING.md)，工具说明见 [OpenSpec 官方文档](https://github.com/Fission-AI/OpenSpec)。
