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

使用 Conventional Commits，例如 `fix(review): preserve supported findings`。每次提交聚焦一个改动。公共接口变更时同步更新类型、运行时校验、样例和测试。

跨模块接口和调用约束使用 TSDoc，按需说明副作用、资源所有权、顺序和异常语义。行内注释解释不明显的原因，避免复述代码。使用仓库锁定的 Prettier 格式化改动文件。

## 文档分工

行为变化时，同步更新对应文档。同一主题只在一处详述，其他地方用相对链接引用。

| 文档                               | 维护内容                                             |
| ---------------------------------- | ---------------------------------------------------- |
| [项目首页](README.md)              | 项目简介和快速上手，由仓库负责人维护                 |
| [架构说明](docs/architecture.md)   | 模块职责、Agent Runtime 执行循环、证据流向和判定规则 |
| [测试运行指南](docs/run-guide.md)  | 运行配置、报告解读、示例和排错                       |
| [测试集索引](benchmarks/README.md) | 应用目录、难度分级和用例结构                         |
| 本文                               | 开发流程、代码约定、检查和评测命令                   |
| [Agent 规约](AGENTS.md)            | AI 工具在仓库内工作和维护文档时遵循的规则            |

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

## 打包与发布

在 Windows 或 Linux x64 上执行 `npm ci` 和 `npm run dist`。脚本按锁定版本安装 Electron 和 Chromium，生成当前平台的安装包到 `release/`。打包配置见 [electron-builder.yml](electron-builder.yml)。

发布前通过 PR 将版本号和锁文件一起合入 `main`，可用 `npm version patch --no-git-tag-version` 更新。切换到已同步的 `main`，确认提交和版本无误后推送对应标签。以下示例适用于版本 `0.1.0`。

```sh
git tag v0.1.0
git push origin v0.1.0
```

[发布工作流](.github/workflows/release.yml)要求标签为 `v` 加 `package.json` 中的版本号。两个平台都完成打包并通过[打包版端到端测试](tests/e2e/plain-input.test.ts)后，工作流创建包含安装包和 `SHA256SUMS` 的 Release 草稿。人工核对附件和发布说明后再公开发布。安装方式见[运行指南](docs/run-guide.md#安装发布版)。

## 可选评测

`npm run benchmark:agent` 默认用本地 Chromium 和脚本检查单步元素选择。要调用真实模型，请设置 `WAATA_BENCH_URL`、`WAATA_BENCH_MODEL` 和服务商所需的 `WAATA_BENCH_KEY`。需要截图时设置 `WAATA_BENCH_VISION=1`。这会向服务商发送测试页面内容，可能产生费用。

真实站点验收请使用已获授权的环境和专用账号，记录应用版本、模型和 Run ID。
