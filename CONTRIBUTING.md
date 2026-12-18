# 参与 waata 开发

## 从 main 开始开发

`main` 是开发和发布的主分支。每项改动从最新的 `main` 创建短期分支，完成后直接向 `main` 提交 PR。合并后清理对应的本地和远端分支。

按 [README](README.md#在-linux-上运行桌面版) 安装依赖和 Chromium。以下命令假设 `origin` 指向[主仓库](https://github.com/zhouyibetter1314/waata)。使用 fork 时，获取主仓库更新请将 `origin` 换为 `upstream`，推送时仍使用自己的 `origin`。

```sh
git switch main
git pull --ff-only origin main
git switch -c feat/your-change
```

按改动类型选择分支前缀，例如 `feat/`、`fix/`、`docs/`、`test/` 或 `refactor/`。

使用 Conventional Commits，例如 `fix(review): preserve supported findings`。每次提交聚焦一个改动。公共接口变更时同步更新类型、运行时校验、样例和测试。运行流程变化时更新[架构说明](docs/architecture.md)。

跨模块接口和调用约束使用 TSDoc，按需说明副作用、资源所有权、顺序和异常语义。行内注释解释不明显的原因，避免复述代码。使用仓库锁定的 Prettier 格式化改动文件。

## 提交评审前

创建或更新 PR 前，先把主仓库最新的 `main` 合入当前分支。

```sh
git fetch origin main
git merge origin/main
```

解决冲突后，在仓库根目录重新运行检查。最后一项需要安装 uv 提供的 `uvx`。

```sh
npm run typecheck
npm run lint
npm test
npm run build
npm run test:e2e
uvx --from pre-commit==4.7.0 pre-commit run --all-files
```

Electron 端到端测试使用构建产物、本地模拟模型和临时数据目录。无图形桌面的 Linux 可用 `xvfb-run -a npm run test:e2e`。推送后在 PR 中说明改动、实际验证结果和未运行的检查。

## 可选评测

`npm run benchmark:agent` 默认用本地 Chromium 和脚本检查单步元素选择。要调用真实模型，请设置 `WAATA_BENCH_URL`、`WAATA_BENCH_MODEL` 和服务商所需的 `WAATA_BENCH_KEY`。需要截图时设置 `WAATA_BENCH_VISION=1`。这会向服务商发送测试页面内容，可能产生费用。

真实站点验收请使用已获授权的环境和专用账号，记录应用版本、模型和 Run ID。
