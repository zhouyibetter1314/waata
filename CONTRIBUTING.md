# waata 团队协作

从 `main` 创建功能分支。行为变更关联 [能力规约](openspec/README.md#当前能力)中的需求编号与场景，公共接口变更同步更新 [接口参考](openspec/interfaces.md)、源模型、运行时校验、样例和检查。使用 Conventional Commits，保持每个提交独立且聚焦。

## 规约驱动开发

从 [OpenSpec 入口](openspec/README.md#如何使用)阅读当前能力。使用 `$openspec-propose` 描述行为变更，评审 proposal、specs、design 和 tasks 后用 `$openspec-apply-change` 实现。完成场景验收并记录验证结果后，用 `$openspec-archive-change` 合入当前规约。

例如改进取消后的部分报告展示，先引用 RUN-002 和 REP-001，写清排队取消与运行中取消的用户结果，再同步接口与测试。当前行为中有争议的设计先记录证据与待决事项，形成后续提案。

## 开发检查

先按[启动说明](README.md#在-linux-上开发)安装依赖并准备 Playwright 的 Chromium。

在仓库根目录运行：

```sh
npm run spec:check
npm run typecheck
npm run lint
npm test
npm run build
npm run test:e2e
uvx --from pre-commit==4.7.0 pre-commit run --all-files
```

Electron 端到端测试需要图形会话。在无桌面的 Linux 上可用 `xvfb-run -a npm run test:e2e`。测试使用专用临时应用目录和本地夹具。真实站点验收使用专用账号和明确授权，记录应用版本、模型和 Run ID。pre-commit 通过 `uvx` 在独立环境中运行。

## 代码注释

对跨模块接口和调用约束使用 TSDoc。按需说明副作用、资源所有权、顺序和异常语义。行内注释解释实现中不明显的原因，避免复述代码。

## 提交和评审

创建或更新 GitHub PR 前，从 canonical remote 获取最新 `main` 并合入功能分支。若 `origin` 是 fork，使用 canonical upstream。解决冲突并重新运行检查，再推送。PR 说明需求、实际验证与未运行的检查。
